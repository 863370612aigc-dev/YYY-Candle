/* ============================================================
   五维评分 + 股息陷阱红旗 + 分批建仓阶梯
   ------------------------------------------------------------
   评分是「相对自身历史与同类阈值的位置」，不是预测。
   红旗独立于评分单列 —— 一个 85 分的高股息标的如果分红超出盈利，
   分数再高也要先看到警告。
   ============================================================ */

/** 线性映射到 0–100 并截断 */
function scoreLinear(v, lo, hi) {
  if (!Number.isFinite(v)) return null;
  return clamp(((v - lo) / (hi - lo)) * 100, 0, 100);
}

/** 把若干 (分值, 权重) 折算成 0–100；全为空则返回 null */
/**
 * 加权平均，缺失项跳过 —— 但**证据不够就不给分**。
 *
 * 原来的写法是「有几项算几项，权重重新归一化」。这在数据齐全时没问题，
 * 缺一大半时就会造出一个假的高分：实测港股建设银行的质量维度得了满分 100，
 * 而它一条财报都没有 —— ROE、净利同比、营收同比、派息率四项全缺，只剩
 * 「连续分红 21 年」这个 10% 权重的子项，归一化之后被放大成了整维的满分。
 *
 * 同一个坑这个项目踩过第二次了（见 90-app.js refreshFundamentals 的注释：
 * 财报超时导致质量维缺失，总分虚高 58 → 69）。区别只是上次表现为「维度没了」，
 * 这次表现为「维度信心十足地给了 100」，后者更危险。
 *
 * 所以要求至少 minWeight 比例的权重在场，否则宁可返回 null（界面显示「缺」）。
 * 阈值取一半：多数证据必须到齐，这一维的分数才代表得了这一维。
 * 实测 12 只 A 股每一维的证据都是 100%，这条约束一分不动它们。
 */
function blend(parts, { minWeight = 0.5 } = {}) {
  let sum = 0, wsum = 0, total = 0;
  for (const [s, w] of parts) {
    total += w;
    if (!Number.isFinite(s)) continue;
    sum += s * w; wsum += w;
  }
  if (!wsum || !total || wsum / total < minWeight) return null;
  return sum / wsum;
}

/* ------------------------------ 各维度 ------------------------------ */

/** 股息面：绝对股息率 + 历史分位 + 相对国债的利差 */
function scoreDividend(code) {
  const y = currentYield(code);
  const pct = yieldPercentile(code);
  const spread = yieldSpread(code);
  return blend([
    // 3% 起步、7% 满分：A股高股息标的的常见区间
    [scoreLinear(y, 3, 7), 45],
    [pct, 35],
    // 相对十年国债多赚 0～4 个百分点
    [scoreLinear(spread, 0, 4), 20],
  ]);
}

/** 估值面：PE / PB 分位越低越好，所以取反 */
function scoreValuation(code) {
  const v = valuationSnapshot(code);
  const inv = (p) => (Number.isFinite(p) ? 100 - p : null);
  return blend([
    [inv(v.pePct), 50],
    [inv(v.pbPct), 50],
  ]);
}

/** 质量面：ROE、盈利增速、派息可持续性、分红连续性 */
function scoreQuality(code) {
  const fin = State.data.financials[code] || [];
  const latest = fin[0];
  const roeAnnualized = annualizedRoe(code);
  const dpr = payoutRatio(code);
  const years = consecutiveDividendYears(code);

  // 派息率：50–70% 是健康区间；过低说明不舍得分，过高不可持续
  let dprScore = null;
  if (Number.isFinite(dpr)) {
    if (dpr <= 0) dprScore = 0;
    else if (dpr < 30) dprScore = 45 + (dpr / 30) * 25;
    else if (dpr <= 70) dprScore = 100;
    else if (dpr <= 100) dprScore = 100 - ((dpr - 70) / 30) * 45;
    else dprScore = clamp(55 - (dpr - 100) / 2, 0, 55);
  }

  return blend([
    [scoreLinear(roeAnnualized, 4, 20), 30],
    [scoreLinear(latest?.profitYoY, -20, 25), 25],
    [scoreLinear(latest?.revYoY, -10, 20), 15],
    [dprScore, 20],
    [scoreLinear(years, 1, 8), 10],
  ]);
}

/**
 * ROE（TTM 口径）= EPS(TTM) / 每股净资产。
 *
 * 不用「季报累计 ROE × 折算倍数」的做法：那等于假设四个季度赚得一样多，
 * 对季节性明显的生意会严重高估 —— 伊利一季度是旺季，Q1 的 ROE ×4
 * 会算出 37% 这种离谱数字。用 EPS(TTM)/BPS 天然覆盖完整四个季度。
 */
