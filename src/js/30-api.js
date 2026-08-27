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
  const raw = JSON.stringify(rec);
  try {
    localStorage.setItem('cache:' + key, raw);
  } catch {
    // 配额满。以前这里直接吞掉——于是从此刻起**所有**写入都失败，
    // 缓存静默退化成纯内存，每次刷新页面都要重拉一遍全部历史数据。
    // 逐只标的缓存之后（查得越多键越多）这天迟早会到，所以先清一半最旧的再试。
    pruneCache();
    try { localStorage.setItem('cache:' + key, raw); } catch { /* 仍然写不进就只留内存 */ }
  }
}

/** 按写入时间清掉最旧的一半 cache: 条目；用户的存档（storeKey）不在此列 */
function pruneCache() {
  const items = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('cache:')) continue;
      let at = 0;
      try { at = JSON.parse(localStorage.getItem(k))?.at || 0; } catch { /* 损坏的条目当最旧处理 */ }
      items.push([k, at]);
    }
    items.sort((a, b) => a[1] - b[1]);
    for (const [k] of items.slice(0, Math.ceil(items.length / 2))) localStorage.removeItem(k);
  } catch { /* 隐私模式下 localStorage 整个不可用 */ }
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
    market: 'a',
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
    // 以下四个是 2026-08 补取的，都在 FIELD_MAP 已校验的范围内（≤53）。
    // 外盘 + 内盘 ≈ 成交量（差额是集合竞价等未归类部分），据此算主动买盘占比。
    outerVol: num(f[7]),        // 外盘（主动买）手
    innerVol: num(f[8]),        // 内盘（主动卖）手
    // PE 三口径。静=上一完整年度、TTM=滚动十二月、动=最新单季年化。
    // 三个一起给，理由跟派息的三口径一样：单看一个会被口径本身骗过去。
    peDyn: num(f[52]),          // PE(动)
    peStatic: num(f[53]),       // PE(静)
    time: parseQuoteTime(f[30]),
  };
}

/**
 * 港股行情。同一个端点，但**返回的是另一套排布**（78 段），
 * 拿 A 股那份索引去读会安静地读出一堆错数字，索引依据 docs/FIELD_MAP.md
 * 的港股一节，同样只用交叉验证过的位置。
 *
 * 三个单位陷阱，都跟 A 股相反，写死在这里换算好，不让上层去记：
 *   成交量  港股是「股」，A 股是「手」（=100 股）→ 除以 100 统一成手
 *   成交额  港股是「元」，A 股是「万元」        → 除以 1e4 统一成万
 *   时间    港股是 "2026/08/13 09:46:08"，A 股是 14 位数字
 */
function parseQuoteHk(code, f) {
  if (!f || f.length < 60) return null;
  const price = num(f[3]);
  if (price == null) return null;
  return {
    code,
    market: 'hk',
    name: f[1],
    nameEn: f[46] || '',
    price,
    prevClose: num(f[4]),
    open: num(f[5]),
    change: num(f[31]),
    changePct: num(f[32]),
    high: num(f[33]),
    low: num(f[34]),
    volume: num(f[36]) != null ? num(f[36]) / 100 : null,   // 股 → 手
    amount: num(f[37]) != null ? num(f[37]) / 1e4 : null,   // 元 → 万元
    pe: num(f[39]),
    amplitude: num(f[43]),
    floatCap: num(f[44]),      // 亿港元
    totalCap: num(f[45]),      // 亿港元
    pb: num(f[58]),
    /** 交易所自算的股息率（%）。我们自己也会算一份，这个用来交叉校验 */
    vendorYield: num(f[47]),
    high52: num(f[48]),
    low52: num(f[49]),
    time: parseHkQuoteTime(f[30]),
  };
}

