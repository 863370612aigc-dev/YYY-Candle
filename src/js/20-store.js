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

  /* —— 股息页的排列方式。十几只票开始，「翻到底找一遍」就不是可行的读法了 —— */
  /** 'custom'（自选顺序）| 'yield' | 'pct' | 'gap' | 'dpr' */
  divSort: 'custom',
  /** 1 = 升序，-1 = 降序。每种排序有自己合理的默认方向，见 DIV_SORTS */
  divSortDir: -1,
  /** 'all' | 'met'（至少踩到一档）| 'held'（有持仓） */
  divFilter: 'all',
  /** 紧凑视图：一只票一行，一屏看得下几十只 */
  divDense: false,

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
  /** 股息卡里哪些标的展开了分红历史。纯界面状态，不持久化 */
  divHistory: {},

  /**
   * 即时测算：不进自选股，输入代码就算股息率。
   * { code, name, phase: 'quote'|'dividend'|'ready'|'error', error }
   */
  lookup: null,
  /** 最近查过的标的 [{ code, name }]，持久化，方便回看 */
  recent: [],

  /** 运行时 */
  lastQuoteAt: 0,
  quoteFailed: false,
  loading: false,
  /** 本次启动因打开分享链接而被移出股票池、连带丢掉持仓的标的名 */
  droppedPositions: [],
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
      divSort: State.divSort,
      divSortDir: State.divSortDir,
      divFilter: State.divFilter,
      divDense: State.divDense,
      watchlist: State.watchlist,
      overrides: State.overrides,
      tiers: State.tiers,
      ladder: State.ladder,
      recent: State.recent,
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
  /**
   * 主题不跟随系统，首次一律落在深色。
   *
   * 这是产品决定，不是技术决定：黑绿是这个工作台的招牌面孔，而系统浅色
   * 在国内桌面是多数。跟随系统等于大部分人第一眼看到的是备选皮肤，
   * 那套配色为「能用」而调，不是为「好看」而调。
   *
   * 用户手动切过之后 saved.theme 永远优先 —— 这里只管没存过的第一次。
   */
  State.theme = saved?.theme ?? 'dark';
  State.view  = saved?.view  ?? 'dashboard';
  State.basis = saved?.basis ?? 'fy';
  State.bondYield = saved?.bondYield ?? CFG.bondYield;
  State.taxTier = saved?.taxTier ?? 'over1y';
  State.divSort = saved?.divSort ?? 'custom';
  State.divSortDir = saved?.divSortDir === 1 ? 1 : -1;
  State.divFilter = saved?.divFilter ?? 'all';
  State.divDense = saved?.divDense === true;
  State.ladder = saved?.ladder?.length ? saved.ladder : DEFAULT_LADDER.map((x) => ({ ...x }));
  State.tiers = saved?.tiers ?? {};
  State.overrides = saved?.overrides ?? {};
  // 旧存档没有 recent 字段；条目形状也可能被手改过，进 State 前先筛一遍
  State.recent = (Array.isArray(saved?.recent) ? saved.recent : [])
    .filter((r) => r && typeof r.code === 'string')
    .slice(0, CFG.recentMax)
    .map((r) => ({ code: r.code, name: String(r.name || r.code) }));

  // 分享链接里的股票池优先于本地存档
  if (shared?.watchlist?.length) {
    // 但持仓（股数/成本）不在分享链接里，本地存档有同一只票就接着用。
    // 打开别人发来的链接不该把自己的持仓记录抹掉 —— restore 之后任何一次
    // persist 都会把 State 写回 localStorage，抹掉就是永久性的。
    const mine = new Map((saved?.watchlist || []).map((s) => [s.code, s]));
    State.watchlist = shared.watchlist.map((s) => {
      const own = mine.get(s.code);
      return own ? { ...s, shares: own.shares ?? null, cost: own.cost ?? null } : s;
    });
    State.overrides = shared.overrides ?? {};
    if (shared.tiers) State.tiers = shared.tiers;

    // 链接里没有的股票会整只消失，它们身上的持仓也就一起没了。
    // 这是「分享链接优先」的既定行为，但代价从「重新添加一只票」变成了
    // 「丢一笔财务记录」，所以至少要当场说一声。
    // 存原始条目而不是拼好的名字：这一层不该关心用什么语言显示，
    // 交给展示层过 stockName()。丢掉的标的已经不在 watchlist 里，
    // 事后查不到，所以必须在这里把条目本身留住。
    const keep = new Set(State.watchlist.map((s) => s.code));
    State.droppedPositions = [...mine.values()]
      .filter((s) => !keep.has(s.code) && Number.isFinite(s.shares) && s.shares > 0);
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

/**
 * 分享链接**不含持仓**（股数与成本价）。
 *
 * 分享出去的是「我在看哪些票、按什么派息口径算」，不是「我有多少钱」。
 * 股数和成本是账户信息，一旦进了 URL 就会躺在对方的浏览器历史、
 * 聊天记录和服务端日志里。要备份持仓请用管理页的导出 JSON —— 那是
 * 给自己存的，不是发给别人的。
 *
 * 收端 readShareHash 只按前 4 个元素解构，所以这里的数组长度不能乱动。
 */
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

/* ------------------------------ 市场与币种 ------------------------------ */

/**
 * 代码属于哪个市场。前缀是唯一依据，别去猜数字段位。
 * 住在这一层而不是数据层：市场决定了币种、税制、财年口径，
 * 是领域模型的一部分，不只是「该打哪个接口」。
 */
const marketOf = (code) => (/^hk/i.test(code) ? 'hk' : 'a');

/** 本币。组合里的金额一律以它计价 */
const BASE_CCY = 'CNY';

const currencyOf = (code) => (marketOf(code) === 'hk' ? 'HKD' : 'CNY');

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

/**
 * 会读 State.focus 的那几个视图 —— 它们各自带标的选择器，聚焦换一只就地生效。
 * 其余视图不看这个字段，所以在那些页面点标的名必须跳过来（见 handleViewAction）。
 */
const FOCUS_VIEWS = ['valuation', 'technical', 'quality', 'scorecard'];

/** 当前聚焦标的，缺省取第一只 */
function focusStock() {
  return findStock(State.focus) || State.watchlist[0] || null;
}
