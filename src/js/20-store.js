/* ============================================================
   状态、持久化、分享链接
   ------------------------------------------------------------
   手动覆盖保护：自动刷新只写 State.data.*（auto 值），
   用户手输的值单独存在 State.overrides，渲染时优先。
   两者永不互相污染，因此定时刷新绝不会冲掉手工测算。
   ============================================================ */

const State = {
  lang: 'zh',
  theme: 'dark',
  view: 'dashboard',

  /** 派息口径: 'fy' | 'ttm' | 'manual' */
  basis: 'fy',
  bondYield: CFG.bondYield,
  taxTier: 'over1y',

  watchlist: [],
  /** { [code]: { price?: number, dps?: number } } —— 仅存用户手输值 */
  overrides: {},
  /** 每只股票自定义档位；缺省用 DEFAULT_TIERS */
  tiers: {},
  ladder: DEFAULT_LADDER.map((x) => ({ ...x })),

  /** 接口数据（auto） */
  data: {
    quotes: {},      // code -> quote object
    indices: {},     // code -> quote object
    klines: {},      // code -> { day: [...], week: [...] }
    dividends: {},   // code -> [record]
    financials: {},  // code -> [record]
  },

  /** 当前聚焦的标的（技术/估值/质量/评分卡为单只标的视图） */
  focus: null,

  /** 运行时 */
  lastQuoteAt: 0,
  quoteFailed: false,
  loading: false,
};

/* ------------------------------ 持久化 ------------------------------ */

function persist() {
  try {
    localStorage.setItem(APP.storeKey, JSON.stringify({
      v: APP.version,
      lang: State.lang,
      theme: State.theme,
      view: State.view,
      basis: State.basis,
      bondYield: State.bondYield,
      taxTier: State.taxTier,
      watchlist: State.watchlist,
      overrides: State.overrides,
      tiers: State.tiers,
      ladder: State.ladder,
    }));
  } catch { /* 隐私模式下 localStorage 不可用，忽略即可 */ }
}

function restore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(APP.storeKey) || 'null'); } catch { /* 忽略损坏的数据 */ }

  const shared = readShareHash();

  // 存档优先；没存过才跟随浏览器语言。
  // 注意别写成 `saved?.lang ?? cond ? 'zh' : 'en'` —— ?? 比 ?: 结合得紧，
  // 那样 saved.lang='en' 会先被当成真值，再一头栽进 'zh' 分支。
  const preferZh = (navigator.language || '').toLowerCase().startsWith('zh');
  State.lang  = saved?.lang ?? (preferZh ? 'zh' : 'en');
  State.theme = saved?.theme ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  State.view  = saved?.view  ?? 'dashboard';
  State.basis = saved?.basis ?? 'fy';
  State.bondYield = saved?.bondYield ?? CFG.bondYield;
  State.taxTier = saved?.taxTier ?? 'over1y';
  State.ladder = saved?.ladder?.length ? saved.ladder : DEFAULT_LADDER.map((x) => ({ ...x }));
  State.tiers = saved?.tiers ?? {};
  State.overrides = saved?.overrides ?? {};

  // 分享链接里的持仓优先于本地存档
  if (shared?.watchlist?.length) {
    State.watchlist = shared.watchlist;
    State.overrides = shared.overrides ?? {};
    if (shared.tiers) State.tiers = shared.tiers;
  } else if (saved?.watchlist?.length) {
    State.watchlist = saved.watchlist;
  } else {
    State.watchlist = DEFAULT_WATCHLIST.map((x) => ({ ...x }));
  }
}

/* ------------------------------ 分享链接 ------------------------------ */

function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function buildShareUrl() {
  const payload = {
    w: State.watchlist.map((s) => [s.code, s.zh, s.en, s.dps]),
    o: State.overrides,
    t: State.tiers,
  };
  const hash = 's=' + b64urlEncode(JSON.stringify(payload));
  return location.origin + location.pathname + '#' + hash;
}

function readShareHash() {
  const m = location.hash.match(/[#&]s=([A-Za-z0-9\-_]+)/);
  if (!m) return null;
  try {
    const p = JSON.parse(b64urlDecode(m[1]));
    if (!Array.isArray(p.w)) return null;
    return {
      watchlist: p.w.map(([code, zh, en, dps]) => ({ code, zh, en, dps })),
      overrides: p.o || {},
      tiers: p.t || {},
    };
  } catch { return null; }
}

/* ------------------------------ 读写辅助 ------------------------------ */

/** 手工覆盖值；传 undefined/null 表示清除 */
function setOverride(code, field, value) {
  const o = State.overrides[code] || (State.overrides[code] = {});
  if (value == null || !Number.isFinite(value)) delete o[field];
  else o[field] = value;
  if (!Object.keys(o).length) delete State.overrides[code];
  persist();
}

function getOverride(code, field) {
  const v = State.overrides[code]?.[field];
  return Number.isFinite(v) ? v : null;
}

function hasOverride(code, field) { return getOverride(code, field) !== null; }

/** 实时价：手工值优先，否则取行情 */
function priceOf(code) {
  const manual = getOverride(code, 'price');
  if (manual !== null) return manual;
  const q = State.data.quotes[code];
  return q && Number.isFinite(q.price) ? q.price : null;
}

function tiersOf(code) {
  const custom = State.tiers[code];
  return Array.isArray(custom) && custom.length ? custom : DEFAULT_TIERS;
}

function findStock(code) { return State.watchlist.find((s) => s.code === code) || null; }

/** 当前聚焦标的，缺省取第一只 */
function focusStock() {
  return findStock(State.focus) || State.watchlist[0] || null;
}