/** "2026/08/13 09:46:08" → epoch ms（按香港时间解释，与北京同为 UTC+8） */
function parseHkQuoteTime(s) {
  const m = String(s || '').match(/^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return 0;
  const [, y, mo, d, h, mi, se] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, se) - 8 * 3600000;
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
      const fields = m[2].split('~');
      const q = marketOf(m[1]) === 'hk' ? parseQuoteHk(m[1], fields) : parseQuote(m[1], fields);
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

/** 去掉市场前缀，留下交易所原始代码。hk 也要剥 —— 漏掉它的话
    港股 filter 会拼成 SECUCODE="hk00700.HK"，接口安静地回一个空结果 */
const codeOf = (c) => c.replace(/^(sh|sz|bj|hk)/i, '');

/**
 * 把用户输入的代码规范化成 shXXXXXX / szXXXXXX / bjXXXXXX。
 *
 * 放在数据层而不是管理页：搜索、即时测算、导入 JSON 三处都要用它，
 * 而它本身只关心「这串数字属于哪个交易所」，跟界面无关。
 */
function normalizeCode(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  if (/^(sh|sz|bj)\d{6}$/.test(s)) return s;
  if (/^hk\d{5}$/.test(s)) return s;

  // 港股是 5 位，A 股是 6 位，位数本身就能分开两个市场，不会互相误伤。
  // 3~5 位一律补零到 5 位当港股：「700」「0700」「00700」都是腾讯，
  // 用户不会去数前面该打几个零。1~2 位不认 —— 那更像是还没打完。
  const hk = s.match(/^(\d{3,5})$/);
  if (hk) return 'hk' + hk[1].padStart(5, '0');

  const m = s.match(/^(\d{6})$/);
  if (!m) return null;
  const n = m[1];
  // 6 开头沪市（含 688 科创板），900 开头沪B；
  // 0/2/3 开头深市；4/8 开头北交所老代码段，92 开头是北交所新代码段。
  //
  // 92 必须排在 9 前面：北交所 2023 年把 430/83x 段陆续换成了 920xxx，
  // 光看首位当成沪市，拼出来的 sh920047 在行情接口上查无此票
  // ——而 bj920047 是有的（诺思兰德）。
  // 其余（1 开头的深市 ETF、5 开头的沪市 ETF/基金）一律不认：
  // 本工具只算 A 股个股，让它们进来只会看到一片破折号。
  if (/^92/.test(n)) return 'bj' + n;
  if (/^(6|9)/.test(n)) return 'sh' + n;
  if (/^(0|2|3)/.test(n)) return 'sz' + n;
  if (/^(4|8)/.test(n)) return 'bj' + n;
  return null;
}

/** 东财「返回数据为空」的业务码。空结果不是错误，见 emReport 里的说明 */
const EM_EMPTY = 9201;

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
  // 「一行都没有」被上游当成失败报回来：success=false, code=9201, message="返回数据为空"。
  // 这不是故障，是一个合法答案 —— 从没分过红的票、刚上市还没出过财报的票都会走到这里。
  // 当成错误处理的后果是反的：界面会说「分红数据没取到，稍后重试」，
  // 而用户读到的意思是「这只票的分红查不出来」，跟「这只票不分红」正好相反；
  // 批量取数那边还会因此认定整批失败、不写缓存，于是每次打开页面都白跑一趟。
  // 认 code 而不是认那句中文：9201 是空结果，9501 是报表名写错，两者不能混。
  if (json?.code === EM_EMPTY) return [];
  if (json?.success === false) throw new Error(json.message || 'eastmoney error');
  return json?.result?.data ?? [];
}

const inList = (codes) => `(SECURITY_CODE in (${codes.map((c) => `"${codeOf(c)}"`).join(',')}))`;

/**
 * 东财报表的通用取数：**逐只缓存 + 按行数上限分批**。
 *
 * 两件事必须一起做，缺一个都会出错：
 *
 * 1. 逐只缓存。以前缓存键是整串代码拼起来的（`div:600036,600690,…`），
 *    自选股一变键就变，命中率归零——加一只票要把全部十几只重拉一遍，
 *    而「输入代码即时测算」会让这种情况变成每查一只发生一次。
 *    改成一只一个键，加票只拉新票，查过的票永远是命中。
 *
 * 2. 按 CFG.em.maxRows 反推每批代码数。服务端 500 行硬顶且不报错
 *    （见 CFG.em 注释），一批塞太多只会静默丢历史。
 *
 * 单批失败不影响其他批：拿到多少算多少，没拿到的不写缓存，下次自然重试。
 * 全军覆没才抛错，让调用方能显示「接口失败」而不是「这些票都没分红」。
 */
