"""运行：python3 -m unittest"""
import json
import os
import re
import tempfile
import threading
import unittest
from datetime import date, datetime, timedelta
from urllib.error import HTTPError
from urllib.request import Request, urlopen

os.environ["TASKS_DATA"] = tempfile.mkdtemp()
import push
import recur
import seed
import server

D = date.fromisoformat


def due(rule, a, b, terms=()):
    return [x[1].isoformat() for x in recur.occurrences(rule, D(a), D(b), terms)]


class Recur(unittest.TestCase):
    def test_month_end_and_short_month(self):
        self.assertEqual(due({"freq": "monthly", "day": -1}, "2027-02-01", "2027-03-31"), ["2027-02-28", "2027-03-31"])
        self.assertEqual(due({"freq": "monthly", "day": 31}, "2027-04-01", "2027-04-30"), ["2027-04-30"])

    def test_weekend(self):
        # 2027-01-31 是周日
        self.assertEqual(due({"freq": "monthly", "day": -1, "weekend": "before"}, "2027-01-01", "2027-01-31"), ["2027-01-29"])
        self.assertEqual(due({"freq": "monthly", "day": -1, "weekend": "after"}, "2027-02-01", "2027-02-10"), ["2027-02-01"])

    def test_weekly_fortnightly_yearly(self):
        self.assertEqual(due({"freq": "weekly", "weekdays": [1, 5]}, "2027-01-04", "2027-01-10"), ["2027-01-04", "2027-01-08"])
        # 从周四开始，当周算第一周；跨年也不能错位
        self.assertEqual(due({"freq": "fortnightly", "weekdays": [5], "start_date": "2026-12-24"}, "2026-12-20", "2027-01-31"),
                         ["2026-12-25", "2027-01-08", "2027-01-22"])
        self.assertEqual(due({"freq": "yearly", "month": 7, "day": 1}, "2026-01-01", "2027-12-31"), ["2026-07-01", "2027-07-01"])

    def test_term_only(self):
        r = {"freq": "weekly", "weekdays": [5], "term_only": True}
        terms = seed.PRESETS["NSW"][:2]
        self.assertEqual(due(r, "2027-04-02", "2027-05-07", terms), ["2027-04-02", "2027-04-09", "2027-04-30", "2027-05-07"])
        self.assertEqual(due(r, "2027-04-02", "2027-05-07"), [])

    def test_presets_valid(self):
        for state, terms in seed.PRESETS.items():
            flat = [d for t in terms for d in (D(t["from"]), D(t["to"]))]
            self.assertEqual((len(terms), flat), (4, sorted(flat)), state)
            self.assertFalse([d for d in flat if d.weekday() > 4], state)

    def test_missed_only_latest(self):
        got = recur.to_generate({"freq": "daily", "lead_days": 1}, "2027-01-01", D("2027-01-10"))
        self.assertEqual([x[0].isoformat() for x in got], ["2027-01-09", "2027-01-10", "2027-01-11"])


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.init()
        cls.srv = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def call(self, m, path, body=None, **headers):
        h = {"Content-Type": "application/json", **headers}
        data = None if m == "GET" else json.dumps(body or {}).encode()
        try:
            with urlopen(Request("http://127.0.0.1:%d/api/%s" % (self.srv.server_port, path), data, h, method=m)) as r:
                return r.status, json.load(r)
        except HTTPError as e:
            with e:
                return e.code, json.load(e)

    def task(self, i):
        return next(t for t in self.call("GET", "state")[1]["tasks"] if t["id"] == i)

    def test_task_flow(self):
        i = self.call("POST", "tasks", {"title": "Test", "due_date": "2027-01-05"})[1]["id"]
        self.assertEqual(self.task(i)["status"], "todo")
        self.call("PATCH", "tasks/%d" % i, {"owner_id": "2"})
        self.call("PATCH", "tasks/%d" % i, {"status": "done"})
        self.assertEqual(self.task(i)["progress"], 100)
        self.assertTrue(self.task(i)["done_at"])
        self.call("PATCH", "tasks/%d" % i, {"status": "doing"})
        self.assertIsNone(self.task(i)["done_at"])
        logs = self.call("POST", "tasks/%d/logs" % i, {"text": "Halfway"})[1]
        self.assertEqual((logs[0]["kind"], logs[0]["text"]), ("note", "Halfway"))
        events = [json.loads(x["text"]) for x in logs if x["kind"] == "event"]
        self.assertIn({"en": "Who: Anyone → Mum", "zh": "谁来做：未指定 → 妈妈"}, events)
        self.assertIn({"en": "Status: To do → Done", "zh": "进展：要做 → 已完成"}, events)
        self.assertEqual(self.call("DELETE", "tasks/%d" % i)[0], 200)

    def test_translation_kept_until_edited(self):
        t = next(x for x in self.call("GET", "state")[1]["tasks"] if x["title"] == "Lab safety poster")
        self.call("PATCH", "tasks/%d" % t["id"], {"title": t["title_zh"], "priority": 2})  # 中文界面下保存，标题未改
        t = self.task(t["id"])
        self.assertEqual((t["title"], t["title_zh"], t["demo"]), ("Lab safety poster", "实验室安全海报", 1))
        self.call("PATCH", "tasks/%d" % t["id"], {"title": "化学海报"})
        t = self.task(t["id"])
        self.assertEqual((t["title"], t["title_zh"], t["demo"]), ("化学海报", "", 0))

    def test_errors_in_both_languages(self):
        with open(server.__file__, encoding="utf-8") as f:
            src = f.read()
        for m in re.findall(r'(?:Bad|fail)\((?:\d+, )?"([^"]+)"\)', src):
            self.assertIn(m, server.ERR_EN)
        err = self.call("POST", "tasks", {"title": ""})[1]["error"]
        self.assertEqual(err, {"zh": "名称不能为空", "en": "Please enter a name"})

    def test_terms(self):
        t = [{"from": "2027-02-01", "to": "2027-04-09"}, {"from": "2027-04-01", "to": "2027-07-02"}]
        self.assertEqual(self.call("POST", "terms", {"state": "", "terms": t})[0], 400)
        self.assertEqual(self.call("POST", "terms", {"state": "", "terms": [{"from": "2027-02-01", "to": ""}]})[0], 400)
        self.assertEqual(self.call("POST", "terms", {"state": "VIC", "terms": seed.PRESETS["VIC"]})[0], 200)
        s = self.call("GET", "state")[1]
        self.assertEqual((s["state"], s["terms"]), ("VIC", seed.PRESETS["VIC"]))

    def test_invalid(self):
        for b in ({"title": " "}, {"title": "x", "due_date": "bad"}, {"title": "x", "minutes": -1}, {"title": "x", "status": "zz"},
                  {"title": "x", "start_date": "2027-02-02", "due_date": "2027-02-01"}):
            self.assertEqual(self.call("POST", "tasks", b)[0], 400, b)
        self.assertEqual(self.call("POST", "types", {"name": "Homework"})[0], 400)
        self.assertEqual(self.call("DELETE", "types/1")[0], 400)
        self.assertEqual(self.call("GET", "state", Host="evil.example")[0], 403)
        self.assertEqual(self.call("POST", "tasks", {"title": "x"}, **{"Content-Type": "text/plain"})[0], 415)

    def test_template(self):
        t = date.today()
        r = {"freq": "daily", "lead_days": 2, "start_date": t.isoformat()}
        i = self.call("POST", "templates", {"title": "日常", "rule": r})[1]["id"]
        mine = lambda: sorted(x["due_date"] for x in self.call("GET", "state")[1]["tasks"] if x["template_id"] == i)
        want = [(t + timedelta(days=n)).isoformat() for n in range(3)]
        self.assertEqual(mine(), want)
        tid = next(x["id"] for x in self.call("GET", "state")[1]["tasks"] if x["template_id"] == i)
        self.call("DELETE", "tasks/%d" % tid)
        self.call("PATCH", "templates/%d" % i, {"title": "日常2"})
        self.assertEqual(len(mine()), 2)  # 删掉的不会重新生成
        up = self.call("GET", "upcoming?from=%s&to=%s" % (t, t + timedelta(days=4)))[1]
        self.assertEqual(len([x for x in up if x["template_id"] == i]), 2)

    def test_rule_change_fills_gap(self):
        t = date.today()
        r = {"freq": "monthly", "day": (t + timedelta(days=20)).day, "lead_days": 25, "start_date": t.isoformat()}
        i = self.call("POST", "templates", {"title": "改周期", "rule": r})[1]["id"]
        self.call("PATCH", "templates/%d" % i, {"rule": {"freq": "daily", "lead_days": 3, "start_date": t.isoformat()}})
        due_dates = [x["due_date"] for x in self.call("GET", "state")[1]["tasks"] if x["template_id"] == i]
        for n in range(4):
            self.assertEqual(due_dates.count((t + timedelta(days=n)).isoformat()), 1)
        up = self.call("GET", "upcoming?from=%s&to=%s" % (t, t + timedelta(days=30)))[1]
        self.assertFalse({x["due_date"] for x in up if x["template_id"] == i} & set(due_dates))  # 已生成的不再预览
        self.call("DELETE", "templates/%d" % i)

    def test_page_scripts_are_served(self):
        base = "http://127.0.0.1:%d/" % self.srv.server_port
        with urlopen(base) as r:
            files = re.findall(r'(?:src|href)="([\w.]+)"', r.read().decode())
        self.assertIn("report.js", files)
        for f in files:
            with urlopen(base + f) as r:
                self.assertEqual(r.status, 200, f)

    def test_missing_refs_and_overflow(self):
        for b in ({"owner_id": 9999}, {"type_id": 9999}, {"category_id": 9999}, {"helpers": [9999]},
                  {"owner_id": 10 ** 30}, {"progress": float("inf")}):
            self.assertEqual(self.call("POST", "tasks", dict(b, title="x"))[0], 400, b)
        self.assertEqual(self.call("GET", "tasks/%d/logs" % 10 ** 30)[0], 400)
        self.assertEqual(self.call("GET", "upcoming?from=0001-01-01&to=0001-01-02")[0], 400)

    def test_no_password_on_home_network(self):
        names = ["192.168.1.50:8766", "mynas.local:8766", "MYNAS:8766", "[fd00::5]:8766"]
        for h in names:
            self.assertEqual(self.call("GET", "state", Host=h)[0], 403, h)  # 默认仍只限本机
        self.addCleanup(setattr, server, "NO_PASSWORD", False)
        server.NO_PASSWORD = True
        for h in names + ["localhost:8766"]:
            self.assertEqual(self.call("GET", "state", Host=h)[0], 200, h)
        for h in ("evil.example", "evil.example:8766", "192.168.1.50.evil.example", "8.8.8.8"):
            self.assertEqual(self.call("GET", "state", Host=h)[0], 403, h)

    def test_password(self):
        self.addCleanup(setattr, server, "PASSWORD", "")
        self.addCleanup(server.FAILS.clear)
        server.PASSWORD = "正确密码1"
        host = {"Host": "mynas.local:8766"}
        base = "http://127.0.0.1:%d" % self.srv.server_port
        self.assertEqual(self.call("GET", "state", **host)[0], 401)
        self.assertEqual(self.call("POST", "tasks", {"title": "x"}, **host)[0], 401)
        self.assertEqual(self.call("GET", "state", Cookie="y7=99999999999." + "0" * 64)[0], 401)
        with urlopen(base) as r:
            self.assertIn("login.js", r.read().decode())
        with urlopen(Request(base + "/api/login", json.dumps({"password": server.PASSWORD}).encode(),
                             {"Content-Type": "application/json", **host})) as r:
            cookie = r.headers["Set-Cookie"]
        self.assertIn("HttpOnly; SameSite=Strict", cookie)
        cookie = cookie.split(";")[0]
        status, s = self.call("GET", "state", Cookie=cookie, **host)
        self.assertEqual((status, s["password"]), (200, True))
        self.assertNotIn("secret", s)
        with urlopen(Request(base, headers={"Cookie": cookie})) as r:
            self.assertIn("app.js", r.read().decode())
        expired = "1." + server.sign("1")
        self.assertEqual(self.call("GET", "state", Cookie="y7=" + expired)[0], 401)
        server.PASSWORD = "换了密码"
        self.assertEqual(self.call("GET", "state", Cookie=cookie)[0], 401)
        for _ in range(5):
            self.assertEqual(self.call("POST", "login", {"password": "猜"})[1]["error"]["zh"], "密码不对")
        self.assertIn("一分钟", self.call("POST", "login", {"password": server.PASSWORD})[1]["error"]["zh"])

    def test_push(self):
        sent, fail = [], []

        def fake(*a):
            if fail:
                raise push.Failed("quota")
            sent.append(a)
        self.addCleanup(setattr, push, "send", push.send)
        push.send = fake
        later = lambda **k: self.age(**k) or server.flush_push()
        new = lambda t: self.call("POST", "tasks", {"title": t, "owner_id": 1})[1]["id"]
        done = lambda i, s="done": self.call("PATCH", "tasks/%d" % i, {"status": s})
        a, b, d = new("Essay [1]"), new("数学"), new("Undone")
        done(a)
        later(minutes=2)
        self.assertEqual(sent, [])  # 没设置就不推送
        self.assertEqual(self.call("POST", "push/test")[0], 400)
        for bad in ({"service": "x", "key": "k" * 20}, {"service": "serverchan", "key": "../evil/path"}, {"service": "serverchan"}):
            self.assertEqual(self.call("POST", "push", bad)[0], 400, bad)
        key = "SCT" + "a1" * 10
        self.assertEqual(self.call("POST", "push", {"service": "serverchan", "key": key})[0], 200)
        self.assertEqual(self.call("POST", "push", {"service": "serverchan", "key": ""})[0], 200)  # 留空沿用
        self.assertNotIn(key, json.dumps(self.call("GET", "state")[1]))
        self.assertEqual(self.call("POST", "push", {"service": "pushplus", "key": ""})[0], 400)
        self.assertEqual(self.call("POST", "push/test")[0], 200)
        self.assertEqual(sent.pop()[:2], ("serverchan", key))
        done(a, "todo"), done(a), done(b), done(d), done(d, "doing")
        server.flush_push()
        self.assertEqual(sent, [])  # 等一分钟
        fail.append(1)
        later(minutes=2)
        self.assertEqual(self.call("GET", "state")[1]["push"]["error"], "quota")
        fail.clear()
        server.flush_push()
        self.assertEqual(sent, [])  # 失败后先歇一会儿
        self.call("POST", "push", {"service": "serverchan", "key": ""})
        server.flush_push()
        server.flush_push()
        self.assertEqual(len(sent), 1)
        self.assertEqual(sent[0][2], "完成了 2 项任务")
        self.assertIn(r"Essay \[1\]", sent[0][3])
        self.assertNotIn("Undone", sent[0][3])
        done(a)  # 已完成的再保存一次，不重复推送
        later(minutes=2)
        self.assertEqual(len(sent), 1)
        self.call("POST", "push", {"service": ""})
        self.assertEqual(self.call("GET", "state")[1]["push"], {"service": "", "error": ""})

    def age(self, **k):
        """把排队时间往前拨。"""
        c = server.connect()
        with c:
            for r in c.execute("SELECT * FROM push_queue").fetchall():
                at = datetime.fromisoformat(r["at"]) - timedelta(**k)
                c.execute("UPDATE push_queue SET at=? WHERE task_id=?", (at.isoformat(), r["task_id"]))
        c.close()

    def test_z_clear_demo_keeps_own(self):
        i = self.call("POST", "tasks", {"title": "Mine", "owner_id": 1})[1]["id"]
        self.call("POST", "clear-demo")
        s = self.call("GET", "state")[1]
        self.assertIn(i, [t["id"] for t in s["tasks"]])
        self.assertFalse([t for t in s["tasks"] if t["demo"]])
        self.assertEqual((len(s["people"]), len(s["categories"]), s["has_demo"]), (3, 8, False))


if __name__ == "__main__":
    unittest.main()
