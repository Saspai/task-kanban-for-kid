'use strict';
// 每周、每月小结。以所选周期结束时的情况为准：之后才完成的任务，在该期仍算未完成。
const Report = {
  type: 'week', offset: 0, plans: [],

  // k = 0 本期，1 下期
  range(k = 0) {
    const t = new Date(), n = this.offset + k;
    if (this.type === 'month') return [new Date(t.getFullYear(), t.getMonth() + n, 1), new Date(t.getFullYear(), t.getMonth() + n + 1, 0)].map(iso);
    const mon = addDays(monday(t), n * 7);
    return [mon, addDays(mon, 6)].map(iso);
  },
  span(r = this.range()) { return `${dShort(r[0])} – ${dShort(r[1])}`; },

  async load() {
    const from = [this.range()[0], today()].sort()[1], to = this.range(1)[1];
    this.plans = from <= to ? await api('GET', `upcoming?from=${from}&to=${to}`) : [];
  },

  data() {
    const [from, to] = this.range(), [nFrom, nTo] = this.range(1), ts = filtered();
    const doneDay = t => t.status === 'done' ? (t.done_at || '').slice(0, 10) : '';
    const open = ts.filter(t => !doneDay(t) || doneDay(t) > to);
    const plans = (a, b) => planRows(this.plans).filter(p => p.due_date >= a && p.due_date <= b).map(p => ({ ...p.t, plan: true, due_date: p.due_date, template_id: p.t.id }));
    const now = open.filter(t => t.due_date && t.due_date <= to);
    // 下期：时间段与下期有重叠的未完成任务；没有开始日期的只看截止日
    const next = open.filter(t => !now.includes(t) && (t.start_date ? t.start_date <= nTo : t.due_date && t.due_date <= nTo));
    return { done: this.merge(ts.filter(t => doneDay(t) >= from && doneDay(t) <= to), doneDay),
      now: this.merge([...now, ...plans(from, to)], t => t.due_date), next: this.merge([...next, ...plans(nFrom, nTo)], t => t.due_date || ''),
      undated: open.filter(t => !t.due_date && !t.start_date).length };
  },

  // 同一项重复任务的多次合成一行
  merge(list, when) {
    const m = new Map();
    for (const t of list) {
      const k = t.template_id ? `f${t.template_id}|${t.owner_id}` : 't' + t.id;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(t);
    }
    const order = id => { const i = S.categories.findIndex(c => c.id === id); return i < 0 ? 999 : i; };
    return [...m.values()].map(g => { g.sort((a, b) => when(a).localeCompare(when(b))); return { t: g[0], all: g, dates: g.map(when).filter(Boolean), late: g.filter(t => !t.plan && isLate(t)).length }; })
      .sort((a, b) => order(a.t.category_id) - order(b.t.category_id) || (a.dates[0] || '9').localeCompare(b.dates[0] || '9'));
  },

  when(r) {
    const s = r.dates.map(dDay), n = s.length;
    return !n ? L('没有日期', 'No date') : n <= 2 ? s.join(L('、', ' and ')) : L(`${s[0]} 至 ${s[n - 1]}，共 ${n} 次`, `${s[0]} – ${s[n - 1]}, ${n} times`);
  },
  state(r, kind) {
    if (kind === 'done') return label(STATUS, 'done');
    if (r.late) return r.all.length > 1 ? L(`${r.late} 次逾期`, `${r.late} overdue`) : L('逾期', 'Overdue');
    if (r.all.every(t => t.plan)) return L('重复任务', 'Repeating');
    if (r.all.length > 1) return '';
    return label(STATUS, r.t.status) + (r.t.status !== 'done' && r.t.progress ? ` ${r.t.progress}%` : '');
  },
  count(rows) { return rows.reduce((s, r) => s + r.all.length, 0); },
  sections(D) {
    const w = this.type === 'week';
    return [['done', w ? L('这周完成的', 'Finished this week') : L('这个月完成的', 'Finished this month'), D.done],
      ['now', w ? L('这周还要做的', 'Still to do this week') : L('这个月还要做的', 'Still to do this month'), D.now],
      ['next', w ? L('下周要做的', 'Coming up next week') : L('下个月要做的', 'Coming up next month'), D.next]];
  },
  summary(D) {
    const late = D.now.reduce((s, r) => s + r.late, 0), n = this.count(D.done), time = dur(D.done.reduce((s, r) => s + mins(r.all), 0));
    return L(`完成 ${n} 件，共 ${time}；还有 ${this.count(D.now)} 件要做${late ? `，其中 ${late} 件逾期` : ''}；接下来 ${this.count(D.next)} 件。`,
      `${plural(n, 'task')} finished (${time}). ${this.count(D.now)} still to do${late ? `, ${late} of them overdue` : ''}. ${this.count(D.next)} coming up.`);
  },
  title() { return `${this.type === 'week' ? L('每周小结', 'Weekly review') : L('每月小结', 'Monthly review')} (${this.span()})`; },

  text() {
    const D = this.data();
    return [this.title(), '', this.summary(D), ...this.sections(D).flatMap(([kind, h, rows]) => ['', h, ...(rows.length ? rows.map(r =>
      `- [${name('categories', r.t.category_id) || L('未分科目', 'No subject')}] ${title(r.t)} (${[this.when(r), kind === 'done' ? '' : this.state(r, kind)].filter(Boolean).join(L('，', ', '))})`) : [L('无', 'None')])])].join('\n');
  },

  header() {
    return `<select data-report aria-label="${L('小结类型', 'Review type')}">${opts([['week', L('每周', 'Weekly')], ['month', L('每月', 'Monthly')]], this.type)}</select>
      <button data-act="report-move" data-n="-1" aria-label="${L('上一期', 'Previous')}">‹</button><b>${this.span()}</b><button data-act="report-move" data-n="1" aria-label="${L('下一期', 'Next')}">›</button><button data-act="report-move" data-n="0">${L('回到现在', 'Now')}</button>
      <button data-act="report-copy">${L('复制文字', 'Copy text')}</button><button data-act="report-save">${L('下载文本', 'Download')}</button>`;
  },

  view() {
    const D = this.data();
    return `<p style="margin-bottom:14px">${this.summary(D)}</p>${this.sections(D).map(([kind, h, rows]) => `<div class="group"><h3>${h} <span class="count">${this.count(rows)}</span></h3>${rows.length ? `<div class="panel"><table>
      <tr><th>${L('任务', 'Task')}</th><th>${L('科目', 'Subject')}</th><th>${L('类型', 'Type')}</th><th>${L('谁来做', 'Who')}</th><th>${kind === 'done' ? L('完成日期', 'Finished') : L('截止日期', 'Due')}</th><th>${L('情况', 'Status')}</th></tr>
      ${rows.map(r => `<tr><td class="t"><button class="link" data-act="${r.t.plan ? 'open-fixed' : 'open'}" data-id="${r.t.id}">${esc(title(r.t))}</button></td><td>${taskCat(r.t)}</td><td>${esc(name('types', r.t.type_id) || '—')}</td><td>${esc(who(r.t))}</td><td>${this.when(r)}</td><td>${kind !== 'done' && r.late ? `<span class="due late">${this.state(r, kind)}</span>` : this.state(r, kind)}</td></tr>`).join('')}</table></div>` : `<p class="empty">${L('无', 'None')}</p>`}</div>`).join('')}
      ${D.undated ? `<p class="hint">${L(`另有 ${D.undated} 件没做完的任务没有日期，未列入。`, `${plural(D.undated, 'open task')} without a date not listed.`)}</p>` : ''}`;
  },

  async copy() {
    try { await navigator.clipboard.writeText(this.text()); } catch { throw new Error(L('浏览器不允许复制，请改用“下载文本”', 'Your browser blocked copying. Use Download instead.')); }
    toast(L('已复制', 'Copied'));
  },
  save() { const [a, b] = this.range(); download(`${L('小结', 'review')}_${a}_${b}.txt`, '\ufeff' + this.text().replace(/\n/g, '\r\n'), 'text/plain'); },
};