async function fetchEmByCode(codes, { ns, ttl, chunkSize, run }) {
  const out = {};
  const missing = [];
  for (const c of codes) {
    const hit = cacheGet(`${ns}:${codeOf(c)}`, ttl);
    if (hit) out[c] = hit;
    else missing.push(c);
  }
  if (!missing.length) return out;

  let lastErr = null;
  let okBatches = 0;
  for (let i = 0; i < missing.length; i += chunkSize) {
    const chunk = missing.slice(i, i + chunkSize);
    try {
      const grouped = await run(chunk);
      for (const c of chunk) {
        out[c] = grouped[c] || [];
        cacheSet(`${ns}:${codeOf(c)}`, out[c]);
      }
      okBatches++;
    } catch (err) {
      lastErr = err;
      console.warn(`[${ns}] 批次失败`, chunk, err);
    }
  }
  if (lastErr && !okBatches) throw lastErr;
  return out;
}

/** 把报表行按证券代码归位到完整代码（sh600036）下 */
function groupByCode(rows, codes, mapRow) {
  const out = {};
  const byPlain = {};
  for (const c of codes) { out[c] = []; byPlain[codeOf(c)] = c; }
  for (const r of rows) {
    const full = byPlain[r.SECURITY_CODE];
    if (!full) continue;
    out[full].push(mapRow(r));
  }
  return out;
}

/** 行数贴到上限就说明可能被截断——静默少数据是这一层最贵的故障 */
function warnIfTruncated(label, rows, codes) {
  if (rows.length >= CFG.em.maxRows) {
    console.warn(`[${label}] 返回 ${rows.length} 行已达上限，历史可能被截断:`, codes.join(','));
  }
}

/** 分红送配全历史（含尚未除息的预案） */
async function fetchDividends(codes) {
  if (!codes.length) return {};
  return fetchEmByCode(codes, {
    ns: 'div1',
    ttl: CFG.ttl.dividend,
    chunkSize: CFG.em.dividendChunk,
    run: async (chunk) => {
      const rows = await emReport(
        'RPT_SHAREBONUS_DET',
        'SECURITY_CODE,SECURITY_NAME_ABBR,PRETAX_BONUS_RMB,EX_DIVIDEND_DATE,REPORT_DATE,PLAN_NOTICE_DATE,ASSIGN_PROGRESS,IMPL_PLAN_PROFILE,BASIC_EPS',
        inList(chunk),
        { pageSize: CFG.em.maxRows, sort: 'PLAN_NOTICE_DATE', sortType: -1 },
      );
      warnIfTruncated('dividends', rows, chunk);
      const out = groupByCode(rows, chunk, (r) => ({
        dps: (r.PRETAX_BONUS_RMB ?? 0) / 10,          // 「10派X元」→ 每股
        exDate: r.EX_DIVIDEND_DATE ? r.EX_DIVIDEND_DATE.slice(0, 10) : null,
        reportDate: r.REPORT_DATE ? r.REPORT_DATE.slice(0, 10) : null,
        noticeDate: r.PLAN_NOTICE_DATE ? r.PLAN_NOTICE_DATE.slice(0, 10) : null,
        progress: r.ASSIGN_PROGRESS || '',
        profile: r.IMPL_PLAN_PROFILE || '',
        eps: r.BASIC_EPS ?? null,
        name: r.SECURITY_NAME_ABBR || '',
      }));
      for (const c of chunk) {
        out[c].sort((a, b) => (b.exDate || b.noticeDate || '').localeCompare(a.exDate || a.noticeDate || ''));
      }
      return out;
    },
  });
}

/* ------------------------------ 港股分红 ------------------------------ */

