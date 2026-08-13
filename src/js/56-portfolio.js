/* ============================================================
   持仓与组合口径
   ------------------------------------------------------------
   自选股可以只是「观察名单」，也可以是「真实持仓」，区别只在于
   有没有录入股数：

     一只都没录 → 等权口径。组合股息率 = 各标的股息率的算术平均。
                  没有仓位信息时，这是唯一诚实的说法。
     录了至少一只 → 持仓口径。按市值加权，并且能算出真实的年度
                  股息收入、浮动盈亏、成本股息率。

   两种口径的数字含义完全不同 —— 等权平均里，1 万块的仓位和 100 万
   的仓位一样重。所以界面上必须标明当前是哪一种，绝不能让用户把
   等权平均误当成自己的实际收益率。

   「没录入」和「持有 0 股」是两回事：前者 shares 为 null，后者是 0。
   已清仓但仍想继续观察的标的属于后者，不计入持仓统计。
   ============================================================ */

/** 取正数字段，非正数或非法值一律当作「没录」 */
const posNum = (v) => (Number.isFinite(v) && v > 0 ? v : null);

/**
 * 单只标的的持仓快照；没录股数（或录了 0）返回 null。
 * 价格、成本、派息任一缺失时，对应的派生字段单独为 null，
 * 不会把整个快照作废 —— 只录了股数没录成本也是常见用法。
 */
function positionOf(code) {
  const stock = findStock(code);
  const shares = posNum(stock?.shares);
  if (shares == null) return null;

  const price = posNum(priceOf(code));
  const cost = posNum(stock.cost);
  const dps = posNum(dividendBases(code).active);
  const q = State.data.quotes[code];

  const value = price != null ? shares * price : null;
  const costValue = cost != null ? shares * cost : null;

  return {
    code, shares, cost, price, dps,
    /** 这只票的钱是什么币 —— 港股是港币，加总时不能跟人民币混 */
    currency: currencyOf(code),
    value,
    costValue,
    annualDividend: dps != null ? shares * dps : null,
    pnl: value != null && costValue != null ? value - costValue : null,
    pnlPct: value != null && costValue != null ? ((value - costValue) / costValue) * 100 : null,
    /**
     * 成本股息率：按买入成本算的股息率，而不是按现价。
     * 持有越久、成本越低，这个数越高 —— 它才是持有者实际拿到的
     * 回报率，跟「当前股息率」是两个东西，不能混着看。
     */
    yieldOnCost: cost != null && dps != null ? (dps / cost) * 100 : null,
    /** 今日盈亏用「每股涨跌额 × 股数」，比拿涨跌幅反推少一次精度损失 */
    todayPnl: Number.isFinite(q?.change) ? shares * q.change : null,
  };
}

/** 组合里有没有任何一只录了实际持仓 */
function hasPositions() {
  return State.watchlist.some((s) => posNum(s.shares) != null);
}

/** 求和；一个有效项都没有时返回 null，而不是 0 —— 0 会被误读成「真的是零」 */
function sumOf(list, pick) {
  let acc = 0, n = 0;
  for (const x of list) {
    const v = pick(x);
    if (Number.isFinite(v)) { acc += v; n++; }
  }
  return n ? acc : null;
}

/**
 * 组合汇总。等权口径的字段永远会算（持仓口径下留作对照），
 * 持仓口径的字段在没录股数时全为 null。
 */
function portfolioStats() {
  const list = State.watchlist;

  /* —— 等权口径 —— */
  const yields = [], chgs = [], scores = [];
  let metCount = 0;
  for (const s of list) {
    const y = currentYield(s.code);
    if (Number.isFinite(y)) yields.push(y);
    const q = State.data.quotes[s.code];
    if (Number.isFinite(q?.changePct)) chgs.push(q.changePct);
    const sc = scoreOf(s.code).total;
    if (Number.isFinite(sc)) scores.push(sc);
    // 达标 = 已经到了最低档位（最容易达成的那档）
    const tiers = tiersOf(s.code);
    if (Number.isFinite(y) && y >= tiers[tiers.length - 1]) metCount++;
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

  /* —— 持仓口径 —— */
  const positions = [];
  for (const s of list) {
    const p = positionOf(s.code);
    if (p) positions.push(p);
  }

  /**
   * 金额只加同一种币。
   *
   * 接入港股之后，一个组合里可能同时躺着人民币计价和港币计价的仓位，
   * 把它们直接相加会得到一个不存在的数字 —— 而且看不出来，因为两边
   * 都是「几万」这个量级。这里宁可少算也不混算：非本币的仓位不进金额
   * 汇总，但会计数，界面上必须说出来「有 N 只没算进去」。
   *
   * 比例类字段不受影响：股息率、涨跌幅、分位都是百分数，与币种无关。
   */
  const inBase = positions.filter((p) => p.currency === BASE_CCY);
  const foreign = positions.filter((p) => p.currency !== BASE_CCY);

  const totalValue = sumOf(inBase, (p) => p.value);
  const totalCost = sumOf(inBase, (p) => p.costValue);
  const annualDividend = sumOf(inBase, (p) => p.annualDividend);
  const todayPnl = sumOf(inBase, (p) => p.todayPnl);

  // 仓位占比：只有拿到市值的标的才算得出，缺价的留 null。
  // 非本币的仓位没有分母可依，一并留 null，不给一个假的百分比
  if (totalValue) for (const p of inBase) {
    p.weight = p.value != null ? (p.value / totalValue) * 100 : null;
  }

  const pnl = totalValue != null && totalCost != null ? totalValue - totalCost : null;

  return {
    mode: positions.length ? 'position' : 'equal',
    count: list.length,
    /** 录了持仓的标的数 */
    covered: positions.length,
    /** 持仓里拿到了实时价的标的数；小于 covered 说明部分行情缺失，金额是不全的 */
    priced: inBase.filter((p) => p.value != null).length,
    /** 因为币种不同而没能计入金额的标的数（目前只有港股） */
    foreignCount: foreign.length,

    // 等权口径
    avgYield: avg(yields),
    avgChg: avg(chgs),
    avgScore: avg(scores),
    metCount,

    // 持仓口径
    positions,
    totalValue,
    totalCost,
    pnl,
    pnlPct: pnl != null && totalCost ? (pnl / totalCost) * 100 : null,
    todayPnl,
    todayPnlPct: todayPnl != null && totalValue ? (todayPnl / (totalValue - todayPnl)) * 100 : null,
    annualDividend,
    // afterTaxYield 本质是乘 (1 − 税率)，对「率」和「金额」同样成立
    annualDividendAfterTax: annualDividend != null ? afterTaxYield(annualDividend) : null,
    /** 市值加权股息率 —— 等价于按仓位加权的各标的股息率平均 */
    weightedYield: annualDividend != null && totalValue ? (annualDividend / totalValue) * 100 : null,
    /** 组合成本股息率 */
    yieldOnCost: annualDividend != null && totalCost ? (annualDividend / totalCost) * 100 : null,
  };
}
