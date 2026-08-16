/* ============================================================
   股息计算引擎
   ------------------------------------------------------------
   「每股派息」有三个口径，差别落在真金白银上：

     fy      最近一个完整财年的派息合计（年报 + 中期/季度分红，
             含已公告但尚未除息的方案）。这是股息投资者口语里的
             「每股分红」，也是客户朋友那份名单实际使用的口径。
     ttm     近 12 个月已完成除息的派息合计 —— 纯事实，已经落袋。
     manual  手工输入，通常是对未来的预估。

   对客户朋友给的 12 个数字逐一核对（数据来自东方财富分红明细）：
     · fy 口径 10/12 精确命中，含两个关键案例：
         海尔智家 1.1559 = 年报 0.8867（已过股东大会、尚未除息）+ 中期 0.2692
         格力电器 3.0000 = 年报 2.0000（尚未除息）+ 三季度 1.0000
     · 神火股份 1.4、云南白药 2.602 三个口径都对不上（FY2025 实为
       0.80 / 1.583），属于人为预估。

   为什么不用「滚动12个月 + 待实施」：格力会被算成 5.0
   （2024年报2.0 + 2025三季1.0 + 2025年报2.0），把一年半的分红
   塞进一个窗口，股息率虚高到 10% 以上。按财年归集才不会重复计数。

   用虚高的派息算股息率，正是股息陷阱的入口，所以三个口径必须
   同时可见，且偏差超阈值要报警。
   ============================================================ */

const DAY = 86400000;

/** 明确「不分配 / 已终止」的状态，其余只要没除息且有金额就算已公告待实施 */
const DEAD_PROGRESS = ['不分配', '不转增', '终止', '取消', '停止实施', '未通过'];

/**
 * 已公告但尚未除息。
 * 不去枚举「预案 / 董事会决议通过 / 股东大会决议通过 / 实施方案 …」——
 * 接口的措辞有多种变体（实测就有「股东大会决议通过」而非「股东大会通过」），
 * 白名单一漏就静默少算。改成：没有除息日 + 有金额 + 不在死亡状态里。
 */
const isPending = (r) => !r.exDate && r.dps > 0 && !DEAD_PROGRESS.some((p) => r.progress.includes(p));

function daysBetween(aIso, bMs) { return (bMs - Date.parse(aIso + 'T00:00:00Z')) / DAY; }

/* ------------------------------ 财年归集 ------------------------------ */

/**
 * 按报告期所属财年归集派息。
 * 取「最近一个已经有年报分红记录（已实施或已公告）的财年」——
 * 只有年报落地，这个财年的分红才算完整，否则会拿半年数据当全年用。
 */
function fiscalYearDividend(code) {
  const recs = (State.data.dividends[code] || []).filter((r) => r.dps > 0 && r.reportDate);
  if (!recs.length) return null;

  const byYear = new Map();
  for (const r of recs) {
    const y = +r.reportDate.slice(0, 4);
    if (!byYear.has(y)) byYear.set(y, { year: y, sum: 0, parts: [], hasAnnual: false });
    const g = byYear.get(y);
    g.sum += r.dps;
    g.parts.push({ period: r.reportDate.slice(5), dps: r.dps, pending: !r.exDate, exDate: r.exDate, progress: r.progress });
    if (r.reportDate.slice(5) === '12-31') g.hasAnnual = true;
  }

  const years = [...byYear.keys()].sort((a, b) => b - a);
  const y = years.find((yy) => byYear.get(yy).hasAnnual);
  if (y == null) return null;

  const g = byYear.get(y);
  g.parts.sort((a, b) => b.period.localeCompare(a.period));
  g.pendingSum = g.parts.filter((p) => p.pending).reduce((a, p) => a + p.dps, 0);
  return g;
}

/** 近 12 个月已除息派息合计 */
function ttmPaid(records, atMs = Date.now()) {
  let sum = 0;
  for (const r of records) {
    if (!r.exDate || !(r.dps > 0)) continue;
    const d = daysBetween(r.exDate, atMs);
    if (d >= 0 && d <= 365) sum += r.dps;
  }
  return sum;
}

