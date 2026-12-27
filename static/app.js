'use strict';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = d => addDays(d, -((d.getDay() + 6) % 7));
const daysTo = s => Math.round((day(s) - day(today())) / 864e5);
const today = () => iso(new Date());
const mins = ts => ts.reduce((s, t) => s + t.minutes, 0);

const STATUS = [['backlog', L('以后做', 'Later')], ['todo', L('要做', 'To do')], ['doing', L('正在做', 'Doing')], ['review', L('待检查', 'To check')], ['done', L('已完成', 'Done')]];
const PRIO = [[4, L('紧急', 'Urgent')], [3, L('重要', 'Important')], [2, L('普通', 'Normal')], [1, L('不急', 'Low')]];
const REMIND = [[-1, L('不提醒', 'No reminder')], [0, L('到时提醒', 'When it’s due')], [30, L('提前 30 分钟', '30 minutes before')], [60, L('提前 1 小时', '1 hour before')], [1440, L('提前 1 天', '1 day before')], [4320, L('提前 3 天', '3 days before')], [10080, L('提前 7 天', '7 days before')]];
const FREQ = [['daily', L('每天', 'Every day')], ['workday', L('周一至周五', 'Monday to Friday')], ['weekly', L('每周', 'Every week')], ['fortnightly', L('每两周', 'Every fortnight')], ['monthly', L('每月', 'Every month')], ['yearly', L('每年', 'Every year')]];
const WEEK = L('周一 周二 周三 周四 周五 周六 周日', 'Mon Tue Wed Thu Fri Sat Sun').split(' ');
const VIEWS = [['today', L('今天', 'Today')], ['board', L('看板', 'Board')], ['list', L('列表', 'List')], ['calendar', L('日历', 'Calendar')], ['fixed', L('重复任务', 'Repeating')], ['report', L('小结', 'Review')], ['stats', L('统计', 'Stats')], ['settings', L('设置', 'Settings')]];
const label = (list, v) => (list.find(x => x[0] === v) || [])[1] || '';

let S = null, view = VIEWS.some(v => v[0] === location.hash.slice(1)) ? location.hash.slice(1) : 'today';
let groupBy = 'status', showDone = false, moreDone = false, sort = ['due_date', 1], month = new Date(), plans = [], dragId = null, dirty = false;
const F = { q: '', cat: '', type: '', owner: '', prio: '' };

const find = (t, id) => S[t].find(x => x.id === id);
const name = (t, id) => { const x = find(t, id); return x ? own(x, 'name') : ''; };
const who = t => name('people', t.owner_id) || L('没定', 'Anyone');

async function api(method, path, body) {
  const opt = { method };
  if (method !== 'GET') { opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(body || {}); }
  let r;
  try { r = await fetch('/api/' + path, opt); } catch { throw new Error(L('无法连接，请确认启动窗口仍开着', 'Can’t connect. Check that the planner window is still open.')); }
  if (r.status === 401) location.reload(); // 登录过期，回到密码页
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.[ZH ? 'zh' : 'en'] || L('操作失败', 'That didn’t work'));
  return j;
}
function dropStale() { for (const [k, t] of [['cat', 'categories'], ['type', 'types'], ['owner', 'people']]) if (F[k] && F[k] !== 'none' && !find(t, Number(F[k]))) F[k] = ''; }
async function loadView() { if (view === 'calendar') await loadPlans(); if (view === 'report') await Report.load(); }
async function load() { S = await api('GET', 'state'); dropStale(); await loadView(); }
async function act(fn) { try { await fn(); await load(); render(); return true; } catch (e) { toast(e.message); return false; } }

function toast(text, id) {
  const b = document.createElement('button');
  b.className = 'toast'; b.textContent = text;
  b.onclick = () => { b.remove(); if (id && !$('#dlg').open) taskForm(find('tasks', id)); };
  $('#toasts').append(b);
  setTimeout(() => b.remove(), 7000);
}

/* ---------- 学期 ---------- */
const termAt = d => S.terms.find(t => t.from <= d && d <= t.to);
// 学期编号按同一年内的顺序；周次从开学那一周算第 1 周
const termNo = t => S.terms.filter(x => x.from.slice(0, 4) === t.from.slice(0, 4)).indexOf(t) + 1;
const weekNo = (t, d) => Math.round((monday(day(d)) - monday(day(t.from))) / 6048e5) + 1;
// 首页倒计时：放假时数到开学，上学时数到放假
function countdown() {
  const d = today(), t = termAt(d), n = t || S.terms.find(x => x.from > d);
  if (!n) return `<p>${L('请在设置中填写新的学期日期', 'Add the next term dates in Settings')}</p>`;
  const left = daysTo(t ? t.to : n.from), no = termNo(n);
  const text = t ? L(`第 ${no} 学期第 ${weekNo(t, d)} 周，${left ? '距离学期结束' : '今天是最后一天'}`, `Term ${no}, Week ${weekNo(t, d)}. ${left ? 'Countdown to the last day' : 'Last day today'}`)
    : L(`第 ${no} 学期开学倒计时`, `Countdown to Term ${no}`);
  return `<div class="big">T-${left}<small>${L('天', left === 1 ? 'day' : 'days')}</small></div><p>${text}</p>`;
}
// 当天任务完成多少，火箭就沿弧线飞多远
function flight(done, total) {
  const p = total ? done / total : 0, k = .1 + .74 * p, q = 1 - k, P = [[34, 128], [270, -46], [476, 62]];
  const at = i => q * q * P[0][i] + 2 * q * k * P[1][i] + k * k * P[2][i], d = i => 2 * q * (P[1][i] - P[0][i]) + 2 * k * (P[2][i] - P[1][i]);
  const [x, y] = [at(0), at(1)], turn = Math.atan2(d(1), d(0)) * 180 / Math.PI + 90, curve = `M${P[0]}Q${P[1]} ${P[2]}`;
  const text = !total ? L('今天没有任务，休息待命', 'No tasks today. Standing by') : done === total ? L(`${total} 件全部完成，登月成功！`, `All ${total} done. You made it to the moon!`) : L(`今天完成 ${done} / ${total}`, `${done} of ${total} done today`);
  return `<figure><svg viewBox="0 0 520 150" role="img" aria-label="${esc(text)}">
    <path d="${curve}" fill="none" stroke="#4a545f" stroke-width="1.5" stroke-dasharray="3 6"/><path d="${curve}" fill="none" stroke="#fff" stroke-width="2" pathLength="100" stroke-dasharray="${total ? k * 100 : 0} 200"/>
    <circle cx="34" cy="128" r="20" fill="#338ced"/><path d="M20 118Q30 110 37 117T50 119Q52 130 42 130T28 136Q17 130 20 118Z" fill="#58c98a"/>
    <g class="bob"><circle cx="488" cy="58" r="24" fill="#f1e6c8"/><circle cx="500" cy="47" r="4" fill="#dccfa9"/><circle cx="474" cy="70" r="3" fill="#dccfa9"/><circle cx="481" cy="55" r="2" fill="#1a1f26"/><circle cx="494" cy="55" r="2" fill="#1a1f26"/><path d="M482 63Q487.500 69 493 63" fill="none" stroke="#1a1f26" stroke-width="2" stroke-linecap="round"/></g>
    <g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)}) scale(.85)">${ROCKET}</g></svg><figcaption>${text}</figcaption></figure>`;
}
function launch(el) {
  const r = el.getBoundingClientRect();
  document.body.insertAdjacentHTML('beforeend', rocketSvg('launch'));
  const x = document.body.lastElementChild;
  x.style.left = r.left + r.width / 2 - 22 + 'px'; x.style.top = r.top - 20 + 'px';
  setTimeout(() => x.remove(), 1400);
}

