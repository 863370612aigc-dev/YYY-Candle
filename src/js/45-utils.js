/* ============================================================
   格式化与 DOM 工具
   ============================================================ */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** HTML 转义 —— 所有插值文本必须过这一层 */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * 外链白名单：只放行 http/https 的绝对地址，其余一律 null（调用方降级成纯文本）。
 *
 * esc() 挡不住这一类。它只换掉 & < > " ' 五个字符，而 `javascript:...` 里一个
 * 都不含，原样穿过转义落进 href —— 点一下就在本页 origin 里执行。实测过：
 * 把 `javascript:` 开头的地址喂给 briefItem，渲染出来的 href 一字未改。
 *
 * 这不是假想的威胁。晨报的 url 来自另一个项目对外部新闻的 AI 摘要，是实打实的
 * 跨信任边界数据；而本页 localStorage 里存着用户的股数与成本价。一条新闻链接
 * 不该有机会读它。
 *
 * 判定交给浏览器自己的 URL 解析器，不用正则 —— 前导空白、schema 里内嵌
 * \t \n、大小写混写这类变体由它统一归一化，正则挨个去堵是堵不完的。
 */
function safeUrl(u) {
  try {
    const { protocol, href } = new URL(String(u ?? '').trim());
    return protocol === 'http:' || protocol === 'https:' ? href : null;
  } catch {
    // 相对路径与畸形地址都落这里。晨报给的本来就该是绝对外链，
    // 与其猜一个 base 去拼，不如不认——降级成纯文本至少不会指错地方。
    return null;
  }
}

/** 按比例缩放一个正数估值指标；非正或缺失一律返回 null（负 PE 没有意义） */
function scaled(v, k) {
  return Number.isFinite(v) && v > 0 && Number.isFinite(k) ? v * k : null;
}

const dash = '—';

/** 定点数字；无效值返回破折号 */
function fmt(v, digits = 2) {
  return Number.isFinite(v) ? v.toFixed(digits) : dash;
}

/** 带正负号 */
function fmtSigned(v, digits = 2) {
  if (!Number.isFinite(v)) return dash;
  return (v > 0 ? '+' : '') + v.toFixed(digits);
}

function fmtPct(v, digits = 2) {
  return Number.isFinite(v) ? v.toFixed(digits) + '%' : dash;
}

function fmtPctSigned(v, digits = 2) {
  return Number.isFinite(v) ? fmtSigned(v, digits) + '%' : dash;
}

/** 大额数字：亿 / 万；v 的单位是「亿」 */
function fmtBig(v, lang = State.lang) {
  if (!Number.isFinite(v)) return dash;
  if (lang === 'en') {
    // 之前是 v.toFixed(0) + '00M' 硬拼字符串模拟 ×100——
    // 既在拼接前就把小数丢了（13.98 亿会先四舍五入成 14 再拼成 1400M，
    // 真实值其实是 1398M），量级大的又读不动（88800M 应该是 88.80B）。
    // 换成按真实量级选 T/B/M 单位，直接用数值运算，不经过字符串。
    const abs = Math.abs(v);
    if (abs >= 10000) return (v / 10000).toFixed(2) + 'T';
    if (abs >= 10) return (v / 10).toFixed(2) + 'B';
    return (v * 100).toFixed(0) + 'M';
  }
  if (Math.abs(v) >= 10000) return (v / 10000).toFixed(2) + '万亿';
  return v.toFixed(v >= 100 ? 0 : 2) + '亿';
}

/** 成交额（输入单位：万元） */
function fmtAmount(wan) {
  if (!Number.isFinite(wan)) return dash;
  if (State.lang === 'en') {
    // 和 fmtBig() 同一个坑：之前是 (wan/10000).toFixed(2) + '00M' 硬拼字符串，
    // 分母已经除了一次 10000（换算成「亿」）又在字符串末尾拼 '00M' 假装再乘 100，
    // 单位对不上，量级大的会直接错 100 倍（1亿写成 "1.00" 却当 1M 显示）。
    // 老实按真实量级换算成 T/B/M。
    if (wan >= 1e8) return (wan / 1e8).toFixed(2) + 'T';
    if (wan >= 1e5) return (wan / 1e5).toFixed(2) + 'B';
    return (wan / 100).toFixed(0) + 'M';
  }
  if (wan >= 10000) return (wan / 10000).toFixed(2) + '亿';
  return wan.toFixed(0) + '万';
}

