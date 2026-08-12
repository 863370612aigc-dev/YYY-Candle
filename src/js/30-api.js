/* ============================================================
   数据接入层
   ------------------------------------------------------------
   三个端点均返回 Access-Control-Allow-Origin: *，可直接 fetch。
   腾讯行情为 GBK 编码，必须 arrayBuffer + TextDecoder('gbk')。

   字段索引仅使用 docs/FIELD_MAP.md 中经一致性校验的部分；
   索引 54 及以后含义不可靠，一律不读——52 周高低、多周期
   涨跌幅等改由 K 线自行计算。
   ============================================================ */

const gbk = new TextDecoder('gbk');

/* ------------------------------ 通用请求 ------------------------------ */

async function httpGet(url, { as = 'text', timeout = CFG.fetchTimeoutMs } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (as === 'gbk') return gbk.decode(await res.arrayBuffer());
    if (as === 'json') return JSON.parse(await res.text());
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 失败重试一次。
 *
 * 冷启动时首个请求要付 DNS 解析 + TLS 握手的代价，实测能超过 fetchTimeoutMs
 * 被 AbortController 掐断；而连接一旦建好，重试通常 1~2 秒就回来。
 * 只重试一次：真正不可用的接口不该被反复捶打，用户也不该干等两轮超时。
 */
async function withRetry(fn, label) {
  try {
    return await fn();
  } catch (err) {
    console.warn(`[${label}] 首次请求失败，重试一次`, err);
    return fn();
  }
}

/* ------------------------------ 缓存 ------------------------------ */

const memCache = new Map();

function cacheGet(key, ttl) {
  const hit = memCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.val;
  try {
    const raw = localStorage.getItem('cache:' + key);
    if (raw) {
      const rec = JSON.parse(raw);
      if (Date.now() - rec.at < ttl) { memCache.set(key, rec); return rec.val; }
    }
  } catch { /* 忽略 */ }
  return null;
}

function cacheSet(key, val) {
  const rec = { at: Date.now(), val };
  memCache.set(key, rec);
  try { localStorage.setItem('cache:' + key, JSON.stringify(rec)); }
  catch { /* 配额满时仅保留内存缓存 */ }
}

/* ------------------------------ 交易时段 ------------------------------ */

/**
 * 北京时间（UTC+8），不依赖用户本地时区。
 * Date.now() 本身就是 UTC 纪元毫秒，与本地时区无关，
 * 因此只需 +8h 后读 getUTC* 分量——再叠加 getTimezoneOffset() 会重复校正。
 */
function beijingNow() {
  return new Date(Date.now() + 8 * 3600000);
}

/**
 * 交易状态。仅按周一至周五 + 时段判断，无法识别法定节假日；
 * 因此再用行情自身时间戳兜底：若在「应当开盘」的时段里行情已超过
 * 10 分钟没更新，判定为休市（节假日或接口停更）。
 */
function marketStatus() {
  const bj = beijingNow();
  const dow = bj.getUTCDay();
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();

  let state = 'closed';
  if (dow >= 1 && dow <= 5) {
    if (mins >= 555 && mins < 570) state = 'pre';            // 09:15–09:30
    else if (mins >= 570 && mins < 690) state = 'open';      // 09:30–11:30
    else if (mins >= 690 && mins < 780) state = 'lunch';     // 11:30–13:00
    else if (mins >= 780 && mins < 900) state = 'open';      // 13:00–15:00
  }

  if (state === 'open' && State.lastQuoteAt) {
    const ts = quoteTimestamp();
    if (ts && Date.now() - ts > 10 * 60 * 1000) state = 'closed';
  }
  return state;
}

/** 从任一行情记录取交易所时间戳（毫秒） */
function quoteTimestamp() {
  for (const q of Object.values(State.data.quotes)) if (q?.time) return q.time;
  for (const q of Object.values(State.data.indices)) if (q?.time) return q.time;
  return 0;
}

/** "20260807132256" → epoch ms（按北京时间解释） */
function parseQuoteTime(s) {
  if (!/^\d{14}$/.test(s)) return 0;
  const [y, mo, d, h, mi, se] = [
    +s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8),
    +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14),
  ];
  return Date.UTC(y, mo - 1, d, h, mi, se) - 8 * 3600000;
}