/* ---------- 任务判断 ---------- */
const dueAt = t => new Date(`${t.due_date}T${t.due_time || '23:59'}:${t.due_time ? '00' : '59'}`);
const isLate = t => t.status !== 'done' && !!t.due_date && new Date() > dueAt(t);
const onTime = t => new Date(t.done_at) <= new Date(t.due_date + 'T23:59:59');
const remindAt = t => new Date(new Date(`${t.due_date}T${t.due_time || '09:00'}:00`) - t.remind_min * 6e4);
const isToday = t => t.status !== 'done' && t.due_date === today() && !isLate(t);
const byUrgency = (a, b) => b.priority - a.priority || (a.due_date || '9').localeCompare(b.due_date || '9') || a.id - b.id;
const byDue = (a, b) => (a.due_date + (a.due_time || '99')).localeCompare(b.due_date + (b.due_time || '99')) || byUrgency(a, b);
const hasText = t => { const q = F.q.trim().toLowerCase(); return !q || [t.title, t.title_zh, t.descr].join(' ').toLowerCase().includes(q); };
const passes = t => hasText(t) && (!F.cat || String(t.category_id) === F.cat) && (!F.type || String(t.type_id) === F.type) && (!F.prio || String(t.priority) === F.prio)
  && (!F.owner || String(t.owner_id ?? 'none') === F.owner || (view !== 'stats' && t.helpers.includes(Number(F.owner))));
const filtered = () => S.tasks.filter(passes);

/* ---------- 小组件 ---------- */
const catTag = c => `<span class="cat"><i class="sw" style="background:var(--c${c.slot || 0})"></i>${esc(own(c, 'name'))}</span>`;
const taskCat = t => catTag(find('categories', t.category_id) || { name: L('未分科目', 'No subject'), slot: 0 });
function dueText(t) {
  if (!t.due_date) return `<span>${L('没有日期', 'No date')}</span>`;
  const n = daysTo(t.due_date), time = t.due_time ? ' ' + t.due_time : '';
  if (isLate(t)) return `<span class="due late">${n < 0 ? L(`逾期 ${-n} 天`, `${plural(-n, 'day')} late`) : L('逾期', 'Late') + time}</span>`;
  const rel = n === 0 ? L('今天', 'Today') : n === 1 ? L('明天', 'Tomorrow') : dDay(t.due_date);
  return `<span class="due ${t.status !== 'done' && n >= 0 && n <= 1 ? 'near' : ''}">${rel}${time}</span>`;
}
const opts = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
const refs = (t, v) => S[t].filter(x => t !== 'people' || x.active || x.id === v).map(x => [x.id, own(x, 'name')]);

/* ---------- 页面框架 ---------- */
function render() {
  if (!S) return;
  const hot = S.tasks.filter(t => t.status !== 'review' && (isLate(t) || isToday(t))).length, app = L('七年级任务本', 'Y7 Planner');
  document.title = (hot ? `(${hot}) ` : '') + app;
  $('#brand').innerHTML = rocketSvg() + esc(app);
  document.querySelectorAll('.lang button').forEach(b => b.setAttribute('aria-pressed', (b.dataset.v === 'zh') === ZH));
  $('#nav').innerHTML = VIEWS.map(([k, l]) => `<button data-act="go" data-v="${k}" ${view === k ? 'aria-current="page"' : ''}>${l}${k === 'today' && hot ? `<span class="count hot">${hot}</span>` : ''}</button>`).join('');
  $('#notice').innerHTML = S.has_demo ? `<span>${L('现在显示的是示例任务。', 'These are sample tasks.')}</span><button data-act="clear-demo">${L('清空示例，开始使用', 'Clear them and start fresh')}</button>` : '';
  const keep = document.activeElement?.id === 'q' ? $('#q').selectionStart : null;
  $('#head').innerHTML = header();
  if (keep !== null && $('#q')) { $('#q').focus(); $('#q').setSelectionRange(keep, keep); }
  renderView();
}
function renderView() {
  const scroll = [...document.querySelectorAll('.cards')].map(e => e.scrollTop), box = $('#view'), top = box.scrollTop, left = box.scrollLeft;
  box.innerHTML = { today: todayView, board, list, calendar, fixed, report: () => Report.view(), stats: () => Stats.view(), settings }[view]();
  document.querySelectorAll('.cards').forEach((e, i) => { e.scrollTop = scroll[i] || 0; });
  box.scrollTop = top; box.scrollLeft = left;
}
function header() {
  const h = `<h2>${view === 'today' ? LONG.format(new Date()) : label(VIEWS, view)}</h2>`, add = `<button class="primary" data-act="new-task">${L('新建任务', 'New task')}</button>`;
  if (view === 'settings') return `<div class="bar">${h}</div>`;
  if (view === 'fixed') return `<div class="bar">${h}<button class="primary" data-act="new-fixed">${L('新建重复任务', 'New repeating task')}</button></div>`;
  if (view === 'today') return `<div class="bar">${h}${window.isSecureContext && 'Notification' in window && Notification.permission === 'default' ? `<button data-act="notify">${L('开启桌面通知', 'Turn on notifications')}</button>` : ''}${add}</div>`;
  const sel = (k, l, list) => `<select data-filter="${k}" aria-label="${l}"><option value="">${l}</option>${opts(list, F[k])}</select>`, find_ = L('搜索任务', 'Search tasks');
  const filters = `<input id="q" type="search" placeholder="${find_}" aria-label="${find_}" value="${esc(F.q)}">
    ${sel('cat', L('全部科目', 'All subjects'), refs('categories'))}${sel('type', L('全部类型', 'All types'), refs('types'))}${sel('owner', L('所有人', 'Everyone'), [['none', L('没定谁来做', 'Anyone')], ...refs('people', Number(F.owner))])}${sel('prio', L('全部优先级', 'All priorities'), PRIO)}`;
  let extra = '';
  if (view === 'board') extra = `<label class="check">${L('分组', 'Group by')}<select data-group>${opts([['status', L('进展', 'Status')], ['category_id', L('科目', 'Subject')], ['type_id', L('类型', 'Type')], ['priority', L('优先级', 'Priority')], ['owner_id', L('谁来做', 'Who')]], groupBy)}</select></label>`;
  if ((view === 'board' && groupBy !== 'status') || view === 'list') extra += `<label class="check"><input type="checkbox" data-done ${showDone ? 'checked' : ''}>${L('显示已完成', 'Show finished')}</label>`;
  if (view === 'list') extra += `<button data-act="list-csv">${L('导出 CSV', 'Export CSV')}</button>`;
  if (view === 'report') extra = Report.header();
  if (view === 'calendar') extra = `<button data-act="month" data-n="-1" aria-label="${L('上个月', 'Previous month')}">‹</button><b>${MONTH.format(month)}</b><button data-act="month" data-n="1" aria-label="${L('下个月', 'Next month')}">›</button><button data-act="month" data-n="0">${L('今天', 'Today')}</button>`;
  return `<div class="bar">${h}${extra}${add}</div>${view === 'stats' ? Stats.header() : ''}<div class="bar">${filters}</div>`;
}