/**
 * 港股分红金额埋在一句中文里，不像 A 股有 PRETAX_BONUS_RMB 这样的数字字段。
 * 实测 10 只票 256 条记录，句式有 30 种变体，两个陷阱必须绕开：
 *
 * 1. **汇率子句里也有「港币」**
 *      每股派人民币0.2365元(汇率港币1.00元:人民币0.81419元)(相当于港币0.2904元)
 *    直接找「港币 + 数字」会抓到汇率里的 1.00。所以必须锚定
 *    「相当于 / 相等于 / 相等於」，不认「汇率」。
 *
 * 2. **分拆派股也带港币折算值**
 *      特殊说明:每10股分派1股美团B类普通股股份(相当于每股派18.13港元)
 *    腾讯这一条折合 18.13 港元，是它常规年度派息（5.3）的三倍多。
 *    当成现金分红会让股息率虚高几倍 —— 而虚高的股息率正是股息陷阱的入口。
 *    判据是「有没有『每股派<币种>N』这个现金子句」，没有就整行不算。
 *
 * 返回港币金额：H 股用人民币宣派，但接口自带港币折算值，
 * 所以这里不需要汇率源 —— 用交易所给的折算值，比我们自己取汇率更权威。
 */
const HK_CCY = { 港币: 'HKD', 人民币: 'CNY', 美元: 'USD', 英镑: 'GBP' };

function parseHkDividend(explain) {
  const s = String(explain || '');
  // 现金子句。没有它就不是现金分红（分拆派股、送股、预留股份都在此止步）
  const cash = s.match(/每股派\s*(港币|人民币|美元|英镑)\s*([\d.]+)/);
  if (!cash) return null;
  const amount = parseFloat(cash[2]);
  if (!(amount > 0)) return null;
  const currency = HK_CCY[cash[1]];
  if (currency === 'HKD') return { hkd: amount, amount, currency };

  // 非港币宣派 → 取接口给的港币折算值。两种写法都要认：
  //   相当于港币0.19441元 / 相当于港币股0.1834元 / 相当于港币0.0735,汇率…
  //   相等於每股0.3149港元
  const conv = s.match(/(?:相当于|相等于|相等於)[^)（]*?港币?股?\s*([\d.]+)/)
            || s.match(/(?:相当于|相等于|相等於)[^)（]*?([\d.]+)\s*港元/);
  const hkd = conv ? parseFloat(conv[1]) : null;
  return { hkd: hkd > 0 ? hkd : null, amount, currency };
}

/**
 * 期间 → 报告期日期，好让港股沿用 A 股那套「按财年归集」的算法。
 * 「特别分配」没有年份，也不该计入财年经常性派息 —— 它按定义就是一次性的，
 * 算进去等于拿一笔不会再有的钱去推算明年的股息率。单独标出来，只在历史里露面。
 */
function hkReportDate(period) {
  const s = String(period || '');
  if (/特别/.test(s)) return { reportDate: null, special: true };
  const y = (s.match(/^(\d{4})/) || [])[1];
  if (!y) return { reportDate: null, special: false };
  const mmdd = /末期|四季/.test(s) ? '12-31'
    : /中期|二季/.test(s) ? '06-30'
    : /一季/.test(s) ? '03-31'
    : /三季/.test(s) ? '09-30'
    : null;
  return { reportDate: mmdd ? `${y}-${mmdd}` : null, special: false };
}