function annualizedRoe(code) {
  const eps = epsTTM(code);
  const fin = State.data.financials[code] || [];
  const bps = fin.find((f) => Number.isFinite(f.bps))?.bps;
  if (!Number.isFinite(eps) || !Number.isFinite(bps) || bps <= 0) {
    // 拿不到 BPS 时退回年报 ROE（年报本身就是全年口径，无需折算）
    const annual = fin.find((f) => f.date?.endsWith('12-31') && Number.isFinite(f.roe));
    return annual ? annual.roe : null;
  }
  return (eps / bps) * 100;
}

/** 技术面：位置低、结构不坏、指标不过热 */
function scoreTechnical(code) {
  const tech = techOf(code);
  if (!tech) return null;

  // 52 周位置：越低越有性价比，但跌到 0 附近往往是趋势破坏，给个折返
  let posScore = null;
  if (Number.isFinite(tech.pos52)) {
    posScore = tech.pos52 <= 15 ? 60 + tech.pos52 * (40 / 15) : clamp(100 - (tech.pos52 - 15) * (100 / 85), 0, 100);
  }

  // RSI：超卖给高分，超买扣分
  let rsiScore = null;
  if (Number.isFinite(tech.rsi)) {
    rsiScore = tech.rsi <= 30 ? 100 : tech.rsi >= 70 ? 15 : 100 - ((tech.rsi - 30) / 40) * 85;
  }

  const stackScore = tech.bullStack ? 80 : tech.bearStack ? 30 : 60;
  const macdScore = Number.isFinite(tech.macd.hist) ? (tech.macd.hist > 0 ? 72 : 42) : null;

  return blend([
    [posScore, 40],
    [rsiScore, 25],
    [stackScore, 20],
    [macdScore, 15],
  ]);
}

/** 动量：中期趋势与量能 */
function scoreMomentum(code) {
  const tech = techOf(code);
  if (!tech) return null;
  return blend([
    [scoreLinear(tech.ret.d20, -15, 15), 40],
    [scoreLinear(tech.ret.d60, -25, 25), 35],
    // 量能温和放大最好；过度放量常是情绪高点
    [Number.isFinite(tech.volSurge)
      ? (tech.volSurge <= 1 ? 45 + tech.volSurge * 25 : clamp(100 - (tech.volSurge - 1) * 35, 20, 100))
      : null, 25],
  ]);
}

/** 技术面缓存：K 线不变就不重算 */
const techCache = new Map();
function techOf(code) {
  const bars = State.data.klines[code]?.day;
  if (!bars?.length) return null;
  const key = code + ':' + bars.length + ':' + bars[bars.length - 1].date + ':' + bars[bars.length - 1].close;
  if (techCache.has(key)) return techCache.get(key);
  const v = computeTechnicals(bars);
  techCache.clear();          // 只留当前一份，避免长会话内存膨胀
  techCache.set(key, v);
  return v;
}

/* ------------------------------ 汇总 ------------------------------ */

function scoreOf(code) {
  const dims = [
    { id: 'dividend',  label: t('score.dividend'),  score: scoreDividend(code),  weight: SCORE_WEIGHTS.dividend },
    { id: 'valuation', label: t('score.valuation'), score: scoreValuation(code), weight: SCORE_WEIGHTS.valuation },
    { id: 'quality',   label: t('score.quality'),   score: scoreQuality(code),   weight: SCORE_WEIGHTS.quality },
    { id: 'technical', label: t('score.technical'), score: scoreTechnical(code), weight: SCORE_WEIGHTS.technical },
    { id: 'momentum',  label: t('score.momentum'),  score: scoreMomentum(code),  weight: SCORE_WEIGHTS.momentum },
  ];
  const total = blend(dims.map((d) => [d.score, d.weight]));
  const covered = dims.filter((d) => Number.isFinite(d.score)).length;
  return { dims, total, covered, flags: redFlags(code) };
}

/** 评分 → 一句话结论 */
function scoreVerdict(total, flags) {
  if (!Number.isFinite(total)) return { key: 'verdict.na', cls: '' };
  const severe = flags.some((f) => f.level === 'critical');
  if (severe) return { key: 'verdict.trap', cls: 'badge-critical' };
  if (total >= 75) return { key: 'verdict.strong', cls: 'badge-good' };
  if (total >= 60) return { key: 'verdict.ok', cls: 'badge-good' };
  if (total >= 45) return { key: 'verdict.watch', cls: 'badge-warning' };
  return { key: 'verdict.avoid', cls: 'badge-serious' };
}