/* ---------- 今天 ---------- */
function todayView() {
  const open = S.tasks.filter(t => t.status !== 'done' && t.status !== 'review'), week = iso(addDays(new Date(), 7));
  const late = open.filter(isLate).sort(byDue), now = open.filter(isToday).sort(byDue), check = S.tasks.filter(t => t.status === 'review').sort(byUrgency);
  const next = open.filter(t => t.due_date > today() && t.due_date <= week).sort(byDue), done = S.tasks.filter(t => t.status === 'done' && (t.done_at || '').slice(0, 10) === today());
  const row = t => `<tr><td class="tick"><button data-act="finish" data-id="${t.id}" aria-label="${esc(L(`完成：${title(t)}`, `Finish: ${title(t)}`))}" title="${L('完成', 'Finish')}"></button></td><td class="t"><button class="link" data-act="open" data-id="${t.id}">${esc(title(t))}</button></td><td>${taskCat(t)}</td><td>${esc(name('types', t.type_id))}</td><td class="num">${dur(t.minutes)}</td><td>${dueText(t)}</td></tr>`;
  const sec = (h, ts, empty) => ts.length || empty ? `<div class="group"><h3>${h} <span class="count">${ts.length}${ts.length ? ` · ${dur(mins(ts))}` : ''}</span></h3>${ts.length ? `<div class="panel todo"><table>${ts.map(row).join('')}</table></div>` : `<p class="empty">${empty}</p>`}</div>` : '';
  const p = 'Notification' in window ? Notification.permission : 'denied';
  return `<div class="hero"><div>${countdown()}</div>${flight(done.length, done.length + late.length + now.length)}</div>${sec(L('逾期', 'Overdue'), late)}${sec(L('今天要做', 'Due today'), now, done.length ? L('今天的任务都做完了！', 'All done for today!') : L('今天没有到期的任务', 'Nothing due today'))}
    ${sec(L('接下来 7 天', 'Next 7 days'), next, L('接下来 7 天没有到期的任务', 'Nothing due in the next 7 days'))}${sec(L('等家长检查', 'Waiting for a parent to check'), check)}
    <p class="hint">${p === 'granted' ? L('桌面通知已开启，页面保持打开时会提醒。', 'Notifications are on while this page is open.') : L('提醒只在这个页面打开时显示。', 'Reminders show only while this page is open.')}</p>`;
}
function checkReminders() {
  let seen; try { seen = JSON.parse(localStorage.getItem('seen')) || {}; } catch { seen = {}; }
  const n = new Date(), td = today(), fresh = [];
  for (const t of S.tasks) {
    if (t.status === 'done' || !t.due_date || t.remind_min < 0) continue;
    const ev = [];
    if (isLate(t)) ev.push([`${t.id}|late|${td}`, L('逾期', 'Overdue')]);
    else {
      if (t.due_date === td) ev.push([`${t.id}|day|${td}`, L('今天截止', 'Due today')]);
      if (n >= remindAt(t)) ev.push([`${t.id}|at|${t.due_date} ${t.due_time}|${t.remind_min}`, L('快到期了', 'Due soon')]);
    }
    const news = ev.filter(e => !seen[e[0]]);
    news.forEach(e => { seen[e[0]] = td; });
    if (news.length) fresh.push([t, news[0][1]]);
  }
  const old = iso(addDays(n, -60));
  for (const k in seen) if (seen[k] < old) delete seen[k];
  localStorage.setItem('seen', JSON.stringify(seen));
  if (!fresh.length) return;
  const msgs = fresh.length > 3 ? [[null, L(`有 ${fresh.length} 件任务要留意：`, `${fresh.length} tasks need attention: `) + fresh.slice(0, 3).map(x => title(x[0])).join(L('、', ', ')) + '…']] : fresh.map(([t, w]) => [t.id, `${w}${L('：', ': ')}${title(t)}${t.due_time ? ` (${t.due_time})` : ''}`]);
  for (const [id, m] of msgs) {
    toast(m, id);
    if ('Notification' in window && Notification.permission === 'granted') { const x = new Notification(L('任务提醒', 'Task reminder'), { body: m }); x.onclick = () => { window.focus(); ACT.go({ v: 'today' }); }; }
  }
}

