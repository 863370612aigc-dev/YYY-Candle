/* ============================================================
   技术指标与统计工具
   所有指标从 K 线自行计算，不依赖行情接口的不可靠尾部字段。
   ============================================================ */

/** 简单移动平均。不足周期处返回 null，保持与输入等长。 */
function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** 指数移动平均。首值以第一个数据点起步（与主流行情软件一致）。 */
function ema(values, period) {
  const out = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    prev = prev === null ? values[i] : values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** MACD(12,26,9)：DIF / DEA / 柱（柱为 2×(DIF−DEA)，与国内软件口径一致） */
function macd(closes, fast = 12, slow = 26, signal = 9) {
  const ef = ema(closes, fast);
  const es = ema(closes, slow);
  const dif = closes.map((_, i) => (ef[i] == null || es[i] == null ? null : ef[i] - es[i]));
  const difClean = dif.map((v) => v ?? 0);
  const dea = ema(difClean, signal);
  const hist = dif.map((v, i) => (v == null || dea[i] == null ? null : (v - dea[i]) * 2));
  return { dif, dea, hist };
}

/** RSI(14)，Wilder 平滑 */
function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= period; loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + (d > 0 ? d : 0)) / period;
    loss = (loss * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** 布林带(20, 2) */
function boll(closes, period = 20, mult = 2) {
  const mid = sma(closes, period);
  const upper = new Array(closes.length).fill(null);
  const lower = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const win = closes.slice(i - period + 1, i + 1);
    const m = mid[i];
    const sd = Math.sqrt(win.reduce((a, v) => a + (v - m) ** 2, 0) / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}

/** ATR(14)，Wilder 平滑 */
function atr(bars, period = 14) {
  const out = new Array(bars.length).fill(null);
  if (bars.length < 2) return out;
  const tr = bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const pc = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  });
  let acc = 0;
  for (let i = 1; i <= period && i < tr.length; i++) acc += tr[i];
  let a = acc / period;
  out[period] = a;
  for (let i = period + 1; i < tr.length; i++) {
    a = (a * (period - 1) + tr[i]) / period;
    out[i] = a;
  }
  return out;
}

/** value 在 arr 中的百分位（0–100）。越高表示越大。 */
function percentileOf(arr, value) {
  const xs = arr.filter(Number.isFinite);
  if (!xs.length || !Number.isFinite(value)) return null;
  let below = 0;
  for (const v of xs) if (v < value) below++;
  return (below / xs.length) * 100;
}

/** 取分位数值（p 为 0–100） */
function quantile(arr, p) {
  const xs = arr.filter(Number.isFinite).sort((a, b) => a - b);
  if (!xs.length) return null;
  const idx = (p / 100) * (xs.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? xs[lo] : xs[lo] + (xs[hi] - xs[lo]) * (idx - lo);
}

/** 年化波动率（按日线，252 个交易日） */
function annualVol(closes) {
  if (closes.length < 20) return null;
  const rets = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  if (rets.length < 20) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, v) => a + (v - mean) ** 2, 0) / (rets.length - 1));
  return sd * Math.sqrt(252) * 100;
}

/** 最大回撤（%） */
function maxDrawdown(closes) {
  let peak = -Infinity, mdd = 0;
  for (const c of closes) {
    if (c > peak) peak = c;
    if (peak > 0) mdd = Math.min(mdd, (c - peak) / peak);
  }
  return mdd * 100;
}

/** 区间涨跌幅（%），n 为回看根数 */
function pctChange(closes, n) {
  if (closes.length <= n) return null;
  const a = closes[closes.length - 1 - n], b = closes[closes.length - 1];
  return a > 0 ? ((b - a) / a) * 100 : null;
}

/** 连涨/连跌根数：正数表示连涨，负数表示连跌 */
function streak(closes) {
  let n = 0;
  for (let i = closes.length - 1; i > 0; i--) {
    const up = closes[i] > closes[i - 1];
    if (n === 0) n = up ? 1 : -1;
    else if (up && n > 0) n++;
    else if (!up && n < 0) n--;
    else break;
  }
  return n;
}

/**
 * 支撑压力位：把近期显著高低点、关键均线、整数关口聚成簇，
 * 取簇内均值作为位价，簇内成员数即强度。
 */