/**
 * 金额（输入单位：元）。持仓市值、浮动盈亏、股息收入都走这里。
 * 与 fmtBig（单位亿）、fmtAmount（单位万）区分开 —— 三者输入单位不同，
 * 混用就是量级错，这一族函数历史上已经错过两次了。
 */
function fmtMoney(yuan, { signed = false } = {}) {
  if (!Number.isFinite(yuan)) return dash;
  // 负号要独立于 signed 生效：不带正号不等于不带负号
  const sign = yuan < 0 ? '-' : (signed && yuan > 0 ? '+' : '');
  const a = Math.abs(yuan);
  if (State.lang === 'en') {
    if (a >= 1e9) return sign + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return sign + (a / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return sign + (a / 1e3).toFixed(1) + 'K';
    return sign + a.toFixed(0);
  }
  if (a >= 1e8) return sign + (a / 1e8).toFixed(2) + '亿';
  if (a >= 1e4) return sign + (a / 1e4).toFixed(2) + '万';
  return sign + a.toFixed(0);
}

/** 涨跌方向 → CSS 类 */
function dirClass(v) {
  if (!Number.isFinite(v) || v === 0) return 'flat';
  return v > 0 ? 'up' : 'down';
}

/** 涨跌箭头。颜色之外的第二信息通道，色盲可读。 */
function dirArrow(v) {
  if (!Number.isFinite(v) || v === 0) return '—';
  return v > 0 ? '▲' : '▼';
}

/**
 * 渲染一个涨跌值：箭头 + 正负号 + 数值。
 * 全站涨跌一律走这里，保证颜色永远不是唯一的信息通道。
 */
function deltaHtml(v, { digits = 2, suffix = '%', arrow = true } = {}) {
  const cls = dirClass(v);
  const txt = Number.isFinite(v) ? fmtSigned(v, digits) + suffix : dash;
  const arw = arrow && Number.isFinite(v) && v !== 0
    ? `<span class="arrow" aria-hidden="true">${dirArrow(v)}</span>` : '';
  return `<span class="delta ${cls}">${arw}<span>${txt}</span></span>`;
}

/** 时间戳 → HH:MM:SS（北京时间） */
function fmtTime(ms) {
  if (!ms) return dash;
  const d = new Date(ms + 8 * 3600000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function fmtDate(iso) { return iso ? iso.replace(/-/g, '/') : dash; }

/** 距今天数（正数=未来） */
function daysFromToday(iso) {
  if (!iso) return null;
  const today = new Date();
  const t0 = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((Date.parse(iso + 'T00:00:00Z') - t0) / DAY);
}

/* ------------------------------ DOM ------------------------------ */

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function el(tag, attrs = {}, html = '') {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  if (html) n.innerHTML = html;
  return n;
}

let toastTimer = null;
function toast(msg, isErr = false) {
  const host = $('#toastHost');
  if (!host) return;
  host.innerHTML = `<div class="toast${isErr ? ' toast-err' : ''}">${esc(msg)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { host.innerHTML = ''; }, 2600);
}

/** 章节标题 */
function secHead(title, hint = '') {
  return `<div class="sec-head">
    <h2>${esc(title)}</h2>
    ${hint ? `<span class="hint">${esc(hint)}</span>` : ''}
    <span class="rule"></span>
  </div>`;
}

/** 统计磁贴 */
function statTile({ k, v, sub = '', cls = '', tip = '' }) {
  return `<div class="stat"${tip ? ` title="${esc(tip)}"` : ''}>
    <div class="k">${esc(k)}</div>
    <div class="v ${cls}">${v}</div>
    ${sub ? `<div class="sub">${sub}</div>` : ''}
  </div>`;
}
