'use strict';
// 界面语言。L(中文, 英文) 就地给出两种文字；切换语言时整页重新载入。网址加 ?lang=en 或 ?lang=zh 可直接指定。
const asked = new URLSearchParams(location.search).get('lang');
if (asked === 'en' || asked === 'zh') localStorage.setItem('lang', asked);
if (asked) history.replaceState(null, '', location.pathname + location.hash); // 去掉参数，否则之后切换语言会被它盖回去
const ZH = (localStorage.getItem('lang') || (navigator.language.startsWith('zh') ? 'zh' : 'en')) === 'zh';
document.documentElement.lang = ZH ? 'zh-CN' : 'en-AU';
const L = (zh, en) => ZH ? zh : en;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// 预置内容带中文译文（*_zh），用户自己写的只有一份
const own = (x, k) => (ZH && x[k + '_zh']) || x[k];
const title = t => own(t, 'title');

const fmt = o => new Intl.DateTimeFormat(ZH ? 'zh-CN' : 'en-AU', o);
const DAY = fmt({ weekday: 'short', day: 'numeric', month: 'short' }), LONG = fmt({ weekday: 'long', day: 'numeric', month: 'long' }),
  SHORT = fmt({ day: 'numeric', month: 'short' }), MONTH = fmt({ year: 'numeric', month: 'long' });
const dDay = s => DAY.format(day(s)), dShort = s => SHORT.format(day(s));
// 把分钟写成时长
function dur(m) {
  const h = Math.floor(m / 60), r = m % 60;
  return ZH ? (h ? `${h} 小时${r ? ` ${r} 分` : ''}` : `${r} 分钟`) : (h ? `${h}h${r ? ` ${r}m` : ''}` : `${r}m`);
}

// 卡通小火箭，头朝上，中心在原点
const ROCKET = `<g class="flame"><path d="M-5 17Q-7 26 0 35Q7 26 5 17Z" fill="#ff9d2e"/><path d="M-2.5 17Q-3 23 0 28Q3 23 2.5 17Z" fill="#ffe27a"/></g>
  <path d="M-9 3Q-18 10-16 21L-7 16ZM9 3Q18 10 16 21L7 16Z" fill="#ff6b4a"/><path d="M0-27C12-17 13 3 8 17H-8C-13 3-12-17 0-27Z" fill="#f4f6f8"/><path d="M0-27C5-23 8-18 9.6-13H-9.6C-8-18-5-23 0-27Z" fill="#ff6b4a"/>
  <circle cy="-2" r="6.6" fill="#5fb0ff" stroke="#1a1f26" stroke-width="1.6"/><circle cx="-2.4" cy="-3" r="1.1" fill="#0c0f13"/><circle cx="2.4" cy="-3" r="1.1" fill="#0c0f13"/><path d="M-2.4 0Q0 2.6 2.4 0" fill="none" stroke="#0c0f13" stroke-width="1.2" stroke-linecap="round"/>`;
const rocketSvg = cls => `<svg ${cls ? `class="${cls}"` : ''} viewBox="-20 -30 40 68" aria-hidden="true">${ROCKET}</svg>`;