async function fetchHkDividends(codes) {
  if (!codes.length) return {};
  return fetchEmByCode(codes, {
    ns: 'hkdiv1',
    ttl: CFG.ttl.dividend,
    // 港股 F10 一次只认一只票（filter 是 SECUCODE 等值匹配，不是 in 列表）
    chunkSize: 1,
    run: async (chunk) => {
      const code = chunk[0];
      const p = new URLSearchParams({
        reportName: 'RPT_HKF10_INFO_DIVIDEND',
        columns: 'ALL',
        pageSize: '80',
        pageNumber: '1',
        filter: `(SECUCODE="${codeOf(code)}.HK")`,
        sortColumns: 'EX_DIVIDEND_DATE',
        sortTypes: '-1',
        source: 'F10',
        client: 'PC',
      });
      const json = await httpGet(`${CFG.emHkHost}/securities/api/data/v1/get?${p}`, { as: 'json' });
      if (json?.code === EM_EMPTY) return { [code]: [] };
      if (json?.success === false) throw new Error(json.message || 'eastmoney hk error');

      const rows = json?.result?.data ?? [];
      const out = [];
      for (const r of rows) {
        const cash = parseHkDividend(r.PLAN_EXPLAIN);
        if (!cash) continue;
        const { reportDate, special } = hkReportDate(r.ASSIGN_PERIOD);
        out.push({
          dps: cash.hkd ?? 0,          // 统一用港币计价，与行情同币种
          declared: cash.amount,       // 宣派原值
          currency: cash.currency,
          exDate: r.EX_DIVIDEND_DATE ? r.EX_DIVIDEND_DATE.slice(0, 10) : null,
          // 特别分配没有财年归属，reportDate 留空 —— 财年归集会自动跳过它
          reportDate: special ? null : reportDate,
          noticeDate: r.NOTICE_DATE ? r.NOTICE_DATE.slice(0, 10) : null,
          period: r.ASSIGN_PERIOD || '',
          special,
          // 这个源里每一条都是「实施分配」，没有预案 —— 港股拿不到「已公告待除息」，
          // 这是与 A 股口径的实质差异，界面上要说清楚
          progress: r.ASSIGN_PROGRESS || '',
          profile: r.PLAN_EXPLAIN || '',
        });
      }
      out.sort((a, b) => (b.exDate || '').localeCompare(a.exDate || ''));
      return { [code]: out };
    },
  });
}

/**
 * 取分红：按市场分流到各自的接口。
 *
 * 两个市场的分红在两套完全不同的接口上（主机、报表名、过滤语法、
 * 字段含义都不一样）。所有取分红的地方都该走这一个入口 —— 直接调
 * fetchDividends 的话，港股会安静地拿到空数组，界面上显示成「不分红」。
 */
async function fetchDividendsFor(codes) {
  return splitByMarket(codes, fetchDividends, fetchHkDividends, 'dividends');
}

/**
 * 港股财报。字段能 1:1 映射到 A 股那份的形状，所以上层的 epsTTM、
 * annualizedRoe、payoutRatio、估值分位全都不必改。
 *
 * 关键一点：这个报表**本来就是港币计价**（CURRENCY 字段实测为 HKD），
 * 跟港股行情同币种 —— 于是 EPS/BPS 与股价可以直接相除，PE、PB、ROE、
 * 派息率不需要任何汇率换算。要是它给人民币，这些比率就全是错的，
 * 而且看不出来。
 *
 * 没有公告日字段。上层算历史估值分位时用「报告期 + 60 天」兜底
 * （见 52-valuation.js），这是保守方向：宁可晚一点认这份财报，
 * 也不能拿还没披露的数字去套更早的股价。
 */
async function fetchHkFinancials(codes) {
  if (!codes.length) return {};
  return fetchEmByCode(codes, {
    ns: 'hkfin1',
    ttl: CFG.ttl.financial,
    chunkSize: 1,                       // 港股 F10 的 filter 是单只等值匹配
    run: async (chunk) => {
      const code = chunk[0];
      const p = new URLSearchParams({
        reportName: 'RPT_HKF10_FN_MAININDICATOR',
        columns: 'ALL',
        pageSize: '80',
        pageNumber: '1',
        filter: `(SECUCODE="${codeOf(code)}.HK")`,
        sortColumns: 'STD_REPORT_DATE',
        sortTypes: '-1',
        source: 'F10',
        client: 'PC',
      });
      const json = await httpGet(`${CFG.emHkHost}/securities/api/data/v1/get?${p}`, { as: 'json' });
      if (json?.code === EM_EMPTY) return { [code]: [] };
      if (json?.success === false) throw new Error(json.message || 'eastmoney hk fin error');

      const out = (json?.result?.data ?? []).map((r) => ({
        date: r.STD_REPORT_DATE ? r.STD_REPORT_DATE.slice(0, 10) : null,
        noticeDate: null,
        q: r.REPORT_TYPE || '',
        eps: r.BASIC_EPS ?? null,            // 当期累计，与 A 股同口径
        bps: r.BPS ?? null,
        roe: r.ROE_AVG ?? null,              // 加权 ROE（累计）
        revYoY: r.OPERATE_INCOME_YOY ?? null,
        profitYoY: r.HOLDER_PROFIT_YOY ?? null,
        revenue: r.OPERATE_INCOME ?? null,
        profit: r.HOLDER_PROFIT ?? null,
        currency: r.CURRENCY || 'HKD',
      })).filter((f) => f.date);
      out.sort((a, b) => b.date.localeCompare(a.date));
      return { [code]: out };
    },
  });
}

