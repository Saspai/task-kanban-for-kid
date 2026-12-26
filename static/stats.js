'use strict';
// 时间和任务量统计，以科目为主。
const Stats = {
  preset: 'd90', from: '', to: '', basis: 'done', measure: 'minutes',
  PRESETS: [['week', L('本周', 'This week')], ['month', L('本月', 'This month')], ['last', L('上月', 'Last month')], ['term', L('本学期', 'This term')], ['d90', L('近 90 天', 'Last 90 days')], ['year', L('本年', 'This year')], ['custom', L('自定义', 'Custom')]],

  range() {
    const t = new Date(), y = t.getFullYear(), m = t.getMonth(), wk = monday(t), now = termAt(today());
    const r = { week: [wk, addDays(wk, 6)], month: [new Date(y, m, 1), new Date(y, m + 1, 0)], last: [new Date(y, m - 1, 1), new Date(y, m, 0)],
      term: now && [day(now.from), day(now.to)], d90: [addDays(t, -89), t], year: [new Date(y, 0, 1), new Date(y, 11, 31)] }[this.preset];
    if (r) [this.from, this.to] = r.map(iso);
    return [this.from, this.to];
  },
  when(t) { return this.basis === 'done' ? (t.status === 'done' ? (t.done_at || '').slice(0, 10) : '') : t.due_date || ''; },
  show(v) { return this.measure === 'minutes' ? dur(v) : String(v); },
  tip(v) { return this.measure === 'minutes' ? dur(v) : L(`${v} 件`, plural(v, 'task')); },

  periods(from, to) {
    const a = day(from), b = day(to), n = Math.round((b - a) / 864e5) + 1, out = [];
    for (let d = a; d <= b;) {
      let e = n <= 14 ? d : n <= 100 ? addDays(monday(d), 6) : new Date(d.getFullYear(), d.getMonth() + 1, 0);
      if (e > b) e = b;
      out.push({ from: iso(d), to: iso(e), label: n <= 100 ? `${d.getDate()}/${d.getMonth() + 1}` : fmt({ month: 'short', ...(n > 366 ? { year: '2-digit' } : {}) }).format(d),
        full: iso(d) === iso(e) ? dDay(iso(d)) : `${dShort(iso(d))} – ${dShort(iso(e))}` });
      d = addDays(e, 1);
    }
    return out;
  },

  data() {
    const [from, to] = this.range(), all = filtered();
    const set = all.filter(t => { const w = this.when(t); return w && w >= from && w <= to; });
    const val = ts => this.measure === 'minutes' ? mins(ts) : ts.length;
    const rows = [...S.categories, { id: null, name: L('未分科目', 'No subject'), slot: 0 }].map(c => {
      const mine = t => (t.category_id || null) === c.id, ts = set.filter(mine), done = ts.filter(t => t.status === 'done'), dated = done.filter(t => t.due_date), open = all.filter(t => mine(t) && t.status !== 'done');
      return { name: own(c, 'name'), slot: c.slot, ts, v: val(ts), n: ts.length, mins: mins(ts), done: done.length, open: open.length, late: open.filter(isLate).length,
        ontime: dated.length ? Math.round(dated.filter(onTime).length / dated.length * 100) + '%' : '—' };
    }).filter(r => r.n || r.open).sort((a, b) => b.v - a.v);
    return { from, to, all, set, val, rows, periods: this.periods(from, to) };
  },

  header() {
    this.range();
    const names = { preset: L('统计时间', 'Period'), basis: L('统计口径', 'Which tasks'), measure: L('统计单位', 'Measure') };
    const sel = (k, list) => `<select data-stat="${k}" aria-label="${names[k]}">${opts(list, this[k])}</select>`;
    const custom = this.preset === 'custom' ? `<input type="date" data-stat="from" value="${this.from}" aria-label="${L('开始日期', 'From')}"> – <input type="date" data-stat="to" value="${this.to}" aria-label="${L('结束日期', 'To')}">` : `<span class="hint">${dShort(this.from)} – ${dShort(this.to)}</span>`;
    return `<div class="bar">${sel('preset', this.PRESETS.filter(p => p[0] !== 'term' || termAt(today())))}${custom}
      ${sel('basis', [['done', L('已完成的任务', 'Finished tasks')], ['due', L('所有到期的任务', 'All tasks due')]])}
      ${sel('measure', [['minutes', L('按时长', 'By time')], ['count', L('按件数', 'By number')]])}</div>`;
  },
  change(k, v) {
    if ((k === 'from' || k === 'to') && !v) return;
    this[k] = v;
    if (this.from > this.to) { if (k === 'from') this.to = v; else this.from = v; }
  },

  bars(items) {
    const max = Math.max(...items.map(i => i.v), 1), list = items.filter(i => i.v);
    return list.map(i => `<div class="hb"><span title="${esc(i.name)}">${esc(i.name)}</span><div class="track" data-tip="${esc(`${i.name}\n${this.tip(i.v)}`)}">
      <div class="stack" style="width:${i.v / max * 72}%"><i style="flex:1;background:var(--c${i.slot})"></i></div><em>${this.show(i.v)}</em></div></div>`).join('') || `<p class="empty">${L('这段时间没有数据', 'Nothing in this period')}</p>`;
  },

  view() {
    const D = this.data(), { set, val, rows, periods } = D, done = set.filter(t => t.status === 'done'), dated = done.filter(t => t.due_date);
    const rate = dated.length ? Math.round(dated.filter(onTime).length / dated.length * 100) + '%' : '—';
    const inP = (ts, p) => ts.filter(t => this.when(t) >= p.from && this.when(t) <= p.to);
    const used = rows.filter(r => r.v), cells = used.map(r => periods.map(p => val(inP(r.ts, p)))), cmax = Math.max(1, ...cells.flat());
    const totals = periods.map(p => val(inP(set, p))), tmax = Math.max(...totals, 1), peak = totals.indexOf(Math.max(...totals)), every = Math.ceil(periods.length / 14);
    const group = (list, key) => list.map(x => ({ name: own(x, 'name'), slot: 2, v: val(set.filter(t => (t[key] || null) === x.id)) })).sort((a, b) => b.v - a.v);
    const what = this.measure === 'minutes' ? L('按任务预计时长计算', 'Based on the time each task needs') : L('任务件数', 'Number of tasks');
    return `<div class="kpis">
      <div><span>${this.basis === 'done' ? L('完成任务', 'Tasks finished') : L('到期任务', 'Tasks due')}</span><strong>${set.length}</strong></div>
      <div><span>${L('合计时长', 'Total time')}</span><strong>${dur(mins(set))}</strong></div>
      <div><span>${L('按时完成', 'Finished on time')}</span><strong>${rate}</strong></div>
      <div><span>${L('现在逾期', 'Overdue now')}</span><strong>${D.all.filter(isLate).length}</strong></div></div>
    <div class="charts">
      <div class="box full"><h3>${L('各科目', 'By subject')}</h3><p class="hint">${what}</p>${this.bars(used)}</div>
      <div class="box full"><h3>${L('各科目每段时间', 'Subjects over time')}</h3><p class="hint">${what}${L('。底色越浓越多', '. Stronger colour means more')}</p><div class="scroll"><table class="heat">
        <tr><th>${L('科目', 'Subject')}</th>${periods.map(p => `<th title="${p.full}">${p.label}</th>`).join('')}<th>${L('合计', 'Total')}</th></tr>
        ${used.map((r, i) => `<tr><td>${esc(r.name)}</td>${cells[i].map((v, j) => `<td ${v ? `style="background:rgba(var(--heat),${(.08 + .42 * v / cmax).toFixed(2)})"` : 'class="off"'} data-tip="${esc(`${r.name}\n${periods[j].full}\n${this.tip(v)}`)}">${v ? this.show(v) : '·'}</td>`).join('')}<td><b>${this.show(r.v)}</b></td></tr>`).join('')}
        <tr><td>${L('合计', 'Total')}</td>${totals.map(v => `<td>${v ? this.show(v) : '·'}</td>`).join('')}<td><b>${this.show(val(set))}</b></td></tr></table></div></div>
      <div class="box full"><h3>${L('变化趋势', 'Trend')}</h3><p class="hint">${what}</p><div class="vb">${periods.map((p, i) => `<div data-tip="${p.full}\n${this.tip(totals[i])}"><div class="plot">${i === peak && totals[i] ? `<em>${this.show(totals[i])}</em>` : ''}<i style="height:${totals[i] / tmax * 85}%"></i></div><small>${i % every ? '&nbsp;' : p.label}</small></div>`).join('')}</div></div>
      <div class="box"><h3>${L('各类型', 'By type')}</h3><p class="hint">${what}</p>${this.bars(group([...S.types, { id: null, name: L('未分类型', 'No type') }], 'type_id'))}</div>
      <div class="box"><h3>${L('各人', 'By person')}</h3><p class="hint">${what}</p>${this.bars(group([...S.people, { id: null, name: L('没定谁来做', 'Anyone') }], 'owner_id'))}</div>
      <div class="box full"><div class="bar"><h3 style="margin-right:auto">${L('科目明细', 'Subject details')}</h3><button data-act="stats-csv">${L('导出 CSV', 'Export CSV')}</button></div>
        <p class="hint">${L('“没做完”和“逾期”是现在的情况，不受统计时间影响', '“Still open” and “Overdue” show the situation right now, whatever period you pick')}</p><div class="scroll"><table>
        <tr>${this.COLS.map(([h], i) => `<th class="${i ? 'num' : ''}">${h}</th>`).join('')}</tr>
        ${rows.map(p => `<tr>${this.COLS.map(([, f], i) => `<td class="${i ? 'num' : ''}">${esc(f(p))}</td>`).join('')}</tr>`).join('')}</table></div></div>
    </div>`;
  },
  COLS: [[L('科目', 'Subject'), p => p.name], [L('任务', 'Tasks'), p => p.n], [L('时长', 'Time'), p => dur(p.mins)], [L('已完成', 'Finished'), p => p.done],
    [L('按时', 'On time'), p => p.ontime], [L('没做完', 'Still open'), p => p.open], [L('逾期', 'Overdue'), p => p.late]],
  csv() { const D = this.data(); csv(`${L('统计', 'stats')}_${D.from}_${D.to}`, [this.COLS.map(c => c[0]), ...D.rows.map(p => this.COLS.map(c => c[1](p)))]); },
};
