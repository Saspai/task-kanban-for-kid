"""任务完成后的微信推送，经由 Server酱 或 PushPlus 中转。消息会经过这些第三方服务。"""
import http.client
import json
import re
from urllib.request import Request, urlopen

# 服务：(网址, 组织请求内容, 表示成功的 code)
SERVICES = {
    "serverchan": (lambda key: "https://sctapi.ftqq.com/%s.send" % key,
                   lambda key, title, text: {"title": title, "desp": text}, 0),
    "pushplus": (lambda key: "https://www.pushplus.plus/send",
                 lambda key, title, text: {"token": key, "title": title, "content": text, "template": "markdown"}, 200),
}


class Failed(Exception):
    pass


def send(service, key, title, text):
    url, body, good = SERVICES[service]
    req = Request(url(key), json.dumps(body(key, title, text)).encode(), {"Content-Type": "application/json"})
    try:
        try:
            with urlopen(req, timeout=15) as r:
                raw = r.read(100_000)
        except OSError as e:
            if not hasattr(e, "read"):
                raise
            raw = e.read(100_000)  # 出错时原因也在返回内容里
        d = json.loads(raw)
        code, why = d.get("code"), d.get("message") or d.get("msg") or d.get("info")
    except (OSError, http.client.HTTPException):
        raise Failed("连不上推送服务 / can't reach the push service")
    except (ValueError, AttributeError):
        raise Failed("推送服务返回了看不懂的内容 / unexpected reply")
    if code != good:
        raise Failed(str(why or code).replace(key, "***")[:200])


def message(tasks):
    """返回 (标题, 正文)。收消息的是家长，固定用中文。"""
    own = lambda t, k: " ".join((t[k + "_zh"] or t[k] or "").split())
    plain = lambda s: re.sub(r"([\\`*_\[\]()#<>!|~])", r"\\\1", s)  # 正文按 Markdown 显示
    first = own(tasks[0], "title")
    title = "完成：" + first if len(tasks) == 1 else "完成了 %d 项任务" % len(tasks)
    lines = ["- %s（%s）" % (plain(own(t, "title")), plain(" · ".join(
        x for x in (own(t, "subject"), own(t, "name"), t["at"][11:16]) if x))) for t in tasks]
    return title if len(title) <= 32 else title[:31] + "…", "\n".join(lines)