/**
 * 取财报：按市场分流。跟 fetchDividendsFor 同一个道理 ——
 * 所有取财报的地方都该走这一个入口，直接调 fetchFinancials 会让港股拿到空数组。
 */
async function fetchFinancialsFor(codes) {
  return splitByMarket(codes, fetchFinancials, fetchHkFinancials, 'financials');
}

/**
 * 按市场分头取数，**一边失败不影响另一边**。
 *
 * 一开始这里写的是 Promise.all，看着更简洁，实际是个陷阱：A 股那半边是
 * 打东财的重查询，冷启动时超时是常态（这一点 refreshFundamentals 的注释里
 * 早就写过）。Promise.all 一拒全拒，于是港股明明已经拿到 80 条财报，
 * 也跟着被丢掉 —— 界面上表现为「港股质量维永远是缺」，而日志里只有
 * 一条 A 股超时，根本对不上号。实测就是这么发现的。
 *
 * 两边都失败才抛错，让调用方能区分「接口挂了」和「这些票没有数据」。
 */
async function splitByMarket(codes, fetchA, fetchHk, label) {
  const jobs = [
    [codes.filter((c) => marketOf(c) === 'a'), fetchA, 'a'],
    [codes.filter((c) => marketOf(c) === 'hk'), fetchHk, 'hk'],
  ].filter(([list]) => list.length);

  const settled = await Promise.allSettled(jobs.map(([list, fn]) => fn(list)));
  const out = {};
  let ok = 0, lastErr = null;
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') { Object.assign(out, r.value); ok++; }
    else { lastErr = r.reason; console.warn(`[${label}:${jobs[i][2]}]`, r.reason); }
  });
  if (!ok && lastErr) throw lastErr;
  return out;
}

/** 业绩报表（EPS / BPS / ROE / 营收同比 / 净利同比） */
async function fetchFinancials(codes) {
  if (!codes.length) return {};
  return fetchEmByCode(codes, {
    // ns 从 fin1 升到 fin2：这一版多要了 6 列。不升的话，旧缓存里那些
    // 没有新字段的记录会在未来 12 小时里安静地让「现金覆盖」「利润含金量」
    // 全线显示为空 —— 又是一个不报错、只是数字没了的故障。
    ns: 'fin2',
    ttl: CFG.ttl.financial,
    chunkSize: CFG.em.financialChunk,
    run: async (chunk) => {
      const rows = await emReport(
        'RPT_LICO_FN_CPD',
        'SECURITY_CODE,SECURITY_NAME_ABBR,REPORTDATE,QDATE,NOTICE_DATE,BASIC_EPS,BPS,WEIGHTAVG_ROE,YSTZ,SJLTZ,TOTAL_OPERATE_INCOME,PARENT_NETPROFIT,'
        + 'DEDUCT_BASIC_EPS,MGJYXJJE,XSMLL,YSHZ,SJLHZ,BOARD_NAME',
        inList(chunk),
        { pageSize: CFG.em.maxRows, sort: 'REPORTDATE', sortType: -1 },
      );
      warnIfTruncated('financials', rows, chunk);
      const out = groupByCode(rows, chunk, (r) => ({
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
        // 以下六个是 2026-08 补取的。这张表一共 37 列，之前只映射了 12 列，
        // 剩下的不是拿不到，是从没有人去要 —— 跟当初「今日行情」那批字段一样。
        deductEps: r.DEDUCT_BASIC_EPS ?? null,   // 扣非每股收益（累计）
        ocfps: r.MGJYXJJE ?? null,               // 每股经营现金流（累计）
        grossMargin: r.XSMLL ?? null,            // 销售毛利率 %
        revQoQ: r.YSHZ ?? null,                  // 营收环比 %
        profitQoQ: r.SJLHZ ?? null,              // 净利环比 %
        board: r.BOARD_NAME || '',               // 所属行业（如「白酒Ⅱ」）
      }));
      for (const c of chunk) out[c].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      return out;
    },
  });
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
const SEARCHABLE_TYPES = { 'GP-A': 'a', GP: 'hk' };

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
  // 类型码与市场必须对上：smartbox 的 GP 在港股是个股，别的市场未必，
  // 只按类型码放行会把不认识的品种混进来
  if (kind === 'hk') {
    if (market !== 'hk' || !/^0\d{4}$/.test(code)) return null;
  } else if (!/^(sh|sz|bj)$/.test(market) || !/^\d{6}$/.test(code)) {
    return null;
  }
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
 * 注入一个 <script> 并等它跑完。
 *
 * 两个联想端点都**不返回 Access-Control-Allow-Origin**（行情端点
 * qt.gtimg.cn 返回，很容易想当然），fetch 会被 CORS 直接挡死。
 * 而 script 标签不受同源策略约束，加载即执行 —— 响应体本身就是
 * 一句全局赋值或一次函数调用，跑完读结果即可。
 */
function loadScript(src, { charset = '', timeout = CFG.searchTimeoutMs } = {}) {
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
    const timer = setTimeout(() => finish(reject, new Error('script timeout')), timeout);
    if (charset) s.charset = charset;   // smartbox 是 GBK，不声明中文名会变乱码
    s.src = src;
    s.onload = () => finish(resolve, null);
    s.onerror = () => finish(reject, new Error('script failed'));
    document.head.appendChild(s);
  });
}

