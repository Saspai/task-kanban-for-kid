#!/usr/bin/env python3
"""Y7 Planner 本地服务。只用 Python 标准库；数据存于 data/tasks.db。

文字字段以英文或用户输入为准，*_zh 是预置内容的中文译文；用户改写后译文清空。
"""
import hmac
import http.client
import ipaddress
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import webbrowser
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import push
import recur
import seed as sample

PACKED = getattr(sys, "frozen", False)  # 打包成 exe 运行
ROOT = sys._MEIPASS if PACKED else os.path.dirname(os.path.abspath(__file__))


def data_dir():
    """exe 可能被移动或替换，数据放在用户目录；源码运行时放在项目下。"""
    if PACKED:
        return os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "Y7Planner", "data")
    return os.path.join(ROOT, "data")


DATA = os.environ.get("TASKS_DATA") or data_dir()
DB = os.path.join(DATA, "tasks.db")
PORT = int(os.environ.get("PORT") or 8766)
HOST = os.environ.get("HOST") or "127.0.0.1"  # NAS 上设为 0.0.0.0，此时须设 PASSWORD 或 NO_PASSWORD=1
PASSWORD = os.environ.get("PASSWORD") or ""
NO_PASSWORD = os.environ.get("NO_PASSWORD") == "1"  # 明确同意局域网内免密码
LOGIN_DAYS = 180
LOCK = threading.RLock()
FAILS = []  # 最近输错密码的时刻
STATUSES = ["backlog", "todo", "doing", "review", "done"]
STATUS_NAMES = dict(zip(STATUSES, [("Later", "以后做"), ("To do", "要做"), ("Doing", "正在做"), ("To check", "待检查"), ("Done", "已完成")]))

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS types(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, name_zh TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, name_zh TEXT DEFAULT '', slot INTEGER);
CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_zh TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS templates(id INTEGER PRIMARY KEY, title TEXT NOT NULL, title_zh TEXT DEFAULT '', descr TEXT DEFAULT '',
  category_id INTEGER, type_id INTEGER, owner_id INTEGER, helpers TEXT DEFAULT '[]', priority INTEGER DEFAULT 2,
  minutes INTEGER DEFAULT 30, due_time TEXT DEFAULT '', remind_min INTEGER DEFAULT 1440, rule TEXT NOT NULL,
  last_occ TEXT, active INTEGER NOT NULL DEFAULT 1, demo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, title_zh TEXT DEFAULT '', descr TEXT DEFAULT '',
  category_id INTEGER, type_id INTEGER, owner_id INTEGER, helpers TEXT DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'todo', priority INTEGER DEFAULT 2, progress INTEGER DEFAULT 0,
  minutes INTEGER DEFAULT 30, start_date TEXT, due_date TEXT, due_time TEXT DEFAULT '', remind_min INTEGER DEFAULT 1440,
  checklist TEXT DEFAULT '[]', done_at TEXT, created_at TEXT NOT NULL,
  template_id INTEGER, occ TEXT, demo INTEGER NOT NULL DEFAULT 0, UNIQUE(template_id, occ));
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL, at TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS push_queue(task_id INTEGER PRIMARY KEY, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS logs_task ON logs(task_id);
"""
JSON_COLS = {"helpers", "checklist", "rule"}
FIELDS = {
    "types": {"name"},
    "categories": {"name"},
    "people": {"name", "active"},
    "templates": {"title", "descr", "category_id", "type_id", "owner_id", "helpers", "priority", "minutes",
                  "due_time", "remind_min", "rule", "active"},
    "tasks": {"title", "descr", "category_id", "type_id", "owner_id", "helpers", "status", "priority", "progress",
              "minutes", "start_date", "due_date", "due_time", "remind_min", "checklist", "done_at"},
}
# 错误提示的英文版；键必须与 Bad(...) 中的文字一致
ERR_EN = {
    "名称不能为空": "Please enter a name",
    "开始日期不能晚于截止日期": "The start date can't be after the due date",
    "完成时间格式不正确": "The finish time isn't valid",
    "时间格式不正确": "The time isn't valid",
    "未知状态": "Unknown status",
    "时长需在 0 到 6000 分钟之间": "Time needed must be between 0 and 6000 minutes",
    "数据格式不正确": "Something in the form isn't valid",
    "日期格式不正确": "The date isn't valid",
    "周期规则不完整": "The repeat rule isn't complete",
    "未知周期": "Unknown repeat option",
    "请至少选择一个星期几": "Pick at least one day of the week",
    "日期超出范围": "The date is out of range",
    "周末规则不正确": "The weekend option isn't valid",
    "开始日期不能晚于结束日期": "The start date can't be after the end date",
    "记录不存在，可能已被删除": "This item no longer exists",
    "所选人员、科目或类型不存在，可能已被删除": "That person, subject or type no longer exists",
    "仍有任务在使用，不能删除": "Tasks still use this, so it can't be deleted",
    "时间范围过长": "The date range is too long",
    "请填写进展内容": "Write a note first",
    "学期需按先后顺序填写，且不能重叠": "Terms must be in order and can't overlap",
    "未知操作": "Unknown action",
    "名称已存在": "That name is already used",
    "请求格式不正确": "The request isn't valid",
    "仅限本机访问": "This planner only works on this computer",
    "请先输入密码": "Please enter the password",
    "密码不对": "That password isn't right",
    "输错次数太多，请一分钟后再试": "Too many wrong tries. Wait a minute and try again",
    "内容太大": "That's too much data",
    "推送服务不正确": "Pick a push service from the list",
    "推送密钥格式不正确": "That push key doesn't look right",
    "请先保存推送设置": "Save the push settings first",
}


class Bad(Exception):
    def __init__(self, zh, en=None):
        super().__init__(zh)
        self.en = en


def now():
    return datetime.now().isoformat(timespec="seconds")


def connect():
    c = sqlite3.connect(DB, check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c


def row(r):
    d = dict(r)
    for k in JSON_COLS & d.keys():
        d[k] = json.loads(d[k] or "[]")
    return d


def rows(c, sql, *a):
    return [row(r) for r in c.execute(sql, a)]


def check(table, d):
    """校验并只保留允许写入的字段。"""
    d = {k: v for k, v in d.items() if k in FIELDS[table]}
    for k in ("name", "title"):
        if k in d:
            d[k] = str(d[k] or "").strip()
            if not d[k]:
                raise Bad("名称不能为空")
    for k in ("start_date", "due_date"):
        if k in d:
            d[k] = _date(d[k])
    if d.get("start_date") and d.get("due_date") and d["start_date"] > d["due_date"]:
        raise Bad("开始日期不能晚于截止日期")
    if "done_at" in d and d["done_at"]:
        try:
            datetime.fromisoformat(d["done_at"])
        except (ValueError, TypeError):
            raise Bad("完成时间格式不正确")
    if d.get("due_time") and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(d["due_time"])):
        raise Bad("时间格式不正确")
    if "status" in d and d["status"] not in STATUSES:
        raise Bad("未知状态")
    try:
        for k in ("category_id", "type_id", "owner_id"):
            if k in d:
                d[k] = int(d[k]) if d[k] else None
        for k, lo, hi in (("priority", 1, 4), ("progress", 0, 100), ("remind_min", -1, 525600), ("active", 0, 1)):
            if k in d:
                d[k] = max(lo, min(hi, int(d[k])))
        if "minutes" in d:
            d["minutes"] = int(d["minutes"] or 0)
            if not 0 <= d["minutes"] <= 6000:
                raise Bad("时长需在 0 到 6000 分钟之间")
        if "helpers" in d:
            d["helpers"] = sorted({int(x) for x in d["helpers"]})
        if "checklist" in d:
            d["checklist"] = [{"text": str(x["text"]), "zh": str(x.get("zh") or ""), "done": bool(x["done"])} for x in d["checklist"]]
    except (ValueError, TypeError, KeyError, AttributeError):
        raise Bad("数据格式不正确")
    if "rule" in d:
        d["rule"] = check_rule(d["rule"])
    return d


def _date(v):
    if not v:
        return None
    try:
        return date.fromisoformat(v).isoformat()
    except (ValueError, TypeError):
        raise Bad("日期格式不正确")


def check_rule(r):
    try:
        out = {"freq": r["freq"], "weekdays": sorted({int(x) for x in r.get("weekdays") or []}),
               "day": int(r.get("day") or 1), "month": int(r.get("month") or 1),
               "weekend": r.get("weekend") or "none", "lead_days": max(0, min(90, int(r.get("lead_days") or 0))),
               "term_only": bool(r.get("term_only")),
               "start_date": _date(r.get("start_date")), "end_date": _date(r.get("end_date"))}
    except (KeyError, TypeError, ValueError, AttributeError):
        raise Bad("周期规则不完整")
    if out["freq"] not in ("daily", "workday", "weekly", "fortnightly", "monthly", "yearly"):
        raise Bad("未知周期")
    if out["freq"] in ("weekly", "fortnightly") and not (out["weekdays"] and all(1 <= x <= 7 for x in out["weekdays"])):
        raise Bad("请至少选择一个星期几")
    if not (out["day"] == -1 or 1 <= out["day"] <= 31) or not 1 <= out["month"] <= 12:
        raise Bad("日期超出范围")
    if out["weekend"] not in ("none", "before", "after"):
        raise Bad("周末规则不正确")
    if out["start_date"] and out["end_date"] and out["start_date"] > out["end_date"]:
        raise Bad("开始日期不能晚于结束日期")
    return out


def enc(d):
    return {k: json.dumps(v, ensure_ascii=False) if k in JSON_COLS else v for k, v in d.items()}


def insert(c, table, d):
    d = enc(d)
    cur = c.execute("INSERT INTO %s(%s) VALUES(%s)" % (table, ",".join(d), ",".join("?" * len(d))), list(d.values()))
    return cur.lastrowid


def note(c, tid, text):
    c.execute("INSERT INTO logs(task_id,at,kind,text) VALUES(?,?,'note',?)", (tid, now(), text))


def event(c, tid, en, zh):
    """自动记录存成中英两份，界面按语言显示。"""
    c.execute("INSERT INTO logs(task_id,at,kind,text) VALUES(?,?,'event',?)",
              (tid, now(), json.dumps({"en": en, "zh": zh}, ensure_ascii=False)))


def get_terms(c):
    r = c.execute("SELECT value FROM meta WHERE key='terms'").fetchone()
    return json.loads(r["value"]) if r else {"state": "", "terms": []}


def set_terms(c, body):
    try:
        terms = [{"from": _date(t["from"]), "to": _date(t["to"])} for t in body["terms"] if t["from"] or t["to"]]
    except (KeyError, TypeError):
        raise Bad("数据格式不正确")
    flat = [d for t in terms for d in (t["from"], t["to"])]
    if None in flat or flat != sorted(flat) or any(a["to"] == b["from"] for a, b in zip(terms, terms[1:])):
        raise Bad("学期需按先后顺序填写，且不能重叠")
    v = json.dumps({"state": str(body.get("state") or "")[:10], "terms": terms})
    c.execute("INSERT INTO meta VALUES('terms',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (v,))


def get_push(c):
    r = c.execute("SELECT value FROM meta WHERE key='push'").fetchone()
    return json.loads(r["value"]) if r else {"service": "", "key": "", "error": "", "failed_at": ""}


def save_push(c, p):
    c.execute("INSERT INTO meta VALUES('push',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(p),))


def set_push(c, body):
    """密钥留空表示沿用原来的；选“不推送”会删掉密钥。"""
    service, key = str(body.get("service") or ""), str(body.get("key") or "").strip()
    old = get_push(c)
    if service and service not in push.SERVICES:
        raise Bad("推送服务不正确")
    if service and not key and service == old["service"]:
        key = old["key"]
    if service and not re.fullmatch(r"[A-Za-z0-9]{10,100}", key):  # 密钥会拼进网址
        raise Bad("推送密钥格式不正确")
    if not service:
        c.execute("DELETE FROM push_queue")
    save_push(c, {"service": service, "key": key if service else "", "error": "", "failed_at": ""})


def queue_push(c, i, was, status):
    """刚完成的任务排队等推送；还没推送就改回未完成的，撤掉。"""
    if status == "done" and was != "done" and get_push(c)["service"]:
        c.execute("INSERT OR REPLACE INTO push_queue VALUES(?,?)", (i, now()))
    elif status != "done":
        c.execute("DELETE FROM push_queue WHERE task_id=?", (i,))


def test_push():
    with LOCK:
        c = connect()
        p = get_push(c)
        c.close()
    if not p["service"]:
        raise Bad("请先保存推送设置")
    try:
        push.send(p["service"], p["key"], "任务本测试消息", "收到这条，说明微信推送已经设好。")
    except push.Failed as e:
        raise Bad("推送失败：%s" % e, "Push failed: %s" % e)


def flush_push():
    """把排队的完成消息合并成一条发出。联网时不占用 LOCK，以免页面卡住。"""
    ago = lambda **k: (datetime.now() - timedelta(**k)).isoformat(timespec="seconds")
    with LOCK:
        c = connect()
        with c:
            c.execute("DELETE FROM push_queue WHERE at<?", (ago(days=1),))  # 一天还没发出去就不再发
            p = get_push(c)
            q = rows(c, "SELECT q.task_id, q.at, t.title, t.title_zh, p.name, p.name_zh, s.name subject, s.name_zh subject_zh"
                        " FROM push_queue q JOIN tasks t ON t.id=q.task_id LEFT JOIN people p ON p.id=t.owner_id"
                        " LEFT JOIN categories s ON s.id=t.category_id ORDER BY q.at, q.task_id")
        c.close()
    # 最后一项完成满 1 分钟才发，连着完成的几项合成一条；失败后隔 30 分钟再试
    if not p["service"] or not q or q[-1]["at"] > ago(minutes=1) or p["failed_at"] > ago(minutes=30):
        return
    error = ""
    try:
        push.send(p["service"], p["key"], *push.message(q))
    except push.Failed as e:
        error = str(e)
    with LOCK:
        c = connect()
        with c:
            if not error:
                c.executemany("DELETE FROM push_queue WHERE task_id=? AND at=?", [(x["task_id"], x["at"]) for x in q])
            cur = get_push(c)
            if (cur["service"], cur["key"]) == (p["service"], p["key"]):  # 发送期间可能改了设置
                save_push(c, dict(cur, error=error, failed_at=now() if error else ""))
        c.close()


def get(c, table, i):
    r = c.execute("SELECT * FROM %s WHERE id=?" % table, (i,)).fetchone()
    if not r:
        raise Bad("记录不存在，可能已被删除")
    return row(r)


def check_refs(c, d, old=None):
    """新指定的人员、科目、类型必须存在。"""
    old = old or {}
    want = [(t, d[k]) for k, t in (("category_id", "categories"), ("type_id", "types"), ("owner_id", "people")) if d.get(k) and d[k] != old.get(k)]
    want += [("people", h) for h in d.get("helpers") or [] if h not in (old.get("helpers") or [])]
    for table, i in want:
        if not c.execute("SELECT 1 FROM %s WHERE id=?" % table, (i,)).fetchone():
            raise Bad("所选人员、科目或类型不存在，可能已被删除")


def schedule(r):
    """决定落在哪些日子的规则部分；提前天数、周末调整和结束日期不影响原定日。"""
    return [r.get(k) for k in ("freq", "weekdays", "day", "month", "start_date", "term_only")]


def normalize(d, old=None):
    """状态、进度、完成时间保持一致。"""
    cur = dict(old or {"status": "todo", "progress": 0, "done_at": None})
    was = cur["status"]
    cur.update(d)
    if cur["status"] == "done":
        d["progress"] = 100
        if not cur.get("done_at"):
            d["done_at"] = now()
    else:
        d["done_at"] = None
        if was == "done" and cur["progress"] == 100:
            d["progress"] = 90
    return d


def describe(c, old, new):
    """把关键字段变化写成 (英文, 中文) 进展记录。"""
    def nm(i):
        r = i and c.execute("SELECT name, name_zh FROM people WHERE id=?", (i,)).fetchone()
        return (r["name"], r["name_zh"] or r["name"]) if r else ("Anyone", "未指定")
    out = []

    def add(en, zh, a, b):
        out.append(("%s: %s → %s" % (en, a[0], b[0]), "%s：%s → %s" % (zh, a[1], b[1])))
    for k, v in new.items():
        if old.get(k) == v:
            continue
        if k == "status":
            add("Status", "进展", STATUS_NAMES[old[k]], STATUS_NAMES[v])
        elif k == "owner_id":
            add("Who", "谁来做", nm(old[k]), nm(v))
        elif k == "due_date":
            add("Due", "截止日期", *((x, x) if x else ("not set", "未设") for x in (old[k], v)))
        elif k == "progress" and new.get("status") in (None, old["status"]):
            add("Progress", "进度", *(("%d%%" % x,) * 2 for x in (old[k], v)))
    return ("; ".join(x[0] for x in out), "；".join(x[1] for x in out)) if out else None


def generate(c):
    """按重复规则生成到期任务。UNIQUE(template_id, occ) 保证不重复。"""
    today, terms = date.today(), get_terms(c)["terms"]
    for t in rows(c, "SELECT * FROM templates WHERE active=1"):
        for occ, due in recur.to_generate(t["rule"], t["last_occ"], today, terms):
            exists = c.execute("SELECT 1 FROM tasks WHERE template_id=? AND occ=?", (t["id"], occ.isoformat())).fetchone()
            if not exists:
                d = {k: t[k] for k in ("title", "title_zh", "descr", "category_id", "type_id", "owner_id", "helpers", "priority",
                                       "minutes", "due_time", "remind_min", "demo")}
                start = min(due, max(today, due - timedelta(days=t["rule"]["lead_days"])))
                d.update(status="todo", start_date=start.isoformat(),
                         due_date=due.isoformat(), template_id=t["id"], occ=occ.isoformat(), created_at=now())
                event(c, insert(c, "tasks", d), "Added automatically from a repeating task", "由重复任务自动添加")
            c.execute("UPDATE templates SET last_occ=? WHERE id=?", (occ.isoformat(), t["id"]))


def backup():
    """每天首次运行时备份一次，保留最近 14 份。"""
    folder = os.path.join(DATA, "backups")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, "tasks-%s.db" % date.today().isoformat())
    if not os.path.exists(path):
        src, dst = connect(), sqlite3.connect(path)
        with dst:
            src.backup(dst)
        dst.close()
        src.close()
    old = sorted(f for f in os.listdir(folder) if re.fullmatch(r"tasks-\d{4}-\d\d-\d\d\.db", f))
    for f in old[:-14]:
        os.remove(os.path.join(folder, f))


def tick():
    while True:
        try:
            with LOCK:
                c = connect()
                with c:
                    generate(c)
                c.close()
                backup()
            flush_push()
        except Exception as e:  # 后台线程不能因一次失败而停止
            print("后台任务出错：", e, file=sys.stderr)
        time.sleep(60)


def sign(expiry):
    """登录凭证的签名。密钥随机生成并存在数据库；改密码后旧凭证全部失效。"""
    with LOCK:
        c = connect()
        try:
            with c:
                c.execute("INSERT OR IGNORE INTO meta VALUES('secret',?)", (secrets.token_hex(32),))
                key = c.execute("SELECT value FROM meta WHERE key='secret'").fetchone()["value"]
        finally:
            c.close()
    return hmac.new(key.encode(), ("%s|%s" % (expiry, PASSWORD)).encode(), "sha256").hexdigest()


def host_ok(host):
    """免密码时检查网址里的主机名，防止外部网站借用户的浏览器读写数据。"""
    name = re.sub(r":\d+$", "", host or "").strip("[]").lower()
    if name in ("localhost", "127.0.0.1"):
        return True
    if not NO_PASSWORD:
        return False
    try:
        return ipaddress.ip_address(name).is_private
    except ValueError:  # 家里的设备名：mynas 或 mynas.local
        return bool(name) and ("." not in name or name.endswith(".local"))


def signed_in(cookie):
    m = re.search(r"(?:^|;\s*)y7=(\d{1,12})\.([0-9a-f]{64})(?:;|$)", cookie or "")
    return bool(m) and int(m[1]) > time.time() and hmac.compare_digest(m[2], sign(m[1]))


def login(password):
    """密码正确则返回登录凭证。一分钟内输错 5 次就暂停，防止逐个猜。"""
    with LOCK:
        FAILS[:] = [t for t in FAILS if time.time() - t < 60]
        if len(FAILS) >= 5:
            raise Bad("输错次数太多，请一分钟后再试")
        if not hmac.compare_digest(str(password).encode(), PASSWORD.encode()):
            FAILS.append(time.time())
            raise Bad("密码不对")
    expiry = str(int(time.time()) + LOGIN_DAYS * 86400)
    return expiry + "." + sign(expiry)


def seed(c):
    if c.execute("SELECT 1 FROM meta WHERE key='seeded'").fetchone():
        return
    sample.fill(c, insert, check_rule, set_terms)
    c.execute("INSERT INTO meta VALUES('seeded','1')")


def clear_demo(c):
    c.execute("DELETE FROM logs WHERE task_id IN (SELECT id FROM tasks WHERE demo=1)")
    c.execute("DELETE FROM tasks WHERE demo=1")
    c.execute("DELETE FROM templates WHERE demo=1")


def people_in_use(c):
    used = set()
    for t in rows(c, "SELECT owner_id, helpers FROM tasks") + \
            rows(c, "SELECT owner_id, helpers FROM templates"):
        used |= {t["owner_id"], *t["helpers"]}
    return used


def in_use(c, table, i):
    if table == "people":
        return i in people_in_use(c)
    col = {"types": "type_id", "categories": "category_id"}[table]
    return any(c.execute("SELECT 1 FROM %s WHERE %s=? LIMIT 1" % (t, col), (i,)).fetchone() for t in ("tasks", "templates"))


def create(c, table, body):
    d = check(table, body)
    if table in ("tasks", "templates") and "title" not in d or table not in ("tasks", "templates") and "name" not in d:
        raise Bad("名称不能为空")
    check_refs(c, d)
    if table == "tasks":
        d = normalize(d)
        d["created_at"] = now()
        i = insert(c, table, d)
        event(c, i, "Task created", "创建任务")
        queue_push(c, i, None, d.get("status"))
        return i
    if table == "templates":
        if "rule" not in d:
            raise Bad("周期规则不完整")
        d["last_occ"] = (date.today() - timedelta(days=1)).isoformat()
        i = insert(c, table, d)
        generate(c)
        return i
    if table == "categories":
        used = {r["slot"] for r in c.execute("SELECT slot FROM categories")}
        d["slot"] = next((s for s in range(1, 9) if s not in used), 0)  # 0 = 中性灰，颜色不重复使用
    return insert(c, table, d)


def update(c, table, i, body):
    old = get(c, table, i)
    d = check(table, body)
    check_refs(c, d, old)
    for k in ("name", "title"):
        if k in d:
            if d[k] in (old[k], old[k + "_zh"]):  # 界面显示的是译文，没有真正改动
                del d[k]
            else:
                d[k + "_zh"] = ""
    if "title" in d and old.get("demo"):
        d["demo"] = 0  # 改过名的示例视为用户自己的数据，清空示例时保留
    if table == "tasks":
        merged = dict(old, **d)
        if merged["start_date"] and merged["due_date"] and merged["start_date"] > merged["due_date"]:
            raise Bad("开始日期不能晚于截止日期")
        d = normalize(d, old)
        text = describe(c, old, d)
        if text:
            event(c, i, *text)
        if "status" in d:
            queue_push(c, i, old["status"], d["status"])
    if table == "templates" and d.get("active") == 1 and not old["active"]:
        # 停用期间错过的不补
        d["last_occ"] = max(old["last_occ"] or "", (date.today() - timedelta(days=1)).isoformat())
    if table == "templates" and "rule" in d and schedule(d["rule"]) != schedule(old["rule"]):
        # 周期变了就从今天起重新排，否则旧周期已生成到的日期之前会漏掉
        d["last_occ"] = (date.today() - timedelta(days=1)).isoformat()
    if d:
        e = enc(d)
        c.execute("UPDATE %s SET %s WHERE id=?" % (table, ",".join(k + "=?" for k in e)), [*e.values(), i])
    if table == "templates":
        generate(c)
    return i


def delete(c, table, i):
    get(c, table, i)
    if table in ("people", "types", "categories") and in_use(c, table, i):
        raise Bad("仍有任务在使用，不能删除")
    if table == "tasks":
        c.execute("DELETE FROM logs WHERE task_id=?", (i,))
        c.execute("DELETE FROM push_queue WHERE task_id=?", (i,))
    if table == "templates":  # 已生成的任务保留
        c.execute("UPDATE tasks SET template_id=NULL, occ=NULL WHERE template_id=?", (i,))
    c.execute("DELETE FROM %s WHERE id=?" % table, (i,))


def state(c):
    s = {t: rows(c, "SELECT * FROM %s ORDER BY id" % t) for t in FIELDS}
    s["has_demo"] = any(x.get("demo") for t in ("tasks", "templates") for x in s[t])
    p = get_push(c)  # 密钥不发给页面
    s.update(get_terms(c), presets=sample.PRESETS, password=bool(PASSWORD), push={"service": p["service"], "error": p["error"]})
    return s


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json; charset=utf-8", extra=()):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def fail(self, code, zh, en=None):
        self.send(code, {"error": {"zh": zh, "en": en or ERR_EN.get(zh, zh)}})

    def handle_any(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 <= n <= 5_000_000:
                self.close_connection = True
                return self.fail(413, "内容太大")
            raw = self.rfile.read(n) if n else b""
            # 只接受本机页面的请求，防止其他网站读写数据
            if not PASSWORD and not host_ok(self.headers.get("Host")):
                return self.fail(403, "仅限本机访问")
            u = urlparse(self.path)
            ok = not PASSWORD or signed_in(self.headers.get("Cookie"))
            if not u.path.startswith("/api/"):
                return self.static(u.path if ok or u.path != "/" else "login.html")
            if self.command != "GET" and self.headers.get("Content-Type") != "application/json":
                return self.fail(415, "请求格式不正确")
            body = json.loads(raw) if raw else {}
            if not isinstance(body, dict):
                raise Bad("请求格式不正确")
            if PASSWORD and self.command == "POST" and u.path in ("/api/login", "/api/logout"):
                token, age = (login(body.get("password") or ""), LOGIN_DAYS * 86400) if u.path == "/api/login" else ("", 0)
                return self.send(200, {"ok": True}, extra=[
                    ("Set-Cookie", "y7=%s; Path=/; Max-Age=%d; HttpOnly; SameSite=Strict" % (token, age))])
            if not ok:
                return self.fail(401, "请先输入密码")
            if self.command == "POST" and u.path == "/api/push/test":  # 要联网，不能占着 LOCK
                test_push()
                return self.send(200, {"ok": True})
            with LOCK:
                c = connect()
                try:
                    with c:
                        out = self.api(c, u.path[5:].strip("/").split("/"), parse_qs(u.query), body)
                finally:
                    c.close()
            self.send(200, out)
        except Bad as e:
            self.fail(400, str(e), e.en)
        except sqlite3.IntegrityError:
            self.fail(400, "名称已存在")
        except (ValueError, KeyError, OverflowError):
            self.fail(400, "请求格式不正确")
        except (BrokenPipeError, ConnectionResetError):
            pass

    do_GET = do_POST = do_PATCH = do_DELETE = handle_any

    def api(self, c, p, q, body):
        m = self.command
        if m == "GET" and p == ["state"]:
            return state(c)
        if m == "GET" and p == ["upcoming"]:
            a, b = date.fromisoformat(q["from"][0]), date.fromisoformat(q["to"][0])
            if (b - a).days > 400:
                raise Bad("时间范围过长")
            terms = get_terms(c)["terms"]
            made = {(r["template_id"], r["occ"]) for r in c.execute("SELECT template_id, occ FROM tasks WHERE occ IS NOT NULL")}
            return [dict(template_id=t["id"], due_date=due.isoformat())
                    for t in rows(c, "SELECT * FROM templates WHERE active=1")
                    for occ, due in recur.occurrences(t["rule"], a, b, terms)
                    if occ.isoformat() > (t["last_occ"] or "") and (t["id"], occ.isoformat()) not in made]
        if m == "POST" and p == ["terms"]:
            set_terms(c, body)
            # 学期变了，仅限学期的重复任务从今天起重新排
            for t in rows(c, "SELECT * FROM templates"):
                if t["rule"].get("term_only"):
                    c.execute("UPDATE templates SET last_occ=? WHERE id=?", ((date.today() - timedelta(days=1)).isoformat(), t["id"]))
            generate(c)
            return {"ok": True}
        if m == "POST" and p == ["push"]:
            set_push(c, body)
            return {"ok": True}
        if m == "POST" and p == ["clear-demo"]:
            clear_demo(c)
            return {"ok": True}
        if len(p) == 3 and p[0] == "tasks" and p[2] == "logs":
            i = int(p[1])
            get(c, "tasks", i)
            if m == "POST":
                text = str(body.get("text") or "").strip()
                if not text:
                    raise Bad("请填写进展内容")
                note(c, i, text)
            return rows(c, "SELECT * FROM logs WHERE task_id=? ORDER BY id DESC", i)
        if p[0] in FIELDS:
            if m == "POST" and len(p) == 1:
                return {"id": create(c, p[0], body)}
            if m == "PATCH" and len(p) == 2:
                return {"id": update(c, p[0], int(p[1]), body)}
            if m == "DELETE" and len(p) == 2:
                delete(c, p[0], int(p[1]))
                return {"ok": True}
        raise Bad("未知操作")

    def static(self, path):
        types = {"index.html": "text/html", "login.html": "text/html", "login.js": "text/javascript", "app.js": "text/javascript", "stats.js": "text/javascript",
                 "report.js": "text/javascript", "i18n.js": "text/javascript",
                 "style.css": "text/css"}
        name = path.strip("/") or "index.html"
        if name not in types:
            return self.send(404, b"Not found", "text/plain")
        with open(os.path.join(ROOT, "static", name), "rb") as f:
            self.send(200, f.read(), types[name] + "; charset=utf-8",
                      [("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")])


class Server(ThreadingHTTPServer):
    # Windows 上地址复用会让两个程序同时占用一个端口，必须关闭才能发现重复启动
    allow_reuse_address = os.name != "nt"


def already_running():
    """端口上运行的是不是本程序。"""
    try:
        c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=3)
        c.request("GET", "/api/state")
        return "presets" in json.loads(c.getresponse().read())
    except (OSError, http.client.HTTPException, ValueError, TypeError):
        return False


def show(url):
    if PACKED and not os.environ.get("NO_BROWSER"):
        webbrowser.open(url)


def init():
    os.makedirs(DATA, exist_ok=True)
    c = connect()
    with c:
        c.executescript(SCHEMA)
        seed(c)
        generate(c)
    c.close()


def main():
    if HOST not in ("127.0.0.1", "localhost") and len(PASSWORD) < 6 and (PASSWORD or not NO_PASSWORD):
        sys.exit("Set PASSWORD (6 or more characters), or NO_PASSWORD=1, before opening the planner to your network.\n"
                 "开放给局域网前，请先设置 PASSWORD（至少 6 个字符），或用 NO_PASSWORD=1 明确免密码。")
    for s in (sys.stdout, sys.stderr):
        if s:
            s.reconfigure(errors="replace")  # 非中文系统的窗口可能显示不了中文，不能因此退出
    url = "http://localhost:%d" % PORT
    try:
        srv = Server((HOST, PORT), Handler)
    except OSError:
        if PACKED and already_running():
            print("Already running, opening / 已在运行，正在打开 " + url)
            return show(url)
        sys.exit("Port %d is in use. The planner may already be running: http://localhost:%d\n端口已被占用，程序可能已在运行，请直接打开上面的网址" % (PORT, PORT))
    init()
    threading.Thread(target=tick, daemon=True).start()
    print("Y7 Planner / 七年级任务本\n%s\nData / 数据位置: %s\nClose this window to stop / 关闭此窗口即停止" % (url, DATA), flush=True)
    show(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    try:
        main()
    except (Exception, SystemExit) as e:
        if not PACKED:
            raise
        print(e, file=sys.stderr)  # 双击运行时窗口会立即关闭，停下来让用户看到原因
        try:
            input("Press Enter to close / 按回车键关闭")
        except EOFError:
            pass
        sys.exit(1)
