/* ============================================================
   分红日程：未来大概什么时候、能收到多少
   ------------------------------------------------------------
   股息投资者每天问两个问题，而这两个问题现在都答不上来：
     「下一笔什么时候到？」
     「未来一年每个月能收多少？」

   数据其实全在手上，但有一个硬约束，是实测出来的：

   **待实施的分红方案没有除息日。** 实测 12 只票 334 条记录，待实施的
   只有 2 条（格力 2.0、海尔 0.8915），两条都只有报告期和公告日；
   而**除息日在未来的记录，一条都没有**。所以「按确定日期排日历」
   排出来是一张空页 —— 这个功能只能建在历史规律上。

   规律靠不靠得住也量过（2020 年起，同一报告期的历年除息月份）：
       伊利 12-31   6,6,6,6,6,6,6      跨度 0
       招行 12-31   7,7,7,7,7,7,7      跨度 0
       平安 12-31   6,6,7,6,6,4,5      跨度 3
       格力 06-30   5,2,4,11           跨度 9  ← 这种就是没规律
     16 组里 10 组跨度 ≤1 个月。

   所以这里只排到**月**，不排到日：历史说「7 月上下浮动一个月」时，
   给出「2026-07-15」是假精确 —— 对排现金流也没有额外用处。
   跨度大的单独标出来，让用户知道哪几条只能当参考。
   ============================================================ */

/** 推算窗口内每个报告期最多看几年的历史 —— 太久远的除息节奏参考价值下降 */
const SCHEDULE_LOOKBACK_YEARS = 6;

const monthIndex = (iso) => +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1);
const monthKey = (idx) => `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;

/**
 * 「现在」是哪个月，按北京时间算。
 * 不用 UTC：月末最后一天的晚上，UTC 还停在上个月，日历会整体错一格。
 * 这里不调 beijingNow()（它在数据层），免得日程引擎凭空多一个依赖。
 */
const currentMonthIdx = (atMs) => monthIndex(new Date(atMs + 8 * 3600000).toISOString().slice(0, 10));

/**
 * 从报告期末到除息日隔了几个月。
 *
 * 用「间隔」而不是「除息月份」，是为了自动兼容跨年：年报（12-31）的除息
 * 发生在次年 7 月，间隔就是 7；中期（06-30）的除息发生在当年 10 月，
 * 间隔是 4。两者用同一个数表达，不必再判断「这次是不是跨年了」。
 */
function exOffsetMonths(reportDate, exDate) {
  return monthIndex(exDate) - monthIndex(reportDate);
}

const median = (nums) => {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * 一只标的的分红日程。
 *
 * @returns [{ monthIdx, month, dps, currency, period, status, spread, confidence, fiscalYear }]
 *   status      pending  已公告待除息 —— 钱是确定的，只有日期要推
 *               projected 完全按历史节奏推算
 *   confidence  high    历史除息月份跨度 ≤1
 *               medium  跨度 2~3
 *               low     跨度更大，或样本不足两年
 */
function dividendSchedule(code, { months = 12, atMs = Date.now() } = {}) {
  const recs = (State.data.dividends[code] || []).filter((r) => r.dps > 0 && r.reportDate);
  if (!recs.length) return [];

  const nowIdx = currentMonthIdx(atMs);
  const cutYear = Math.floor(nowIdx / 12) - SCHEDULE_LOOKBACK_YEARS;

  /* —— 按报告期（mm-dd）分组：每个报告期是一次会重复发生的派息场合 —— */
  const groups = new Map();
  for (const r of recs) {
    const period = r.reportDate.slice(5);
    const g = groups.get(period) || { period, offsets: [], byYear: new Map() };
    const year = +r.reportDate.slice(0, 4);
    g.byYear.set(year, r);
    if (r.exDate && year >= cutYear) g.offsets.push(exOffsetMonths(r.reportDate, r.exDate));
    groups.set(period, g);
  }

  const out = [];
  for (const g of groups.values()) {
    if (!g.offsets.length) continue;              // 从没除过息，推不出节奏
    const offset = Math.round(median(g.offsets));
    const spread = Math.max(...g.offsets) - Math.min(...g.offsets);
    const confidence = g.offsets.length < 2 ? 'low'
      : spread <= 1 ? 'high'
      : spread <= 3 ? 'medium' : 'low';

    const years = [...g.byYear.keys()].sort((a, b) => b - a);
    const latestYear = years[0];
    const latest = g.byYear.get(latestYear);

    // 最近一期还没除息 → 那笔钱是确定的，只是日期要推
    const candidates = [];
    if (latest && !latest.exDate) {
      candidates.push({ year: latestYear, dps: latest.dps, currency: latest.currency, status: 'pending' });
    }
    // 再把下一个财年排进来：最近一期若已除息，用户关心的就是下一次。
    // 金额沿用最近一期 —— 这是此刻可得的最佳估计，不假装知道公司会不会加派
    candidates.push({
      year: latestYear + 1, dps: latest.dps, currency: latest.currency, status: 'projected',
    });

    for (const c of candidates) {
      const periodEnd = `${c.year}-${g.period}`;
      const idx = monthIndex(periodEnd) + offset;
      // 已经过去的月份不排；超出窗口的也不排
      if (idx < nowIdx || idx > nowIdx + months) continue;
      out.push({
        code,
        monthIdx: idx,
        month: monthKey(idx),
        dps: c.dps,
        currency: c.currency || currencyOf(code),
        period: g.period,
        fiscalYear: c.year,
        status: c.status,
        spread,
        confidence,
      });
    }
  }

  // 同一个月可能撞上两笔（例如年报与中期挨得近），保持时间顺序
  return out.sort((a, b) => a.monthIdx - b.monthIdx);
}

/** 自选股全部标的的日程，按月归集 */
function scheduleByMonth({ months = 12, atMs = Date.now() } = {}) {
  const nowIdx = currentMonthIdx(atMs);
  const buckets = new Map();
  for (let i = 0; i <= months; i++) {
    const idx = nowIdx + i;
    buckets.set(idx, { monthIdx: idx, month: monthKey(idx), events: [], income: 0, incomeAfterTax: 0, foreign: 0 });
  }

  for (const stock of State.watchlist) {
    for (const ev of dividendSchedule(stock.code, { months, atMs })) {
      const b = buckets.get(ev.monthIdx);
      if (!b) continue;
      const shares = posNum(stock.shares);
      const money = shares != null ? shares * ev.dps : null;
      // 金额只加本币。港币仓位单独计数 —— 跟组合汇总同一个规矩，
      // 把港币和人民币加在一起会得到一个不存在的数字（见 56-portfolio.js）
      if (money != null) {
        if (ev.currency === BASE_CCY) {
          b.income += money;
          b.incomeAfterTax += afterTaxYield(money, State.taxTier, ev.code);
        } else {
          b.foreign += 1;
        }
      }
      b.events.push({ ...ev, stock, shares, money });
    }
  }
  return [...buckets.values()];
}

/** 未来 N 个月的税前股息收入合计（仅本币、仅已录持仓的标的） */
function scheduleIncomeTotal(list) {
  return list.reduce((sum, b) => sum + b.income, 0);
}