/* ------------------------------ 实时行情 ------------------------------ */

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

/** 解析腾讯行情单条记录。索引依据 docs/FIELD_MAP.md（已通过一致性校验）。 */
function parseQuote(code, f) {
  if (!f || f.length < 54) return null;
  const price = num(f[3]);
  if (price == null) return null;
  return {
    code,
    name: f[1],
    price,
    prevClose: num(f[4]),
    open: num(f[5]),
    change: num(f[31]),
    changePct: num(f[32]),
    high: num(f[33]),
    low: num(f[34]),
    volume: num(f[6]),          // 手
    amount: num(f[37]),         // 万元
    turnover: num(f[38]),       // %
    pe: num(f[39]),             // TTM
    amplitude: num(f[43]),      // %
    floatCap: num(f[44]),       // 亿元
    totalCap: num(f[45]),       // 亿元
    pb: num(f[46]),
    limitUp: num(f[47]),
    limitDown: num(f[48]),
    volRatio: num(f[49]),
    avgPrice: num(f[51]),
    time: parseQuoteTime(f[30]),
  };
}

/** 批量拉行情。失败时抛错，由调用方决定是否保留旧数据。 */
async function fetchQuotes(codes) {
  if (!codes.length) return {};
  const out = {};
  // 单次请求代码数量做个上限，过长的 URL 有被拒风险
  const chunks = [];
  for (let i = 0; i < codes.length; i += 50) chunks.push(codes.slice(i, i + 50));

  for (const chunk of chunks) {
    let text = null, lastErr = null;
    for (const host of CFG.quoteHosts) {
      try { text = await httpGet(`${host}/q=${chunk.join(',')}`, { as: 'gbk' }); break; }
      catch (e) { lastErr = e; }
    }
    if (text == null) throw lastErr || new Error('all quote hosts failed');

    for (const line of text.split(';')) {
      const m = line.match(/v_(\w+)="([^"]*)"/);
      if (!m) continue;
      const q = parseQuote(m[1], m[2].split('~'));
      if (q) out[m[1]] = q;
    }
  }
  return out;
}

/* ------------------------------ K 线 ------------------------------ */

/** [日期, 开, 收, 高, 低, 量] → 结构化。注意顺序是 开-收-高-低，不是 OHLC。 */
function parseKline(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    date: r[0],
    open: +r[1],
    close: +r[2],
    high: +r[3],
    low: +r[4],
    volume: +r[5],
    // 用 > 0 而不是 Number.isFinite：空字符串 / null 经 + 转换会变成 0，
    // isFinite(0) 为真，于是一根「0 元」的 K 线会混进均线和分位计算。
    // 上市证券的收盘价不可能是 0，据此直接把这类残行剔掉。
  })).filter((b) => b.close > 0);
}

/**
 * 取 K 线。period: 'day' | 'week'
 * 指数返回的 key 无 qfq 前缀，两种都要兼容。
 */
async function fetchKline(code, period = 'day') {
  const n = period === 'week' ? CFG.klineWeeks : CFG.klineDays;
  const key = `k:${code}:${period}:${n}`;
  const hit = cacheGet(key, CFG.ttl.kline);
  if (hit) return hit;

  const url = `${CFG.klineHost}/appstock/app/fqkline/get?param=${code},${period},,,${n},qfq`;
  const json = await httpGet(url, { as: 'json' });
  const node = json?.data?.[code];
  if (!node) throw new Error('kline: empty');

  const rows = node[`qfq${period}`] || node[period] || [];
  const bars = parseKline(rows);
  if (bars.length) cacheSet(key, bars);
  return bars;
}

/* ------------------------------ 东方财富数据中心 ------------------------------ */

const codeOf = (c) => c.replace(/^(sh|sz|bj)/i, '');

