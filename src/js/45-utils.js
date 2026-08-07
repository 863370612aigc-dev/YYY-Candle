/* ============================================================
   格式化与 DOM 工具
   ============================================================ */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** HTML 转义 —— 所有插值文本必须过这一层 */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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

/** 大额数字：亿 / 万 */
function fmtBig(v, lang = State.lang) {
  if (!Number.isFinite(v)) return dash;
  if (lang === 'en') {
    if (Math.abs(v) >= 10000) return (v / 10000).toFixed(2) + 'T';
    if (Math.abs(v) >= 1) return v.toFixed(0) + '00M';
    return v.toFixed(2) + '00M';
  }
  if (Math.abs(v) >= 10000) return (v / 10000).toFixed(2) + '万亿';
  return v.toFixed(v >= 100 ? 0 : 2) + '亿';
}

/** 成交额（输入单位：万元） */
function fmtAmount(wan) {
  if (!Number.isFinite(wan)) return dash;
  if (wan >= 10000) return (wan / 10000).toFixed(2) + (State.lang === 'en' ? '00M' : '亿');
  return wan.toFixed(0) + (State.lang === 'en' ? '0k' : '万');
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