/* ---------- 看板 ---------- */
function card(t) {
  const ck = t.checklist, meta = [name('types', t.type_id), t.owner_id === defaultOwner() ? '' : who(t)].filter(Boolean).join(' · ');
  return `<button class="card" draggable="true" data-act="open" data-id="${t.id}">
    <span class="row">${taskCat(t)}${t.priority >= 3 ? `<span class="p${t.priority}">${label(PRIO, t.priority)}</span>` : ''}</span>
    <b>${esc(title(t))}</b>
    ${t.status !== 'done' && t.progress ? `<span class="row"><span class="meter"><i style="width:${t.progress}%"></i></span>${t.progress}%</span>` : ''}
    <span class="row"><span>${esc(meta)}</span>${t.status === 'done' ? `<span>${t.done_at ? dShort(t.done_at.slice(0, 10)) : ''}</span>` : dueText(t)}</span>
    <span class="row"><span>${dur(t.minutes)}</span>${ck.length ? `<span>${L('步骤', 'Steps')} ${ck.filter(x => x.done).length}/${ck.length}</span>` : ''}</span></button>`;
}
function board() {
  let ts = filtered();
  if (groupBy !== 'status' && !showDone) ts = ts.filter(t => t.status !== 'done');
  const owners = S.people.filter(p => p.active || ts.some(t => t.owner_id === p.id)).map(p => [p.id, own(p, 'name')]);
  const src = { status: STATUS, priority: PRIO, category_id: [...refs('categories'), ['', L('未分科目', 'No subject')]], type_id: [...refs('types'), ['', L('未分类型', 'No type')]], owner_id: [...owners, ['', L('没定谁来做', 'Anyone')]] }[groupBy];
  return `<div class="board">${src.map(([k, l]) => {
    let ls = ts.filter(t => String(t[groupBy] ?? '') === String(k)).sort(byUrgency), more = '';
    const n = ls.length;
    if (k === 'done') {
      ls.sort((a, b) => (b.done_at || '').localeCompare(a.done_at || ''));
      if (n > 20 && !moreDone) { ls = ls.slice(0, 20); more = `<button class="plain" data-act="more-done">${L(`显示其余 ${n - 20} 件`, `Show ${n - 20} more`)}</button>`; }
    }
    return `<div class="col" data-key="${k}"><h3>${esc(l)}<span class="count">${n}</span><button class="plain" data-act="new-in" data-key="${k}" aria-label="${esc(L(`在“${l}”中新建`, `New task in ${l}`))}">＋</button></h3><div class="cards">${ls.map(card).join('') || `<p class="empty">${L('没有任务', 'No tasks')}</p>`}${more}</div></div>`;
  }).join('')}</div>`;
}

/* ---------- 列表 ---------- */
const COLS = [['title', L('任务', 'Task'), title], ['category_id', L('科目', 'Subject'), t => name('categories', t.category_id)], ['type_id', L('类型', 'Type'), t => name('types', t.type_id)], ['status', L('进展', 'Status'), t => STATUS.findIndex(s => s[0] === t.status)],
  ['progress', L('进度', 'Progress'), t => t.progress], ['priority', L('优先级', 'Priority'), t => t.priority], ['owner_id', L('谁来做', 'Who'), who],
  ['due_date', L('截止', 'Due'), t => t.due_date || '9999'], ['minutes', L('需要时间', 'Time needed'), t => t.minutes]];