async function emReport(reportName, columns, filter, { pageSize = 200, sort = '', sortType = -1 } = {}) {
  const p = new URLSearchParams({
    reportName,
    columns,
    pageSize: String(pageSize),
    pageNumber: '1',
    filter,
    source: 'WEB',
    client: 'WEB',
  });
  if (sort) { p.set('sortColumns', sort); p.set('sortTypes', String(sortType)); }
  const json = await httpGet(`${CFG.emHost}/api/data/v1/get?${p}`, { as: 'json' });
  if (json?.success === false) throw new Error(json.message || 'eastmoney error');
  return json?.result?.data ?? [];
}

const inList = (codes) => `(SECURITY_CODE in (${codes.map((c) => `"${codeOf(c)}"`).join(',')}))`;

/** 分红送配全历史（含尚未除息的预案） */
async function fetchDividends(codes) {
  if (!codes.length) return {};
  const key = 'div:' + codes.map(codeOf).sort().join(',');
  const hit = cacheGet(key, CFG.ttl.dividend);
  if (hit) return hit;

  const rows = await emReport(
    'RPT_SHAREBONUS_DET',
    'SECURITY_CODE,SECURITY_NAME_ABBR,PRETAX_BONUS_RMB,EX_DIVIDEND_DATE,REPORT_DATE,PLAN_NOTICE_DATE,ASSIGN_PROGRESS,IMPL_PLAN_PROFILE,BASIC_EPS',
    inList(codes),
    { pageSize: 400, sort: 'PLAN_NOTICE_DATE', sortType: -1 },
  );

  const out = {};
  for (const c of codes) out[c] = [];
  const byPlain = {};
  for (const c of codes) byPlain[codeOf(c)] = c;

  for (const r of rows) {
    const full = byPlain[r.SECURITY_CODE];
    if (!full) continue;
    out[full].push({
      dps: (r.PRETAX_BONUS_RMB ?? 0) / 10,          // 「10派X元」→ 每股
      exDate: r.EX_DIVIDEND_DATE ? r.EX_DIVIDEND_DATE.slice(0, 10) : null,
      reportDate: r.REPORT_DATE ? r.REPORT_DATE.slice(0, 10) : null,
      noticeDate: r.PLAN_NOTICE_DATE ? r.PLAN_NOTICE_DATE.slice(0, 10) : null,
      progress: r.ASSIGN_PROGRESS || '',
      profile: r.IMPL_PLAN_PROFILE || '',
      eps: r.BASIC_EPS ?? null,
      name: r.SECURITY_NAME_ABBR || '',
    });
  }
  for (const c of codes) {
    out[c].sort((a, b) => (b.exDate || b.noticeDate || '').localeCompare(a.exDate || a.noticeDate || ''));
  }
  cacheSet(key, out);
  return out;
}

/** 业绩报表（EPS / BPS / ROE / 营收同比 / 净利同比） */
async function fetchFinancials(codes) {
  if (!codes.length) return {};
  const key = 'fin:' + codes.map(codeOf).sort().join(',');
  const hit = cacheGet(key, CFG.ttl.financial);
  if (hit) return hit;

  const rows = await emReport(
    'RPT_LICO_FN_CPD',
    'SECURITY_CODE,SECURITY_NAME_ABBR,REPORTDATE,QDATE,NOTICE_DATE,BASIC_EPS,BPS,WEIGHTAVG_ROE,YSTZ,SJLTZ,TOTAL_OPERATE_INCOME,PARENT_NETPROFIT',
    inList(codes),
    { pageSize: 400, sort: 'REPORTDATE', sortType: -1 },
  );

  const out = {};
  for (const c of codes) out[c] = [];
  const byPlain = {};
  for (const c of codes) byPlain[codeOf(c)] = c;

  for (const r of rows) {
    const full = byPlain[r.SECURITY_CODE];
    if (!full) continue;
    out[full].push({
      date: r.REPORTDATE ? r.REPORTDATE.slice(0, 10) : null,
      // 公告日 —— 算历史 PE/PB 分位时必须用它做时点对齐，
      // 否则会把还没披露的财报用在更早的股价上（前视偏差）
      noticeDate: r.NOTICE_DATE ? r.NOTICE_DATE.slice(0, 10) : null,
      q: r.QDATE || '',
      eps: r.BASIC_EPS ?? null,          // 当期累计每股收益
      bps: r.BPS ?? null,
      roe: r.WEIGHTAVG_ROE ?? null,      // 加权 ROE（累计）
      revYoY: r.YSTZ ?? null,            // 营收同比 %
      profitYoY: r.SJLTZ ?? null,        // 净利同比 %
      revenue: r.TOTAL_OPERATE_INCOME ?? null,
      profit: r.PARENT_NETPROFIT ?? null,
    });
  }
  for (const c of codes) out[c].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  cacheSet(key, out);
  return out;
}

