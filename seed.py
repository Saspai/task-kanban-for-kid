"""首次运行写入的科目、类型、学期和示例任务。文字均为 (英文, 中文)。"""
from datetime import date, timedelta

SUBJECTS = [("English", "英语"), ("Maths", "数学"), ("Science", "科学"), ("Humanities", "人文社科"), ("Languages", "外语"),
            ("Arts & Tech", "艺术与科技"), ("PE & Sport", "体育运动"), ("Home & Life", "家庭与生活")]
TYPES = [("Homework", "作业"), ("Assignment", "大作业"), ("Test", "测验"), ("Practice", "练习"), ("Chore", "家务"),
         ("Activity", "活动"), ("Get ready", "准备事项")]
PEOPLE = [("Me", "我"), ("Mum", "妈妈"), ("Dad", "爸爸")]


def _terms(*pairs):
    return [{"from": "2027-" + a, "to": "2027-" + b} for a, b in pairs]


# 2027 年公立学校学生日期，2026-12-26 查自各州教育部门网站。NT 官网无法访问，需自行填写。
PRESETS = {
    "NSW": _terms(("02-03", "04-09"), ("04-29", "07-02"), ("07-20", "09-24"), ("10-11", "12-17")),
    "VIC": _terms(("01-28", "03-25"), ("04-12", "06-25"), ("07-12", "09-17"), ("10-04", "12-17")),
    "QLD": _terms(("01-27", "03-25"), ("04-12", "06-25"), ("07-12", "09-17"), ("10-05", "12-10")),
    "SA": _terms(("01-27", "04-09"), ("04-26", "07-02"), ("07-19", "09-24"), ("10-11", "12-10")),
    "WA": _terms(("02-01", "04-09"), ("04-27", "07-02"), ("07-19", "09-24"), ("10-11", "12-16")),
    "TAS": _terms(("02-04", "04-09"), ("04-26", "07-02"), ("07-19", "09-24"), ("10-11", "12-16")),
    "ACT": _terms(("02-01", "04-09"), ("04-28", "07-02"), ("07-20", "09-24"), ("10-12", "12-17")),
}


def school_day(terms, today):
    """今天在学期内就用今天，否则用下一学期第一天。"""
    t = today.isoformat()
    if any(x["from"] <= t <= x["to"] for x in terms):
        return today
    return next((date.fromisoformat(x["from"]) for x in terms if x["from"] > t), today)


# 标题, 科目, 类型, 协办, 状态, 优先级, 进度, 分钟, 开始, 截止, 时间, 清单
HOME = [
    (("Tidy my room and desk", "整理房间和书桌"), 8, 5, [], "todo", 2, 0, 40, -3, -1, "", []),
    (("Revise fractions and decimals", "复习分数和小数"), 2, 4, [], "doing", 2, 50, 30, -4, 0, "", []),
    (("Pack my bag for swimming", "收拾游泳包"), 7, 7, [], "todo", 3, 0, 10, 0, 1, "18:00",
     [("Swimmers and goggles", "泳衣和泳镜"), ("Towel", "毛巾"), ("Hat and sunscreen", "帽子和防晒霜")]),
    (("Set up a laptop folder for each subject", "在电脑上给每科建一个文件夹"), 6, 7, [3], "review", 2, 90, 30, -5, 1, "", []),
    (("Finish my holiday novel", "读完假期小说"), 1, 4, [], "doing", 2, 60, 180, -10, 3, "", []),
    (("Write a thank-you card to Grandma", "给奶奶写感谢卡"), 8, 6, [2], "todo", 2, 0, 20, 0, 4, "", []),
    (("Try on school uniform and shoes", "试穿校服和鞋子"), 8, 7, [2], "todo", 3, 0, 30, 1, 6, "", []),
    (("Cover and label my school books", "给课本包书皮、贴名字"), 8, 7, [2], "todo", 3, 0, 60, 2, 10, "",
     [("Buy contact and labels", "买书皮和标签"), ("Cover the books", "包书皮"), ("Write name and class", "写姓名和班级")]),
    (("Practise the trip to school", "练习一次上学路线"), 8, 7, [3], "todo", 2, 0, 60, 5, 14, "", []),
    (("Learn to cook one easy dinner", "学会做一道简单的晚餐"), 8, 6, [3], "backlog", 1, 0, 90, None, None, "", []),
    (("Pick a school club to join", "选一个想参加的学校社团"), 6, 6, [], "backlog", 1, 0, 15, None, None, "", []),
]
SCHOOL = [
    (("Swimming carnival permission note", "游泳运动会家长同意书"), 7, 7, [2], "todo", 4, 0, 5, 0, 3, "", []),
    (("Integers worksheet", "整数练习卷"), 2, 1, [], "todo", 2, 0, 30, 0, 2, "", []),
    (("Lab safety poster", "实验室安全海报"), 3, 2, [], "todo", 3, 0, 120, 3, 16, "",
     [("Find five safety rules", "找出五条安全规则"), ("Draft the layout", "画草稿"), ("Finish and colour", "完成并上色"), ("Hand in", "交作业")]),
    (("Personal narrative: first draft", "个人故事：初稿"), 1, 2, [], "todo", 3, 0, 90, 4, 12, "", []),
    (("Vocabulary quiz: greetings", "词汇小测：问候语"), 5, 3, [], "todo", 2, 0, 30, 5, 9, "", []),
    (("Integers topic test", "整数单元测验"), 2, 3, [], "todo", 4, 0, 90, 12, 19, "", []),
    (("Ancient world research project", "古代世界研究项目"), 4, 2, [], "todo", 3, 0, 240, 5, 26, "",
     [("Choose a civilisation", "选一个文明"), ("Take notes from three sources", "从三个来源做笔记"), ("Write it up", "写成文章"), ("List my sources", "列出资料来源")]),
    (("Design a phone stand", "设计一个手机支架"), 6, 2, [], "todo", 2, 0, 150, 6, 30, "", []),
]
DONE = [(("Spelling list", "拼写练习"), 1, 1, 20), (("Times tables practice", "乘法口诀练习"), 2, 4, 20), (("Plant growth diary", "植物生长日记"), 3, 1, 30),
        (("Map skills worksheet", "地图练习卷"), 4, 1, 35), (("Learn 10 new words", "学 10 个新单词"), 5, 4, 25), (("Finish my painting", "完成绘画作品"), 6, 2, 60),
        (("Netball training", "无挡板篮球训练"), 7, 6, 60), (("Vacuum the lounge room", "客厅吸尘"), 8, 5, 25)]
