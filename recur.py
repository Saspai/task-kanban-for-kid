"""重复任务的周期规则（纯函数，便于测试）。Repeat rules."""
from calendar import monthrange
from datetime import date, timedelta


def parse(s):
    return date.fromisoformat(s)


def _day(y, m, d):
    """d = -1 表示月末；当月没有这一天时取月末。"""
    last = monthrange(y, m)[1]
    return last if d == -1 else min(d, last)


def _week(d):
    """从固定的周一起数的周序号，用来判断隔周。"""
    return (d.toordinal() - 1) // 7


def matches(rule, d):
    f = rule["freq"]
    if f == "daily":
        return True
    if f == "workday":
        return d.weekday() < 5
    if f in ("weekly", "fortnightly"):
        if d.isoweekday() not in (rule.get("weekdays") or []):
            return False
        first = parse(rule["start_date"]) if rule.get("start_date") else date(2024, 1, 1)
        return f == "weekly" or (_week(d) - _week(first)) % 2 == 0
    if d.day != _day(d.year, d.month, int(rule.get("day") or 1)):
        return False
    return f == "monthly" or (f == "yearly" and d.month == int(rule.get("month") or 1))


def shift(d, mode):
    """遇周末：none 不调整 / before 提前到周五 / after 顺延到周一。"""
    wd = d.weekday()
    if wd < 5 or mode == "none":
        return d
    return d - timedelta(days=wd - 4) if mode == "before" else d + timedelta(days=7 - wd)


def in_term(d, terms):
    return any(t["from"] <= d.isoformat() <= t["to"] for t in terms)


def occurrences(rule, start, end, terms=()):
    """返回截止日落在 [start, end] 内的 (原定日, 实际截止日)。term_only 时只保留学期内的。"""
    first = parse(rule["start_date"]) if rule.get("start_date") else date.min
    last = parse(rule["end_date"]) if rule.get("end_date") else date.max
    out = []
    d = start - timedelta(days=3)
    while d <= end + timedelta(days=3):
        if first <= d <= last and matches(rule, d):
            due = shift(d, rule.get("weekend") or "none")
            if start <= due <= end and (not rule.get("term_only") or in_term(due, terms)):
                out.append((d, due))
        d += timedelta(days=1)
    return out


def to_generate(rule, last_occ, today, terms=()):
    """本次应生成的任务。已错过的只补最近一次，避免停机后刷屏。"""
    begin = parse(last_occ) if last_occ else today - timedelta(days=1)
    end = today + timedelta(days=int(rule.get("lead_days") or 0))
    occ = [(o, due) for o, due in occurrences(rule, min(begin, today) - timedelta(days=3), end, terms) if o > begin]
    past = [x for x in occ if x[1] < today]
    return past[-1:] + [x for x in occ if x[1] >= today]