/** 腾讯 smartbox：响应体是一句 `v_hint="…"`，脚本跑完读全局变量 */
async function fetchSearchHint(q, timeout = CFG.searchTimeoutMs) {
  await loadScript(`${CFG.searchHost}/s3/?t=all&q=${encodeURIComponent(q)}`, { charset: 'gbk', timeout });
  // onload 在脚本执行之后触发，此时 v_hint 已被赋值
  return window.v_hint || '';
}

/* ------------------------------ 东财联想 ------------------------------ */

let emSuggestSeq = 0;

/**
 * 东财 suggest：JSONP（?cb=函数名），响应体是一次函数调用。
 * 每次用一个新的回调名，避免并发查询互相覆盖；无论成败都把它清掉，
 * 否则慢查询晚到时会往 window 上留一堆再也不会被调用的函数。
 */
function fetchEmSuggest(q, timeout = CFG.searchTimeoutMs) {
  const cb = '__emSuggest' + (++emSuggestSeq);
  const url = `${CFG.emSearchHost}/api/suggest/get?input=${encodeURIComponent(q)}`
    + `&type=14&token=${CFG.emSearchToken}&count=10&cb=${cb}`;

  return new Promise((resolve, reject) => {
    let payload;
    let called = false;
    window[cb] = (json) => { called = true; payload = json; };
    loadScript(url, { timeout })
      .then(() => (called ? resolve(payload) : reject(new Error('em suggest: no callback'))))
      .catch(reject)
      .finally(() => { delete window[cb]; });
  });
}

/**
 * 东财 suggest 的一条记录 → 我们的代码。
 *
 * 放行 A 股个股（Classify 为 AStock，沪A / 深A）、北交所（Classify 是 NEEQ，
 * 得靠 SecurityTypeName 区分「京A」可交易与「三板」新三板）与港股主板个股。
 * 板块、指数、基金、美股全部在此止步。
 */
function emSuggestCode(r) {
  // 港股：只放行主板个股（5 位、0 开头）。8 开头的是人民币柜台（如 80700
  // 腾讯控股-R），它以人民币交易，混进来会让「港币计价」这个前提失效
  if (r?.Classify === 'HK') return /^0\d{4}$/.test(r.Code) ? 'hk' + r.Code : null;
  const ok = r?.Classify === 'AStock' || r?.SecurityTypeName === '京A';
  return ok ? normalizeCode(r.Code) : null;
}

