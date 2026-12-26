# Y7 Planner / 七年级任务本

A task planner for a Year 7 student in Australia. It covers homework, assignments, tests, chores and activities, in English and Chinese. It runs on one computer, keeps its data there, and needs only Python.

给澳洲 Year 7 学生用的任务管理，涵盖作业、大作业、测验、家务和活动，中英文可随时切换。单机运行，数据只存在本机，只需要 Python。

![Today](docs/today-en.jpg)
![看板](docs/board-zh.jpg)

## Start / 启动

- **macOS**: double-click `Start Y7 Planner.command`. / 双击 `Start Y7 Planner.command`。
- **Any system / 其他系统**: run `python3 server.py` (Python 3.9+), then open http://localhost:8766

Switch language at the bottom left, or open `/?lang=en` or `/?lang=zh`. Close the terminal window to stop.
左下角切换语言，也可直接打开 `/?lang=en` 或 `/?lang=zh`。关闭终端窗口即停止。

```bash
git clone https://github.com/Saspai/task-kanban-for-kid.git
cd task-kanban-for-kid
python3 server.py
```

The planner starts with sample tasks. Choose your state in Settings, then clear the samples.
首次启动带有示例任务。先在“设置”里选所在的州，再清空示例。

## For AI assistants / 给 AI 助手的部署说明

1. Check that `python3 --version` is 3.9 or later (`py --version` on Windows). There is nothing to install: no pip packages, Node.js, Docker or separate database. / 确认 Python 不低于 3.9，不需要安装其他组件。
2. Clone the repository as above and run `python3 -m unittest`. It should end with `OK`; tests use a temporary folder. / 克隆后运行测试，应显示 `OK`，不影响正式数据。
3. Run `python3 server.py` in the background or its own terminal. It does not exit by itself. / 在后台或单独终端启动，这是常驻进程。
4. Check that `curl -s http://localhost:8766/api/state` returns JSON containing `tasks` and `terms`. / 确认该地址返回含 `tasks` 和 `terms` 的 JSON。
5. Tell the user the address, how to stop and restart it, where the data is, and how to set the state and clear the samples. / 告诉用户访问地址、启停方法、数据位置，以及如何选州和清空示例。

- If the port is in use, the planner may already be running. Open the address first, or set `PORT`. Do not kill unknown processes. / 端口被占用时先打开网址确认，或换 `PORT`，不要结束不明进程。
- Do not expose it to a network. It has no login and only accepts `localhost` or `127.0.0.1`. / 不要暴露到局域网或公网。
- Never delete, overwrite or commit `data/`. It holds the family's own data. / 不要删除、覆盖或提交 `data/`。

## What it does / 功能

| | English | 中文 |
|---|---|---|
| Today / 今天 | Overdue, due today, next 7 days, and tasks for a parent to check. A rocket flies to the moon as the day’s tasks get done, with a countdown to the next term or holidays | 逾期、今天、接下来 7 天、等家长检查；完成当天任务时小火箭飞向月亮，并显示开学或放假倒计时 |
| Board, List, Calendar / 看板、列表、日历 | Drag cards between Later, To do, Doing, To check and Done | 在以后做、要做、正在做、待检查、已完成之间拖动 |
| Repeating / 重复任务 | Daily, weekly, fortnightly, monthly or yearly, with a “term time only” option | 每天、每周、每两周、每月、每年，可选“仅上学期间” |
| Review / 小结 | Weekly or monthly summary to copy or download | 每周、每月小结，可复制或下载 |
| Stats / 统计 | Time and tasks by subject and period | 各科目、各时段的时长和件数 |
| Settings / 设置 | School terms, subjects, task types, people | 学期、科目、类型、家人 |

## Good to know / 说明

- Term dates are the 2027 public school dates published by each state, checked on 26 December 2026. The default is NSW. Private schools can differ. NT and later years must be entered in Settings.
  学期日期为各州公布的 2027 年公立学校日期（2026-12-26 查询），默认 NSW。私立学校可能不同；北领地和以后的年份请在设置中填写。
- Public holidays are not recognised. / 不识别公众假期。
- Your own text shows as you typed it in both languages; only the built-in content is translated. / 自己输入的内容在两种语言下都按原文显示，只有预置内容有译文。
- Stats use the time each task is expected to need, not a timer. / 统计用的是任务预计时长，不是实际计时。
- Reminders appear only while the page is open. / 页面打开时才会提醒。
- There is no login, so anyone using this computer can open it. It only accepts connections from this computer. / 没有登录，能用这台电脑的人都能打开；只接受本机访问。

## Data / 数据

`data/tasks.db`, with a daily backup in `data/backups/` (last 14 kept). To restore, stop the planner and replace `tasks.db` with a backup.
每天自动备份到 `data/backups/`，保留 14 份。恢复时先停止程序，再用备份替换 `tasks.db`。

`PORT` and `TASKS_DATA` environment variables change the port and data folder. / 环境变量 `PORT`、`TASKS_DATA` 可改端口和数据目录。

## Code / 代码

`server.py` service and storage · `recur.py` repeat rules · `seed.py` subjects, term dates, sample tasks · `static/i18n.js` language · `static/app.js`, `stats.js`, `report.js` screens · `test_app.py` tests (`python3 -m unittest`)

Based on / 改自 [Saspai/task-kanban](https://github.com/Saspai/task-kanban)