function listRows() {
  const f = COLS.find(c => c[0] === sort[0])[2];
  return filtered().filter(t => showDone || t.status !== 'done').sort((a, b) => { const x = f(a), y = f(b); return (typeof x === 'number' ? x - y : x.localeCompare(y, ZH ? 'zh-CN' : 'en-AU')) * sort[1] || a.id - b.id; });
}
function list() {
  const ts = listRows();
  return `<div class="panel"><table><tr>${COLS.map(([k, l]) => `<th ${sort[0] === k ? `aria-sort="${sort[1] > 0 ? 'ascending' : 'descending'}"` : ''}><button data-act="sort" data-k="${k}">${l}${sort[0] === k ? (sort[1] > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr>
  ${ts.map(t => `<tr><td class="t"><button class="link" data-act="open" data-id="${t.id}">${esc(title(t))}</button></td><td>${taskCat(t)}</td><td>${esc(name('types', t.type_id) || '—')}</td>
    <td><select data-status="${t.id}" aria-label="${L('进展', 'Status')}">${opts(STATUS, t.status)}</select></td><td class="num">${t.progress}%</td><td class="p${t.priority}">${label(PRIO, t.priority)}</td>
    <td>${esc(who(t))}</td><td>${dueText(t)}</td><td class="num">${dur(t.minutes)}</td></tr>`).join('')}</table>${ts.length ? '' : `<p class="empty" style="padding:16px">${L('没有符合条件的任务', 'No matching tasks')}</p>`}</div>`;
}
function csv(file, data) {
  const cell = v => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
  download(file + '.csv', '\ufeff' + data.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv');
}
function download(file, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = file; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- 日历 ---------- */
function gridDays() { const s = monday(new Date(month.getFullYear(), month.getMonth(), 1)), end = new Date(month.getFullYear(), month.getMonth() + 1, 0), out = []; for (let i = 0; i < 42 && (i % 7 || addDays(s, i) <= end); i++) out.push(addDays(s, i)); return out; }
async function loadPlans() { const g = gridDays(); plans = await api('GET', `upcoming?from=${iso(g[0])}&to=${iso(g[g.length - 1])}`); }
const planRows = ps => ps.map(p => ({ ...p, t: find('templates', p.template_id) })).filter(p => p.t && passes(p.t));
function calendar() {
  const ts = filtered(), ps = planRows(plans), time = t => t.due_time ? t.due_time + ' ' : '';
  return `<p class="hint" style="margin-bottom:8px">${L('按截止日期显示。虚线是以后会自动添加的重复任务，灰底是假期或其他月份。', 'Shown on the due date. Dashed items are repeating tasks still to be added. Grey days are holidays or another month.')}</p><div class="cal">${WEEK.map(w => `<div class="dow">${w}</div>`).join('')}${gridDays().map(d => {
    const k = iso(d), tm = termAt(k) || (d.getDay() === 1 && termAt(iso(addDays(d, 4)))), off = !termAt(k) && d.getDay() % 6;
    return `<div class="${d.getMonth() !== month.getMonth() || off ? 'out' : ''} ${k === today() ? 'today' : ''}"><span class="d"><span>${d.getDate()}${k === today() ? L(' 今天', ' Today') : ''}</span>${tm && d.getDay() === 1 ? `<span>${L(`${termNo(tm)} 学期 ${weekNo(tm, iso(addDays(d, 4)))} 周`, `T${termNo(tm)} W${weekNo(tm, iso(addDays(d, 4)))}`)}</span>` : ''}</span>
    ${ts.filter(t => t.due_date === k).sort(byUrgency).map(t => `<button class="chip ${t.status === 'done' ? 'done' : ''}" data-act="open" data-id="${t.id}" title="${esc(title(t))}"><i class="sw" style="background:var(--c${find('categories', t.category_id)?.slot || 0})"></i><span>${esc(time(t) + title(t))}</span></button>`).join('')}
    ${ps.filter(p => p.due_date === k).map(p => `<button class="chip plan" data-act="open-fixed" data-id="${p.t.id}" title="${esc(title(p.t))}"><span>${esc(time(p.t) + title(p.t))}</span></button>`).join('')}</div>`;
  }).join('')}</div>`;
}

/* ---------- 重复任务 ---------- */
function ruleText(r) {
  const m = fmt({ month: 'long' }).format(new Date(2024, r.month - 1, 1)), days = r.weekdays.map(x => WEEK[x - 1]).join(L('、', ', '));
  const d = r.day === -1 ? L('最后一天', 'last day') : L(`${r.day} 日`, `day ${r.day}`);
  const s = { daily: FREQ[0][1], workday: FREQ[1][1], weekly: L(`每${days}`, `Every ${days}`), fortnightly: L(`每两周 ${days}`, `Every second ${days}`), monthly: L(`每月${d}`, `Monthly, ${d}`), yearly: L(`每年${m}${d}`, r.day === -1 ? `Last day of ${m}` : `${r.day} ${m} each year`) }[r.freq];
  return s + (r.term_only ? L('，仅上学期间', ', term time only') : '') + ({ before: L('，遇周末提前', ', Friday if on a weekend'), after: L('，遇周末顺延', ', Monday if on a weekend') }[r.weekend] || '');
}
function fixed() {
  if (!S.templates.length) return `<p class="empty">${L('还没有重复任务。例如每天阅读、每周倒垃圾，建好后会自动出现在任务里。', 'No repeating tasks yet. Add things like daily reading or bin night and they’ll appear on their own.')}</p>`;
  return `<div class="panel"><table><tr>${[L('任务', 'Task'), L('科目', 'Subject'), L('重复', 'Repeats'), L('时间', 'Time'), L('谁来做', 'Who'), L('需要时间', 'Time needed'), L('提醒', 'Reminder'), ''].map(h => `<th>${h}</th>`).join('')}</tr>
  ${S.templates.map(t => `<tr class="${t.active ? '' : 'off'}"><td class="t"><button class="link" data-act="open-fixed" data-id="${t.id}">${esc(title(t))}</button></td><td>${taskCat(t)}</td><td>${ruleText(t.rule)}</td><td>${t.due_time || L('全天', 'Any time')}</td>
  <td>${esc(who(t))}</td><td>${dur(t.minutes)}</td><td>${label(REMIND, t.remind_min)}</td>
  <td><button data-act="toggle-fixed" data-id="${t.id}">${t.active ? L('暂停', 'Pause') : L('恢复', 'Resume')}</button></td></tr>`).join('')}</table></div>`;
}

/* ---------- 设置 ---------- */
const termRow = (t = {}) => `<div class="item"><input type="date" value="${t.from || ''}" aria-label="${L('开学', 'First day')}"> – <input type="date" value="${t.to || ''}" aria-label="${L('放假前最后一天', 'Last day')}"><button type="button" class="plain" data-act="rm-item" aria-label="${L('删除', 'Remove')}">×</button></div>`;
const PUSH = [['', L('不推送', 'Off')], ['serverchan', 'Server酱'], ['pushplus', 'PushPlus']];
function pushPanel() {
  const p = S.push, link = (u, n) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${n}</a>`;
  return `<div class="panel"><h3>${L('微信推送', 'WeChat messages')}</h3><p class="hint">${L('任务完成后约 1 到 2 分钟发到微信，连着完成的几项合成一条。任务名称、科目、谁做的和完成时间会经过所选的第三方服务。', 'Sends a WeChat message 1 to 2 minutes after a task is done. Tasks finished close together share one message. The task name, subject, person and time pass through the service you pick.')}</p>
    <p class="hint">${L('密钥在这里领取：', 'Get a key from ')}${link('https://sct.ftqq.com/', 'Server酱')}${L('（免费版每天 5 条）或 ', ' (free plan: 5 messages a day) or ')}${link('https://www.pushplus.plus/', 'PushPlus')}${L('（需付费实名）。', ' (needs paid ID verification).')}</p>
    <form id="push" style="margin-top:10px"><label class="field">${L('推送服务', 'Service')}<select name="service">${opts(PUSH, p.service)}</select></label>
    <label class="field" style="margin:10px 0">${L('密钥', 'Key')}<input name="key" type="password" autocomplete="off" maxlength="100" placeholder="${p.service ? L('已保存，不改就留空', 'Saved. Leave blank to keep it') : 'SendKey / token'}"></label>
    <p class="err" role="alert">${p.error ? L('上次推送失败：', 'Last message failed: ') + esc(p.error) : ''}</p>
    <div class="bar">${p.service ? `<button type="button" data-act="push-test">${L('发一条测试', 'Send a test')}</button>` : ''}<button class="primary">${L('保存推送', 'Save')}</button></div></form></div>`;
}
function settings() {
  const rename = L('改名', 'Rename'), del = L('删除', 'Delete');
  const box = (t, h, hint, item, add) => `<div class="panel"><h3>${h}</h3><p class="hint">${hint}</p><ul>${S[t].map(x => `<li>${item(x)}<button class="plain" data-act="rename" data-t="${t}" data-id="${x.id}">${rename}</button><button class="plain danger" data-act="del-ref" data-t="${t}" data-id="${x.id}">${del}</button></li>`).join('')}</ul>
    <form class="add" data-add="${t}"><input name="name" required maxlength="30" placeholder="${add}" aria-label="${add}"><button>${L('添加', 'Add')}</button></form></div>`;
  return `<div class="sets"><div class="panel"><h3>${L('学期日期', 'School terms')}</h3><p class="hint">${L('选州会填入 2027 年公立学校的日期。私立学校可能不同，请对照校历修改。北领地请自行填写。', 'Pick a state to fill in 2027 public school dates. Private schools can differ, so check your school calendar. For NT, enter the dates yourself.')}</p>
    <form id="terms" style="margin-top:10px"><label class="field">${L('州或领地', 'State or territory')}<select name="state">${opts([['', L('自己填写', 'My own dates')], ...Object.keys(S.presets).map(k => [k, k])], S.state)}</select></label>
    <div id="term-rows" style="margin:10px 0">${S.terms.map(termRow).join('')}</div><p class="err" role="alert"></p><div class="bar"><button type="button" data-act="add-term">${L('添加学期', 'Add a term')}</button><button class="primary">${L('保存学期', 'Save terms')}</button></div></form></div>
    ${pushPanel()}
    ${box('categories', L('科目', 'Subjects'), L('前 8 个科目各有一种颜色，更多的显示为灰色。', 'The first 8 subjects each get a colour. Extra ones are grey.'), catTag, L('新科目', 'New subject'))}
    ${box('types', L('任务类型', 'Task types'), L('用来区分作业、测验、家务等。', 'Tells homework, tests, chores and so on apart.'), d => `<span>${esc(own(d, 'name'))}</span>`, L('新类型', 'New type'))}
    ${box('people', L('家人', 'People'), L('新任务默认由列表中第一个人来做。', 'New tasks go to the first person in this list.'), p => `<span class="${p.active ? '' : 'off'}">${esc(own(p, 'name'))}</span><button class="plain" data-act="toggle-person" data-id="${p.id}">${p.active ? L('隐藏', 'Hide') : L('显示', 'Show')}</button>`, L('新成员', 'New person'))}</div>${S.password ? `<p style="margin-top:16px"><button data-act="logout">${L('在这台设备上退出', 'Sign out on this device')}</button></p>` : ''}`;
}

/* ---------- 弹窗 ---------- */
const defaultOwner = () => S.people.find(p => p.active)?.id ?? null;
const leave = () => confirm(L('修改还没保存，确定关闭吗？', 'You have unsaved changes. Close anyway?'));
function openDlg(html) { const d = $('#dlg'); d.innerHTML = html; dirty = false; if (!d.open) d.showModal(); d.scrollTop = 0; }
function closeDlg(force) { if (!force && (dirty || $('#note')?.value.trim()) && !leave()) return; $('#dlg').close(); }
const sel = (n, l, list, v, none) => `<label>${l}<select name="${n}">${none ? `<option value="">${none}</option>` : ''}${opts(list, v)}</select></label>`;
const inp = (n, l, type, v, more = '') => `<label>${l}<input name="${n}" type="${type}" value="${esc(v)}" ${more}></label>`;
const common = t => `<label class="field wide">${L('要做什么', 'What needs doing?')}<input name="title" required maxlength="200" value="${esc(title(t))}"></label>
  ${sel('category_id', L('科目', 'Subject'), refs('categories'), t.category_id, L('未分科目', 'No subject'))}${sel('type_id', L('类型', 'Type'), refs('types'), t.type_id, L('未分类型', 'No type'))}${sel('priority', L('优先级', 'Priority'), PRIO, t.priority)}`;
const people = t => `${sel('owner_id', L('谁来做', 'Who'), refs('people', t.owner_id), t.owner_id, L('没定', 'Anyone'))}<div class="field two"><span>${L('谁帮忙', 'Helpers')}</span><div class="picks">${S.people.filter(p => p.active || t.helpers.includes(p.id)).map(p => `<label><input type="checkbox" name="helpers" value="${p.id}" ${t.helpers.includes(p.id) ? 'checked' : ''}>${esc(own(p, 'name'))}</label>`).join('')}</div></div>
  <label class="field wide">${L('备注', 'Notes')}<textarea name="descr" rows="2">${esc(t.descr)}</textarea></label>`;
const minutes = t => inp('minutes', L('需要多少分钟', 'Minutes needed'), 'number', t.minutes, 'min="0" max="6000" required');
const step = (x = { text: '', zh: '', done: false }) => `<div class="item"><input type="checkbox" ${x.done ? 'checked' : ''} aria-label="${L('完成', 'Done')}"><input type="text" value="${esc((ZH && x.zh) || x.text)}" data-en="${esc(x.text)}" data-zh="${esc(x.zh)}" placeholder="${L('一个小步骤', 'One small step')}" aria-label="${L('步骤内容', 'Step')}"><button type="button" class="plain" data-act="rm-item" aria-label="${L('删除步骤', 'Remove step')}">×</button></div>`;
const foot = (id, del) => `<p class="err" role="alert"></p><div class="foot">${id ? `<button type="button" class="plain danger" data-act="${del}">${L('删除', 'Delete')}</button>` : ''}<button type="button" data-act="close">${L('取消', 'Cancel')}</button><button class="primary">${L('保存', 'Save')}</button></div></form>`;

function taskForm(t) {
  if (!t) return;
  t = { title: '', descr: '', status: 'todo', priority: 2, progress: 0, minutes: 30, owner_id: defaultOwner(), helpers: [], checklist: [], remind_min: 1440, start_date: today(), due_time: '', ...t };
  openDlg(`<form data-form="tasks" data-id="${t.id || ''}"><h2>${t.id ? L('任务', 'Task') : L('新建任务', 'New task')}</h2>
  <div class="f">${common(t)}
    ${inp('start_date', L('开始日期', 'Start'), 'date', t.start_date)}${inp('due_date', L('截止日期', 'Due date'), 'date', t.due_date)}${inp('due_time', L('时间（可不填）', 'Time (optional)'), 'time', t.due_time)}
    ${minutes(t)}${sel('remind_min', L('提醒', 'Reminder'), REMIND, t.remind_min)}${sel('status', L('进展', 'Status'), STATUS, t.status)}
    <label class="wide">${L('进度', 'Progress')} <output>${t.progress}%</output><input name="progress" type="range" min="0" max="100" step="5" value="${t.progress}"></label>
    ${t.status === 'done' ? inp('done_at', L('完成时间', 'Finished at'), 'datetime-local', (t.done_at || '').slice(0, 16)) : ''}
    <div class="field wide"><span>${L('分成小步骤', 'Break it into steps')}</span><div id="items">${t.checklist.map(step).join('')}</div><button type="button" data-act="add-item" style="width:auto;justify-self:start">${L('添加步骤', 'Add a step')}</button></div>
    ${people(t)}
  </div>
  ${t.id ? `<div><h3 style="font-size:15px">${L('进展记录', 'Progress notes')}</h3><div class="add" style="margin-bottom:8px"><input id="note" placeholder="${L('写下最新进展', 'How is it going?')}" aria-label="${L('写下最新进展', 'How is it going?')}"><button type="button" data-act="add-note">${L('记录', 'Add note')}</button></div><ul class="logs" id="logs"></ul></div>` : ''}${foot(t.id, 'del-task')}`);
  if (t.id) api('GET', `tasks/${t.id}/logs`).then(showLogs).catch(e => toast(e.message));
}
function showLogs(ls) {
  const text = l => l.kind === 'note' ? l.text : JSON.parse(l.text)[ZH ? 'zh' : 'en'], u = $('#logs');
  if (u) u.innerHTML = ls.map(l => `<li class="${l.kind === 'note' ? '' : 'event'}"><time>${dShort(l.at.slice(0, 10))} ${l.at.slice(11, 16)}</time>${esc(text(l))}</li>`).join('') || `<li class="event">${L('还没有记录', 'No notes yet')}</li>`;
}

function fixedForm(t) {
  t = { title: '', descr: '', priority: 2, minutes: 20, owner_id: defaultOwner(), helpers: [], remind_min: 60, due_time: '', ...t };
  const r = t.rule || { freq: 'weekly', weekdays: [1], day: 1, month: 1, weekend: 'none', lead_days: 0, start_date: today() }, months = [...Array(12)].map((_, i) => [i + 1, fmt({ month: 'long' }).format(new Date(2024, i, 1))]);
  openDlg(`<form data-form="templates" data-id="${t.id || ''}"><h2>${t.id ? L('重复任务', 'Repeating task') : L('新建重复任务', 'New repeating task')}</h2>
  <div class="f">${common(t)}
    ${sel('freq', L('多久一次', 'How often'), FREQ, r.freq)}
    <label data-for="yearly">${L('月份', 'Month')}<select name="month">${opts(months, r.month)}</select></label>
    <label data-for="monthly yearly">${L('日期', 'Day')}<select name="day">${opts([...Array(31)].map((_, i) => [i + 1, i + 1]).concat([[-1, L('最后一天', 'Last day')]]), r.day)}</select></label>
    <label data-for="monthly yearly">${L('遇到周末', 'If it’s a weekend')}<select name="weekend">${opts([['none', L('不变', 'Keep the date')], ['before', L('提前到周五', 'Move to Friday')], ['after', L('顺延到周一', 'Move to Monday')]], r.weekend)}</select></label>
    <div class="field two" data-for="weekly fortnightly"><span>${L('星期几', 'On these days')}</span><div class="picks">${WEEK.map((w, i) => `<label><input type="checkbox" name="weekdays" value="${i + 1}" ${r.weekdays.includes(i + 1) ? 'checked' : ''}>${w}</label>`).join('')}</div></div>
    <div class="wide picks"><label><input type="checkbox" name="term_only" ${r.term_only ? 'checked' : ''}>${L('仅上学期间，放假时跳过', 'Term time only, skip the holidays')}</label></div>
    ${inp('due_time', L('时间（可不填）', 'Time (optional)'), 'time', t.due_time)}${minutes(t)}${sel('remind_min', L('提醒', 'Reminder'), REMIND, t.remind_min)}
    ${inp('lead_days', L('提前几天出现', 'Show how many days early'), 'number', r.lead_days, 'min="0" max="90" required')}${inp('start_date', L('从哪天开始', 'Starting from'), 'date', r.start_date)}${inp('end_date', L('到哪天结束（可不填）', 'Until (optional)'), 'date', r.end_date)}
    ${people(t)}
  </div><p class="hint">${L('每两周的任务从开始日期那一周算起。修改只影响以后添加的任务。', 'Fortnightly tasks count from the week of the start date. Changes only affect tasks added later.')}</p>${foot(t.id, 'del-fixed')}`);
  syncFreq();
}
function syncFreq() { const f = $('#dlg [name=freq]')?.value; document.querySelectorAll('#dlg [data-for]').forEach(e => { e.hidden = !e.dataset.for.split(' ').includes(f); }); }

function readForm(form) {
  const d = Object.fromEntries(new FormData(form)), many = n => [...form.querySelectorAll(`[name=${n}]:checked`)].map(x => Number(x.value));
  d.helpers = many('helpers').filter(x => String(x) !== d.owner_id);
  if (form.dataset.form === 'tasks') {
    d.checklist = [...form.querySelectorAll('.item')].map(e => {
      const i = e.children[1], text = i.value.trim(), same = text === ((ZH && i.dataset.zh) || i.dataset.en);
      return { text: same ? i.dataset.en : text, zh: same ? i.dataset.zh : '', done: e.children[0].checked };
    }).filter(x => x.text);
    return d;
  }
  d.rule = { freq: d.freq, weekdays: many('weekdays'), day: d.day, month: d.month, weekend: ['monthly', 'yearly'].includes(d.freq) ? d.weekend : 'none', term_only: 'term_only' in d, lead_days: d.lead_days, start_date: d.start_date, end_date: d.end_date };
  return d;
}

/* ---------- 事件 ---------- */
const formId = () => $('#dlg form').dataset.id;
const ACT = {
  lang: e => { if ((e.v === 'zh') === ZH) return; if ($('#dlg').open && dirty && !leave()) return; localStorage.setItem('lang', e.v); location.reload(); },
  go: async e => { view = e.v; history.replaceState(null, '', '#' + view); await loadView(); render(); $('#view').scrollTop = 0; },
  open: e => taskForm(find('tasks', +e.id)),
  'new-task': () => taskForm({}),
  'new-in': e => taskForm({ [groupBy]: groupBy === 'status' ? e.key : Number(e.key) || null }),
  'more-done': () => { moreDone = true; renderView(); },
  'new-fixed': () => fixedForm({}),
  'open-fixed': e => fixedForm(find('templates', +e.id)),
  'toggle-fixed': e => act(() => api('PATCH', 'templates/' + e.id, { active: find('templates', +e.id).active ? 0 : 1 })),
  finish: async (e, el) => { if (el) launch(el); await act(() => api('PATCH', 'tasks/' + e.id, { status: 'done' })); },
  sort: e => { sort = [e.k, sort[0] === e.k ? -sort[1] : 1]; renderView(); },
  month: async e => { month = +e.n ? new Date(month.getFullYear(), month.getMonth() + +e.n, 1) : new Date(); await loadPlans(); render(); },
  logout: async () => { await api('POST', 'logout'); location.reload(); },
  notify: async () => { await Notification.requestPermission(); render(); },
  'push-test': async (_, el) => { el.disabled = true; try { await api('POST', 'push/test'); toast(L('已发出，请看微信', 'Sent. Check WeChat')); } finally { el.disabled = false; } },
  close: () => closeDlg(),
  'add-item': () => { $('#items').insertAdjacentHTML('beforeend', step()); $('#items').lastElementChild.children[1].focus(); dirty = true; },
  'add-term': () => $('#term-rows').insertAdjacentHTML('beforeend', termRow()),
  'rm-item': (_, el) => { el.parentElement.remove(); dirty = true; },
  'add-note': async () => { const i = $('#note'); if (!i.value.trim()) return i.focus(); showLogs(await api('POST', `tasks/${formId()}/logs`, { text: i.value })); i.value = ''; },
  'del-task': async () => { if (confirm(L('删除这个任务和它的记录？删除后不能恢复。', 'Delete this task and its notes? This can’t be undone.')) && await act(() => api('DELETE', 'tasks/' + formId()))) closeDlg(true); },
  'del-fixed': async () => { if (confirm(L('删除这个重复任务？已经添加的任务会保留。', 'Delete this repeating task? Tasks already added will stay.')) && await act(() => api('DELETE', 'templates/' + formId()))) closeDlg(true); },
  'clear-demo': () => { if (confirm(L('清空所有示例任务？你自己添加的会保留。', 'Clear all the sample tasks? Anything you added will stay.'))) act(() => api('POST', 'clear-demo')); },
  rename: e => { const n = prompt(L('新名称', 'New name'), name(e.t, +e.id)); if (n?.trim()) act(() => api('PATCH', `${e.t}/${e.id}`, { name: n })); },
  'del-ref': e => { const n = name(e.t, +e.id); if (confirm(L(`删除“${n}”？`, `Delete “${n}”?`))) act(() => api('DELETE', `${e.t}/${e.id}`)); },
  'toggle-person': e => act(() => api('PATCH', 'people/' + e.id, { active: find('people', +e.id).active ? 0 : 1 })),
  'report-move': async e => { Report.offset = +e.n ? Report.offset + +e.n : 0; await Report.load(); render(); },
  'report-copy': () => Report.copy(),
  'report-save': () => Report.save(),
  'stats-csv': () => Stats.csv(),
  'list-csv': () => csv(`${L('任务', 'tasks')}_${today()}`, [[...COLS.map(c => c[1]), L('备注', 'Notes'), L('完成时间', 'Finished at')],
    ...listRows().map(t => [title(t), name('categories', t.category_id), name('types', t.type_id), label(STATUS, t.status), t.progress + '%', label(PRIO, t.priority), who(t), t.due_date && `${t.due_date} ${t.due_time}`.trim(), dur(t.minutes), t.descr, t.done_at?.slice(0, 16).replace('T', ' ')])]),
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  try { await ACT[b.dataset.act](b.dataset, b); } catch (x) { toast(x.message); }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'terms') {
    const terms = [...f.querySelectorAll('.item')].map(r => ({ from: r.children[0].value, to: r.children[1].value }));
    try { await api('POST', 'terms', { state: f.elements.state.value, terms }); } catch (x) { f.querySelector('.err').textContent = x.message; return; }
    if (await act(async () => {})) toast(L('学期已保存', 'Terms saved'));
    return;
  }
  if (f.id === 'push') {
    try { await api('POST', 'push', Object.fromEntries(new FormData(f))); } catch (x) { f.querySelector('.err').textContent = x.message; return; }
    if (await act(async () => {})) toast(L('推送设置已保存', 'Message settings saved'));
    return;
  }
  if (f.dataset.add) { const t = f.dataset.add; if (await act(() => api('POST', t, Object.fromEntries(new FormData(f))))) $(`[data-add=${t}] input`).focus(); return; }
  const { form, id } = f.dataset, btn = f.querySelector('.foot .primary');
  btn.disabled = true;
  try { await api(id ? 'PATCH' : 'POST', form + (id ? '/' + id : ''), readForm(f)); } catch (x) { f.querySelector('.err').textContent = x.message; btn.disabled = false; return; }
  const note = $('#note')?.value.trim();
  await act(async () => { if (note) await api('POST', `tasks/${id}/logs`, { text: note }); });
  closeDlg(true);
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { F.q = t.value; renderView(); }
  if (t.closest('dialog') && t.id !== 'note') dirty = true;
  if (t.name === 'progress') t.parentElement.querySelector('output').textContent = t.value + '%';
});
document.addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  if (d.filter) { F[d.filter] = t.value; render(); }
  else if ('group' in d) { groupBy = t.value; render(); }
  else if ('done' in d) { showDone = t.checked; renderView(); }
  else if ('report' in d) { Report.type = t.value; Report.offset = 0; Report.load().then(render).catch(x => toast(x.message)); }
  else if (d.stat) { Stats.change(d.stat, t.value); render(); }
  else if (d.status) act(() => api('PATCH', 'tasks/' + d.status, { status: t.value }));
  else if (t.name === 'state') { if (t.value) $('#term-rows').innerHTML = S.presets[t.value].map(termRow).join(''); }
  else if (t.name === 'freq') syncFreq();
});
document.addEventListener('keydown', e => { if (e.target.id === 'note' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ACT['add-note']().catch(x => toast(x.message)); } });
// 浏览器会让连按的 Esc 跳过 cancel 直接关闭弹窗，所以在按键时就接管
document.addEventListener('keydown', e => { if (e.key !== 'Escape' || e.isComposing || !$('#dlg').open) return; e.preventDefault(); if (!e.repeat) closeDlg(); });
$('#dlg').addEventListener('cancel', e => { e.preventDefault(); closeDlg(); });