function parseEmSuggest(json, limit = 10) {
  const rows = json?.QuotationCodeTable?.Data;
  if (!Array.isArray(rows)) return [];
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const code = emSuggestCode(r);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    // kind 跟着代码走，不写死成 A 股 —— 下拉要靠它标出「港股」，
    // 标错了等于告诉用户这是一只 A 股，而它的币种与税制都是另一套
    const kind = marketOf(code);
    out.push({
      code,
      plain: codeOf(code),
      name: String(r.Name || ''),
      pinyin: String(r.PinYin || '').toLowerCase(),
      type: kind === 'hk' ? 'GP' : 'GP-A',
      kind,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * 按名称 / 行业词 / 全拼 / 简拼 / 代码搜索标的。
 *
 * 全 A 股五千余只，要求用户记住六位代码是不现实的 —— 这让
 * 「贵州茅台」「茅台」「maotai」「mt」「600519」都能落到 sh600519，
 * 「银行」能列出一串银行股。
 *
 * 三层，逐层兜底：
 *
 * 1. 两个联想源并发问。它们的强项正好互补，实测：
 *      「银行」 smartbox 十条全是 ETF，过滤完一条不剩；东财给出浦发、
 *               华夏、民生、招商…
 *      「maotai」东财一条不认（它不做拼音）；smartbox 精确命中贵州茅台
 *    所以不是主备关系，而是合并去重，东财的排前面（中文相关性更好）。
 * 2. 输入是 3~5 位纯数字时另开一路：直接问行情接口。港股代码是 5 位，
 *    A 股是 6 位 —— 打到第 5 位还没成形的，多半是在打港股。两个联想源
 *    都按字面匹配，「700」只会回一串 600700 / 000700 之类的 A 股，
 *    hk00700 永远排不进来；而回车走的 normalizeCode 却直奔腾讯，
 *    下拉与回车给出两个不同的答案。补上这一路，两边就对上了。
 * 3. 两边都空，但输入本身是合法代码 → 同样直接问行情接口，能报价就是真票。
 *    这条路专治「联想被拦截」：两个端点都靠注入 <script> 取数，广告插件
 *    屏蔽域名或公司网络掐断，onerror 就直接触发了。用户明明知道代码，
 *    不该被联想接口的死活挡在门外。
 * 4. 还是没有 → 空数组，界面上给出「换个词试试」的说明。
 */
async function searchStocks(query, { limit = 10 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];

  const quiet = (label) => (err) => { console.warn(`[search:${label}]`, err); return []; };
  // 港股这一路与两个联想源并发，别让它把整个下拉的响应压后一个来回
  const hkCode = /^\d{3,5}$/.test(q) ? normalizeCode(q) : null;
  const [em, tx, hk] = await Promise.all([
    fetchEmSuggest(q).then((json) => parseEmSuggest(json, limit)).catch(quiet('em')),
    fetchSearchHint(q).then((hint) => parseSearchHits(hint, limit)).catch(quiet('smartbox')),
    hkCode ? quoteHit(hkCode).catch(quiet('hk')) : [],
  ]);

  const merged = [];
  const seen = new Set();
  // 港股候选排在最前：3~5 位数字对港股是**整串命中**，对 A 股只是前缀或
  // 中段像，整串命中的那只更可能是用户要找的
  for (const h of [...hk, ...em, ...tx]) {
    if (seen.has(h.code)) continue;
    seen.add(h.code);
    merged.push(h);
    if (merged.length >= limit) break;
  }
  if (merged.length) return merged;

  const code = normalizeCode(q);
  if (!code || code === hkCode) return [];   // 港股那一路刚问过，没有就是没有
  return quoteHit(code);
}

/** 拿代码直接问行情：报得出价就是一只真票，报不出就当没有。恒返回数组，好并进联想结果 */
async function quoteHit(code) {
  const quotes = await fetchQuotes([code]);
  const hit = quotes[code];
  if (!hit) return [];
  const kind = marketOf(code);
  return [{
    code,
    plain: codeOf(code),
    name: hit.name,
    pinyin: '',
    type: kind === 'hk' ? 'GP' : 'GP-A',
    kind,
    direct: true,
  }];
}