# 标题, 科目, 类型, 优先级, 分钟, 时间, 提醒, 规则
REPEAT = [
    (("Read for 20 minutes", "阅读 20 分钟"), 1, 4, 2, 20, "20:30", 30, dict(freq="daily")),
    (("Put the bins out", "把垃圾桶推出去"), 8, 5, 2, 10, "18:30", 60, dict(freq="weekly", weekdays=[2], lead_days=1)),
    (("Put the recycling bin out", "把回收桶推出去"), 8, 5, 2, 5, "18:30", 60, dict(freq="fortnightly", weekdays=[2], lead_days=1)),
    (("Pack my school bag for tomorrow", "收拾明天的书包"), 8, 7, 2, 10, "20:00", 30, dict(freq="weekly", weekdays=[1, 2, 3, 4], term_only=True)),
    (("Weekly maths homework", "每周数学作业"), 2, 1, 3, 40, "", 1440, dict(freq="weekly", weekdays=[5], lead_days=4, term_only=True)),
    (("Return library books", "归还图书馆的书"), 1, 7, 2, 5, "", 1440, dict(freq="weekly", weekdays=[3], lead_days=1, term_only=True)),
]


def both(k, v):
    return {k: v[0], k + "_zh": v[1]}


def fill(c, insert, check_rule, set_terms):
    today = date.today()
    terms = PRESETS["NSW"]
    set_terms(c, {"state": "NSW", "terms": terms})
    for i, n in enumerate(SUBJECTS):
        insert(c, "categories", dict(both("name", n), slot=i + 1))
    for n in TYPES:
        insert(c, "types", both("name", n))
    for n in PEOPLE:
        insert(c, "people", both("name", n))

    def day(n, base=today):
        return None if n is None else (base + timedelta(days=n)).isoformat()
    for base, items in ((today, HOME), (school_day(terms, today), SCHOOL)):
        for title, cat, typ, helpers, status, prio, prog, mins, start, due, tm, ck in items:
            if items is SCHOOL and (base + timedelta(days=due)).weekday() > 4:
                due += 7 - (base + timedelta(days=due)).weekday()  # 学校的事不落在周末
            insert(c, "tasks", dict(both("title", title), category_id=cat, type_id=typ, owner_id=1, helpers=helpers, status=status,
                   priority=prio, progress=prog, minutes=mins, start_date=day(start, base), due_date=day(due, base), due_time=tm,
                   checklist=[{"text": a, "zh": b, "done": False} for a, b in ck], created_at=day(-12) + "T09:00:00", demo=1))
    for i in range(48):
        title, cat, typ, mins = DONE[(i * 5 + i // 8) % 8]
        ago = 1 + i * 3
        late = i % 7 == 3
        insert(c, "tasks", dict(both("title", title), category_id=cat, type_id=typ, owner_id=1, helpers=[2] if i % 6 == 0 else [],
               status="done", progress=100, minutes=mins + i % 4 * 5, start_date=day(-ago - 4), due_date=day(-ago - (2 if late else -1)),
               done_at=day(-ago) + "T17:00:00", created_at=day(-ago - 5) + "T09:00:00", demo=1))
    for title, cat, typ, prio, mins, tm, rem, r in REPEAT:
        insert(c, "templates", dict(both("title", title), category_id=cat, type_id=typ, owner_id=1, priority=prio, minutes=mins,
               due_time=tm, remind_min=rem, rule=check_rule(dict(r, start_date=today.isoformat())), last_occ=day(-1), demo=1))