function supportResistance(bars, refs = []) {
  if (bars.length < 30) return { support: [], resistance: [] };
  const last = bars[bars.length - 1].close;
  const win = bars.slice(-250);
  const pts = [];

  // 摆动高低点（左右各 4 根都不超过它）
  const span = 4;
  for (let i = span; i < win.length - span; i++) {
    const seg = win.slice(i - span, i + span + 1);
    if (win[i].high === Math.max(...seg.map((b) => b.high))) pts.push(win[i].high);
    if (win[i].low === Math.min(...seg.map((b) => b.low))) pts.push(win[i].low);
  }
  for (const r of refs) if (Number.isFinite(r)) pts.push(r);

  // 整数关口
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(last, 1))) - 1);
  for (let k = -5; k <= 5; k++) {
    const lvl = Math.round(last / mag + k) * mag;
    if (lvl > 0) pts.push(lvl);
  }

  // 以 1.2% 为半径聚簇
  pts.sort((a, b) => a - b);
  const clusters = [];
  for (const p of pts) {
    const c = clusters[clusters.length - 1];
    if (c && Math.abs(p - c.sum / c.n) / (c.sum / c.n) < 0.012) { c.sum += p; c.n++; }
    else clusters.push({ sum: p, n: 1 });
  }

  const levels = clusters
    .map((c) => ({ price: c.sum / c.n, strength: c.n }))
    .filter((l) => l.strength >= 2 && Math.abs(l.price - last) / last < 0.35);

  return {
    support: levels.filter((l) => l.price < last).sort((a, b) => b.price - a.price).slice(0, 3),
    resistance: levels.filter((l) => l.price > last).sort((a, b) => a.price - b.price).slice(0, 3),
  };
}

/** 一次算齐一只股票的技术面 */
function computeTechnicals(bars) {
  if (!bars || bars.length < 30) return null;
  const closes = bars.map((b) => b.close);
  const vols = bars.map((b) => b.volume);
  const i = closes.length - 1;

  const ma = {};
  for (const p of [5, 10, 20, 60, 120, 250]) {
    const s = sma(closes, p);
    ma[p] = s[i];
    ma['series' + p] = s;
  }

  const m = macd(closes);
  const r = rsi(closes);
  const b = boll(closes);
  const a = atr(bars);

  const win52 = bars.slice(-250);
  const high52 = Math.max(...win52.map((x) => x.high));
  const low52 = Math.min(...win52.map((x) => x.low));
  const price = closes[i];

  const volMa5 = sma(vols, 5)[i];
  const volMa20 = sma(vols, 20)[i];

  return {
    bars, closes, price,
    ma,
    macd: { dif: m.dif[i], dea: m.dea[i], hist: m.hist[i], series: m },
    rsi: r[i], rsiSeries: r,
    boll: { mid: b.mid[i], upper: b.upper[i], lower: b.lower[i], series: b },
    atr: a[i],
    atrPct: a[i] != null && price ? (a[i] / price) * 100 : null,
    high52, low52,
    pos52: high52 > low52 ? ((price - low52) / (high52 - low52)) * 100 : null,
    vol: vols[i], volMa5, volMa20,
    volSurge: volMa20 ? vols[i] / volMa20 : null,
    ret: {
      d5:   pctChange(closes, 5),
      d20:  pctChange(closes, 20),
      d60:  pctChange(closes, 60),
      d250: pctChange(closes, 250),
    },
    streak: streak(closes),
    vol1y: annualVol(closes.slice(-250)),
    mdd1y: maxDrawdown(closes.slice(-250)),
    levels: supportResistance(bars, [ma[20], ma[60], ma[120], ma[250]]),
    /** 均线多头排列：MA5>MA20>MA60>MA120 */
    bullStack: [ma[5], ma[20], ma[60], ma[120]].every(Number.isFinite)
      && ma[5] > ma[20] && ma[20] > ma[60] && ma[60] > ma[120],
    bearStack: [ma[5], ma[20], ma[60], ma[120]].every(Number.isFinite)
      && ma[5] < ma[20] && ma[20] < ma[60] && ma[60] < ma[120],
  };
}