/* ------------------------------ 股息陷阱红旗 ------------------------------ */

/**
 * 红旗是「会让高股息变成亏钱」的具体形态，独立于评分展示。
 * 每条都给出可核对的数值，而不是笼统的风险提示。
 */
function redFlags(code) {
  const out = [];
  const fin = State.data.financials[code] || [];
  const latest = fin[0];
  const dpr = payoutRatio(code);
  const y = currentYield(code);
  const tech = techOf(code);

  if (Number.isFinite(dpr) && dpr > 100) {
    out.push({ level: 'critical', key: 'flag.dprOver', vars: { v: fmtPct(dpr, 0) } });
  }
  if (Number.isFinite(latest?.profitYoY) && latest.profitYoY < -20 && Number.isFinite(y) && y > 5) {
    out.push({ level: 'critical', key: 'flag.trap', vars: { p: fmtPctSigned(latest.profitYoY, 0), y: fmtPct(y, 2) } });
  } else if (Number.isFinite(latest?.profitYoY) && latest.profitYoY < -20) {
    out.push({ level: 'warning', key: 'flag.profitDrop', vars: { p: fmtPctSigned(latest.profitYoY, 0) } });
  }
  if (hasDividendGap(code)) {
    out.push({ level: 'warning', key: 'flag.gap', vars: {} });
  }
  if (tech && Number.isFinite(tech.ret.d250) && tech.ret.d250 < -30) {
    out.push({ level: 'serious', key: 'flag.passive', vars: { p: fmtPctSigned(tech.ret.d250, 0) } });
  }
  const bases = dividendBases(code);
  if (bases.diverge && bases.diverge.pct > 0) {
    out.push({ level: 'warning', key: 'flag.overEstimate', vars: { pct: fmtSigned(bases.diverge.pct, 0) } });
  }
  const roe = annualizedRoe(code);
  if (Number.isFinite(roe) && roe < 5) {
    out.push({ level: 'serious', key: 'flag.lowRoe', vars: { v: fmtPct(roe, 1) } });
  }

  /**
   * 现金覆盖不足：这一年的派息不是本期经营挣出来的。
   *
   * 派息率（上面那条 dprOver）只看利润，看不见这一层 —— 利润里塞满应收账款
   * 时，派息率可以很好看，账上却没有钱可打。1.0 倍是「刚好够」，所以门槛
   * 定在 1.0；资本开支大的年份偶尔低于 1 是正常的，因此级别给 serious
   * 而不是 critical，让它排在「派息率超 100%」后面。
   */
  const cov = cashCoverage(code);
  if (Number.isFinite(cov) && cov < 1) {
    out.push({ level: 'serious', key: 'flag.cashShort', vars: { v: fmt(cov, 2) } });
  }

  /**
   * 利润含金量低：高股息是靠一次性收益撑起来的。
   *
   * 扣非为负单列 —— 那是「主业其实在亏，全靠补贴和卖资产」，
   * 和「主业赚钱、只是掺了点一次性收益」不是一个量级的问题。
   * 70% 这条线不是行业标准，是个提醒阈值：三成以上利润来自非经常性
   * 损益时，值得回头看一眼那笔钱是什么。
   */
  const pq = profitQuality(code);
  if (Number.isFinite(pq) && pq < 0) {
    out.push({ level: 'critical', key: 'flag.deductNeg', vars: { v: fmtPct(pq, 0) } });
  } else if (Number.isFinite(pq) && pq < 70) {
    out.push({ level: 'warning', key: 'flag.lowQuality', vars: { v: fmtPct(pq, 0) } });
  }
  return out;
}

/* ------------------------------ 分红可持续性体检 ------------------------------ */

/**
 * 五项独立检查，回答一个问题：**这笔分红目前靠什么撑着**。
 *
 * 这是解读层，不是预测层。全站的立场是「评分是位置，不是预测」，所以这里
 * 只陈述现在的位置，每一项都带着那个可核对的数字 —— 用户能在同一页上
 * 自己验证每一条结论是从哪个数来的。措辞一律用「目前」，不出现「将会」。
 *
 * 两条设计纪律：
 *
 * 1. **一票否决，不投票平均。** 现金覆盖不足、或扣非为负，这两条直接判
 *    fragile，不许被另外四项「通过」投票盖过去。这不是我发明的，是全站
 *    既有原则的延续：红旗独立于评分单列，就是为了不让单一数字把风险
 *    平均掉。一个「四项通过、但分红的钱不是挣来的」标的，不该显示成
 *    「只是有点需要盯」。
 *
 * 2. **能跑的检查不到三项就不下判断。** 返回 unknown 而不是拿两项硬凑
 *    一个结论 —— 跟估值分位那边「样本不足 60 个点直接返回 null，
 *    宁可不画」是同一条纪律。港股与次新股经常只能跑一两项。
 */