/** 三口径 + 当前生效值 + 偏差判定 */
function dividendBases(code) {
  const recs = State.data.dividends[code] || [];
  const stock = findStock(code);
  /** 卡片上手输的，只针对这一只标的 */
  const override = getOverride(code, 'dps');
  /** 「手工」口径的值：手输优先，否则用管理页填的基准值 */
  const manual = override ?? stock?.dps ?? null;

  const fyGroup = fiscalYearDividend(code);
  const fy = fyGroup ? fyGroup.sum : null;
  const ttm = recs.length ? ttmPaid(recs) : null;

  const pick = { fy, ttm, manual }[State.basis];
  // 选中口径没数据时退回手工值，页面永远有可算的数
  const ok = Number.isFinite(pick) && pick > 0;
  let active = ok ? pick : (manual ?? null);
  let activeBasis = ok ? State.basis : 'manual';

  // 手输的覆盖值永远压过口径选择。
  //
  // 这是跟旁边那个「实时价」输入框对齐 —— priceOf() 里手工价一直是无条件
  // 优先的。两个框长在一起、写法一模一样，行为却不一样的话，用户输进去的
  // 数看起来就像被吞了：以前在「财年」口径下手输 0.5，框会自己跳回财年算出的
  // 0.241，股息率纹丝不动，却又冒出「M」标和「还原」按钮说手工值已生效。
  //
  // stock.dps 不在此列：那是管理页填的基准值，不是此刻的临时测算，
  // 只在选中「手工」口径时才生效。
  if (Number.isFinite(override) && override > 0) {
    active = override;
    activeBasis = 'manual';
  }

  // 以财年口径为基准判偏差 —— 它是接口能证实的、最接近投资者语义的口径
  let diverge = null;
  if (Number.isFinite(manual) && Number.isFinite(fy) && fy > 0) {
    const pct = ((manual - fy) / fy) * 100;
    if (Math.abs(pct) >= CFG.dpsDivergePct) diverge = { pct, manual, auto: fy };
  }

  return { fy, fyGroup, ttm, manual, override, active, activeBasis, diverge, records: recs };
}

/** 当前股息率（%） */
function currentYield(code) {
  const price = priceOf(code);
  const { active } = dividendBases(code);
  if (!price || !active) return null;
  return (active / price) * 100;
}

/** 某档股息率对应的目标买入价 */
function targetPrice(dps, tierPct) {
  if (!dps || !tierPct) return null;
  return dps / (tierPct / 100);
}

/**
 * 距下一档还要跌多少（%）。
 *
 * 「下一档」是比当前股息率高的那些档位里最低的一个 —— 也就是用户实际会
 * 等的那个价位。已经超过最高档时给 0（没有更高的可等了），股息率算不出来
 * 时给 null，二者不能混：0 是「已达最高」，null 是「不知道」。
 */
function gapToNextTier(code) {
  const y = currentYield(code);
  if (!Number.isFinite(y)) return null;
  const next = [...tiersOf(code)].sort((a, b) => a - b).find((tier) => tier > y);
  if (next == null) return 0;
  const price = priceOf(code);
  const target = targetPrice(dividendBases(code).active, next);
  if (!price || !target) return null;
  return ((price - target) / price) * 100;
}

/** 至少踩到最低一档 —— 界面上「已达标」筛选就是按这个口径 */
function meetsAnyTier(code) {
  const y = currentYield(code);
  if (!Number.isFinite(y)) return false;
  const tiers = tiersOf(code);
  return y >= Math.min(...tiers) - 1e-9;
}

/**
 * 税后股息率。
 *
 * 税率按市场取，不是全站一个开关：A 股按持股期限分档（0/10/20%，
 * 持满一年免征），港股通按注册地定档、持多久都一样。界面上那三个
 * 「持股期限」按钮对港股不起作用，照搬会给出一个偏高的税后收益。
 */
