'use strict';
const form = document.querySelector('form'), input = document.querySelector('#password'), err = document.querySelector('.err');
document.title = document.querySelector('#brand').textContent = L('七年级任务本', 'Y7 Planner');
form.insertAdjacentHTML('afterbegin', rocketSvg());
input.placeholder = L('家庭密码', 'Family password');
input.setAttribute('aria-label', input.placeholder);
document.querySelector('#go').textContent = L('进入', 'Launch');
document.querySelectorAll('.lang button').forEach(b => {
  b.setAttribute('aria-pressed', (b.dataset.v === 'zh') === ZH);
  b.onclick = () => { localStorage.setItem('lang', b.dataset.v); location.reload(); };
});
form.onsubmit = async e => {
  e.preventDefault();
  err.textContent = '';
  try {
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: input.value }) });
    if (r.ok) return location.reload();
    err.textContent = (await r.json()).error[ZH ? 'zh' : 'en'];
  } catch { err.textContent = L('无法连接，请确认 NAS 开着', 'Can’t connect. Check that the NAS is on.'); }
  input.select();
};