const SAFETY_MIN_CHECKS = 3;

function dividendSafety(code) {
  const cov = cashCoverage(code);
  const dpr = payoutRatio(code);
  const pq = profitQuality(code);
  const years = consecutiveDividendYears(code);
  const gap = hasDividendGap(code);
  const yoy = (State.data.financials[code] || [])[0]?.profitYoY;

  // ok === null 表示「这一项没有数据、跑不了」，与「跑了但没通过」严格区分
  const checks = [
    { id: 'cash', key: 'safe.cash',
      ok: Number.isFinite(cov) ? cov >= 1 : null,
      vars: { v: Number.isFinite(cov) ? `${fmt(cov, 2)}×` : dash } },
    { id: 'payout', key: 'safe.payout',
      ok: Number.isFinite(dpr) ? dpr <= 80 : null,
      vars: { v: fmtPct(dpr, 0) } },
    { id: 'quality', key: 'safe.quality',
      ok: Number.isFinite(pq) ? pq >= 70 : null,
      vars: { v: fmtPct(pq, 0) } },
    // 文案必须随实际情况变。写死成「连续分红 N 年且未断档」的下场是：
    // 因断档而判否时，界面出现一个 ✗ 配一句肯定句，自相矛盾。
    // 每一行都只陈述事实，判定交给前面那个 ✓/✗ 符号。
    { id: 'streak', key: gap ? 'safe.streakGap' : 'safe.streak',
      ok: years > 0 ? (years >= 3 && !gap) : null,
      vars: { v: years } },
    { id: 'trend', key: 'safe.trend',
      ok: Number.isFinite(yoy) ? yoy > -20 : null,
      vars: { v: fmtPctSigned(yoy, 0) } },
  ];

  const ran = checks.filter((c) => c.ok !== null);
  const passed = ran.filter((c) => c.ok).length;
  const base = { checks, passed, ran: ran.length };

  if (ran.length < SAFETY_MIN_CHECKS) return { ...base, level: 'unknown' };

  const veto = (Number.isFinite(cov) && cov < 1) || (Number.isFinite(pq) && pq < 0);
  if (veto) return { ...base, level: 'fragile' };
  if (passed === ran.length) return { ...base, level: 'solid' };
  /**
   * 非否决情形下，过半即 watch，不轻易说「靠不住」。
   *
   * 「分红根本没被挣出来」这两种硬伤已经由上面的一票否决兜住了；剩下三项
   * （派息率、连续性、盈利趋势）说的是「有没有需要盯的地方」，不是
   * 「这笔钱发不出来」。国电电力就是实例：现金覆盖 11.28×、派息率 64%、
   * 扣非占比 101% 全过，只因历史断过档 + 净利同比 −23% 而丢两项 ——
   * 把它说成「目前靠不住」是过度断言，"有需要盯的地方"才对得上证据。
   */
  if (passed * 2 >= ran.length) return { ...base, level: 'watch' };
  return { ...base, level: 'fragile' };
}

/* ------------------------------ 分批建仓阶梯 ------------------------------ */

/**
 * 按目标股息率档位算出各批次的买入价与仓位。
 * 档位越高（股价越低）投入越重 —— 这是分批建仓的基本纪律：
 * 不在最贵的地方下最重的注。
 */
function buildLadder(code) {
  const { active: dps } = dividendBases(code);
  const price = priceOf(code);
  if (!dps || !price) return null;

  const steps = State.ladder
    .slice()
    .sort((a, b) => a.tier - b.tier)
    .map((s) => {
      const tp = targetPrice(dps, s.tier);
      return {
        tier: s.tier,
        weight: s.weight,
        price: tp,
        reached: price <= tp,
        dropNeeded: tp < price ? ((price - tp) / price) * 100 : 0,
      };
    })
    .sort((a, b) => b.tier - a.tier);   // 展示上从高档位（低价）到低档位

  const totalW = steps.reduce((a, s) => a + s.weight, 0) || 1;
  const filled = steps.filter((s) => s.reached).reduce((a, s) => a + s.weight, 0);

  // 加权平均成本（假设全部档位都成交）
  const avgCost = steps.reduce((a, s) => a + s.price * s.weight, 0) / totalW;

  return { steps, totalW, filledPct: (filled / totalW) * 100, avgCost, avgYield: (dps / avgCost) * 100 };
}