function afterTaxYield(grossPct, tierId = State.taxTier, code = null) {
  if (grossPct == null) return null;
  if (code && marketOf(code) === 'hk') return grossPct * (1 - HK_TAX_RATE);
  const tier = TAX_TIERS.find((x) => x.id === tierId) || TAX_TIERS[0];
  return grossPct * (1 - tier.rate);
}

/* ------------------------------ EPS TTM ------------------------------ */

/**
 * 季报是「年初至今累计」，不能直接当 TTM 用。
 * 拼接：TTM = 上一年年报 + 最新累计 − 去年同期累计
 * 若最新一期本身是年报，直接取用。
 */
/**
 * 把「年初至今累计」的某个字段折成 TTM。
 *
 * 东财这张表给的全是累计值：一季报是 Q1，半年报是 Q1+Q2 …… 直接拿来当
 * 全年会严重低估，拿上年年报冒充今年又忽略了本期变化。标准算法是
 * 「上年年报 + 本期累计 − 去年同期累计」，拼不齐时退回上年年报。
 *
 * 原来这段写死在 eps 上。每股经营现金流、扣非每股收益是同一种累计口径，
 * 必须走同一套换算 —— 各写一遍的下场是三个字段三种口径，而且只有一个
 * 有测试。参数化之后，epsTTM 既有的断言同时也在守着另外两个。
 */
function ttmOf(code, field) {
  const fin = (State.data.financials[code] || []).filter((f) => f.date && Number.isFinite(f[field]));
  if (!fin.length) return null;

  const latest = fin[0];
  const mmdd = latest.date.slice(5);
  if (mmdd === '12-31') return latest[field];

  const year = +latest.date.slice(0, 4);
  const lastAnnual = fin.find((f) => f.date === `${year - 1}-12-31`);
  const yearAgo = fin.find((f) => f.date === `${year - 1}-${mmdd}`);
  if (lastAnnual && yearAgo) return lastAnnual[field] + latest[field] - yearAgo[field];
  return lastAnnual ? lastAnnual[field] : latest[field];
}

function epsTTM(code) { return ttmOf(code, 'eps'); }

/** 派息率 DPR = 每股派息 / EPS(TTM)，超过 100% 不可持续 */
function payoutRatio(code) {
  const { active } = dividendBases(code);
  const eps = epsTTM(code);
  if (!active || !Number.isFinite(eps) || eps <= 0) return null;
  return (active / eps) * 100;
}

/**
 * 现金分红覆盖倍数 = 每股经营现金流(TTM) ÷ 每股派息。
 *
 * 派息率只回答「赚的够不够分」，这个数回答「手里的现金够不够分」——
 * 分红是拿现金发的，不是拿账面利润发的。两者可以差很远：应收账款堆出来
 * 的利润不能用来打款，而折旧摊销压低了利润却不花现金。
 *
 * 低于 1 意味着这一年的派息不是本期经营挣出来的，得动用存量现金、
 * 卖资产或者借钱。偶尔一年可以（大额资本开支年份很常见），连续低于 1
 * 才是真问题 —— 所以这里只给数，判定交给红旗那一层。
 */
function cashCoverage(code) {
  const { active } = dividendBases(code);
  const ocf = ttmOf(code, 'ocfps');
  if (!Number.isFinite(active) || active <= 0 || !Number.isFinite(ocf)) return null;
  return ocf / active;
}

/**
 * 利润含金量 = 扣非每股收益(TTM) ÷ 每股收益(TTM) × 100%。
 *
 * 差额是卖资产、政府补贴、公允价值变动这类一次性收益。它们不会每年都来，
 * 靠它们撑起来的高股息正是股息陷阱最常见的入口：今年 EPS 好看、派息率
 * 也不高，明年一次性收益没了，分红就得砍。
 *
 * 扣非可能为负（主业亏损、全靠补贴），此时返回负数而不是 null ——
 * 那种情况恰恰最该被看见。
 */