document.addEventListener('dragstart', e => { const c = e.target.closest?.('.card'); if (!c) return; dragId = +c.dataset.id; e.dataTransfer.setData('text/plain', c.dataset.id); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
document.addEventListener('dragend', () => { dragId = null; document.querySelectorAll('.dragging,.over').forEach(x => x.classList.remove('dragging', 'over')); });
document.addEventListener('dragover', e => { const c = e.target.closest?.('.col'); document.querySelectorAll('.over').forEach(x => x !== c && x.classList.remove('over')); if (c && dragId) { e.preventDefault(); c.classList.add('over'); } });
document.addEventListener('drop', e => {
  const c = e.target.closest?.('.col'); if (!c || !dragId) return;
  e.preventDefault();
  const id = dragId, key = c.dataset.key; dragId = null;
  if (String(find('tasks', id)[groupBy] ?? '') !== key) act(() => api('PATCH', 'tasks/' + id, { [groupBy]: key }));
});
document.addEventListener('pointermove', e => {
  const t = e.target.closest?.('[data-tip]'), tip = $('#tip'); tip.hidden = !t; if (!t) return;
  tip.textContent = t.dataset.tip;
  tip.style.left = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8) + 'px';
});

async function refresh() {
  try { await load(); } catch (e) { if (!S) $('#view').innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
  // 正在填写设置时不重画，避免冲掉没保存的内容
  const busy = dragId || view === 'settings' && $('#view').innerHTML || ['SELECT', 'INPUT'].includes(document.activeElement?.tagName) && !$('#dlg').open;
  if (!busy) render();
  checkReminders();
}
refresh();
setInterval(refresh, 30000);