/** 校验一个代码是否有效（用于「添加股票」） */
async function validateCode(code) {
  const q = await fetchQuotes([code]);
  return q[code] || null;
}

/* ------------------------------ 标的搜索 ------------------------------ */

/**
 * 腾讯 smartbox 返回的类型码。只放行本工具真正能算的品种：
 * 股息工作台建立在 A 股的分红惯例、财年归集与差别化个税之上，
 * ETF / 指数 / 债券套不上这套模型，让它们出现在搜索结果里
 * 只会让用户加进来之后看到一片破折号。
 */
const SEARCHABLE_TYPES = { 'GP-A': 'a' };

/**
 * 还原 \uXXXX 转义。
 *
 * smartbox 跟腾讯其他几个接口不一样：响应体是**纯 ASCII**，中文名以字面
 * 反斜杠-u 转义传输（实测字节流里就是 92 117，即 `\` `u`）。所以这里必须
 * 自己还原，否则拿到的是 "贵州茅台" 这串字面量而不是「贵州茅台」。
 * 不用 JSON.parse / eval —— 那是把上游返回的字符串当代码执行。
 */
const unescapeU = (s) =>
  String(s).replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

/** smartbox 一条记录：市场~代码~名称~拼音~类型 */
function parseSearchHit(raw) {
  const f = raw.split('~');
  if (f.length < 5) return null;
  const [market, code, name, pinyin, type] = f;
  const kind = SEARCHABLE_TYPES[type];
  if (!kind) return null;
  if (!/^(sh|sz|bj)$/.test(market) || !/^\d{6}$/.test(code)) return null;
  return { code: market + code, plain: code, name: unescapeU(name), pinyin, type, kind };
}

/**
 * 解析 smartbox 的 hint 串：`^` 分隔记录，`~` 分隔字段。
 * 纯函数，所有过滤规则都在这里，测试直接打它。
 */
function parseSearchHits(hint, limit = 10) {
  if (!hint) return [];
  const out = [];
  const seen = new Set();
  for (const raw of String(hint).split('^')) {
    const hit = parseSearchHit(raw);
    if (!hit || seen.has(hit.code)) continue;
    seen.add(hit.code);
    out.push(hit);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * 取 smartbox 的联想结果。
 *
 * 用 <script> 而不是 fetch：这个端点**不返回 Access-Control-Allow-Origin**
 * （行情端点 qt.gtimg.cn 返回，容易想当然），fetch 会被 CORS 直接挡死。
 * 而它的响应体正好是一句 `v_hint="..."` 的全局赋值，script 标签不受同源策略
 * 约束，加载即执行，读 window.v_hint 就拿到了。
 *
 * charset 必须显式声明 gbk，否则中文名会变成乱码。
 */
function fetchSearchHint(q, timeout = 6000) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    let done = false;
    const finish = (fn, arg) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.remove();
      fn(arg);
    };
    const timer = setTimeout(() => finish(reject, new Error('search timeout')), timeout);

    s.charset = 'gbk';
    s.src = `${CFG.searchHost}/s3/?t=all&q=${encodeURIComponent(q)}`;
    // onload 在脚本执行之后触发，此时 v_hint 已被赋值
    s.onload = () => finish(resolve, window.v_hint || '');
    s.onerror = () => finish(reject, new Error('search failed'));
    document.head.appendChild(s);
  });
}

/**
 * 按名称 / 全拼 / 简拼 / 代码搜索标的。
 *
 * 全 A 股四千多只，要求用户记住六位代码是不现实的 —— 这让
 * 「茅台」「maotai」「mt」「600519」都能落到 sh600519。
 */
async function searchStocks(query, { limit = 10 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  return parseSearchHits(await fetchSearchHint(q), limit);
}