function profitQuality(code) {
  const eps = ttmOf(code, 'eps');
  const deduct = ttmOf(code, 'deductEps');
  if (!Number.isFinite(eps) || eps <= 0 || !Number.isFinite(deduct)) return null;
  return (deduct / eps) * 100;
}

/* ------------------------------ 分红连续性 ------------------------------ */

/** 按财年看连续派息年数（用报告期而非除息日，跨年除息不会算错） */
function consecutiveDividendYears(code) {
  const recs = State.data.dividends[code] || [];
  const years = new Set();
  for (const r of recs) if (r.dps > 0 && r.reportDate) years.add(+r.reportDate.slice(0, 4));
  if (!years.size) return 0;
  let y = Math.max(...years);
  let n = 0;
  while (years.has(y)) { n++; y--; }
  return n;
}

/** 近 5 个完整财年是否有断档 */
function hasDividendGap(code) {
  const recs = State.data.dividends[code] || [];
  const years = new Set(recs.filter((r) => r.dps > 0 && r.reportDate).map((r) => +r.reportDate.slice(0, 4)));
  if (!years.size) return true;
  const end = new Date().getUTCFullYear() - 1;
  for (let y = end - 4; y <= end; y++) if (!years.has(y)) return true;
  return false;
}

/** 下一次除息：已公告未除息的方案里最早公告的一个 */
function nextExDividend(code) {
  const pend = (State.data.dividends[code] || []).filter(isPending);
  if (!pend.length) return null;
  pend.sort((a, b) => (a.noticeDate || '').localeCompare(b.noticeDate || ''));
  const r = pend[0];
  return { dps: r.dps, progress: r.progress, profile: r.profile, reportDate: r.reportDate, noticeDate: r.noticeDate };
}

/* ------------------------------ 股息率历史分位 ------------------------------ */

/**
 * 还原真实的历史股息率序列：对每根周 K，取「该时点所属财年之前最近一个
 * 完整财年的派息」除以当时收盘价。比用当期派息去套历史股价准确得多——
 * 派息本身逐年变化。
 */
function historicalYieldSeries(code) {
  const bars = State.data.klines[code]?.week;
  const recs = State.data.dividends[code];
  if (!bars?.length || !recs?.length) return null;

  // 按财年汇总派息，并记下该财年分红「可被市场知晓」的时点（最早公告日）
  const fyMap = new Map();
  for (const r of recs) {
    if (!(r.dps > 0) || !r.reportDate) continue;
    const y = +r.reportDate.slice(0, 4);
    if (!fyMap.has(y)) fyMap.set(y, { sum: 0, knownMs: Infinity });
    const g = fyMap.get(y);
    g.sum += r.dps;
    const known = r.noticeDate || r.exDate;
    if (known) g.knownMs = Math.min(g.knownMs, Date.parse(known + 'T00:00:00Z'));
  }
  const fys = [...fyMap.entries()].sort((a, b) => a[0] - b[0]);
  if (!fys.length) return null;

  const out = [];
  for (const b of bars) {
    const ms = Date.parse(b.date + 'T00:00:00Z');
    if (!Number.isFinite(ms) || !(b.close > 0)) continue;
    // 取当时已经公告过的最近一个财年派息
    let dps = null;
    for (const [, g] of fys) if (g.knownMs <= ms) dps = g.sum;
    if (dps > 0) out.push({ date: b.date, yield: (dps / b.close) * 100 });
  }
  // 少于两年样本谈分位没有意义
  return out.length >= 60 ? out : null;
}

/** 当前股息率在历史序列中的分位（0–100，越高=相对自身历史越便宜） */
function yieldPercentile(code) {
  const series = historicalYieldSeries(code);
  const now = currentYield(code);
  if (!series || now == null) return null;
  return percentileOf(series.map((p) => p.yield), now);
}

/** 股息-国债利差（百分点） */
function yieldSpread(code) {
  const y = currentYield(code);
  return y == null ? null : y - State.bondYield;
}
