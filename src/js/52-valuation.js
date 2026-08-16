/* ============================================================
   估值：PE / PB 历史分位
   ------------------------------------------------------------
   时点对齐用「公告日」而不是「报告期」。2025 年报的报告期是
   2025-12-31，但市场要到 2026-04 才看得到它——用报告期对齐会把
   未来信息用在过去的股价上（前视偏差），分位数会失真。
   ============================================================ */

/** 每股收益 TTM 的时间序列：[{ knownMs, eps, bps }]，按可知时点升序 */
function fundamentalTimeline(code) {
  const fin = (State.data.financials[code] || [])
    .filter((f) => f.date)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!fin.length) return [];

  const byDate = new Map(fin.map((f) => [f.date, f]));
  const out = [];

  for (const f of fin) {
    // 没有公告日的老记录，退化为「报告期 + 60 天」的保守估计
    const knownIso = f.noticeDate || null;
    const knownMs = knownIso
      ? Date.parse(knownIso + 'T00:00:00Z')
      : Date.parse(f.date + 'T00:00:00Z') + 60 * DAY;

    let epsTtm = null;
    if (Number.isFinite(f.eps)) {
      const mmdd = f.date.slice(5);
      if (mmdd === '12-31') {
        epsTtm = f.eps;
      } else {
        const y = +f.date.slice(0, 4);
        const lastAnnual = byDate.get(`${y - 1}-12-31`);
        const yearAgo = byDate.get(`${y - 1}-${mmdd}`);
        if (lastAnnual && yearAgo && Number.isFinite(lastAnnual.eps) && Number.isFinite(yearAgo.eps)) {
          epsTtm = lastAnnual.eps + f.eps - yearAgo.eps;
        }
      }
    }

    out.push({ knownMs, date: f.date, epsTtm, bps: Number.isFinite(f.bps) ? f.bps : null });
  }
  out.sort((a, b) => a.knownMs - b.knownMs);
  return out;
}

/**
 * 历史 PE / PB 序列。用周 K 收盘价配当时已披露的 EPS(TTM) / BPS。
 * 亏损期（EPS ≤ 0）的 PE 无意义，直接跳过而不是画成负数。
 */
function valuationSeries(code) {
  const bars = State.data.klines[code]?.week;
  const tl = fundamentalTimeline(code);
  if (!bars?.length || !tl.length) return null;

  const pe = [], pb = [];
  for (const b of bars) {
    const ms = Date.parse(b.date + 'T00:00:00Z');
    if (!Number.isFinite(ms) || !(b.close > 0)) continue;

    let cur = null;
    for (const f of tl) { if (f.knownMs <= ms) cur = f; else break; }
    if (!cur) continue;

    if (Number.isFinite(cur.epsTtm) && cur.epsTtm > 0) {
      pe.push({ date: b.date, value: b.close / cur.epsTtm });
    }
    if (Number.isFinite(cur.bps) && cur.bps > 0) {
      pb.push({ date: b.date, value: b.close / cur.bps });
    }
  }
  return {
    pe: pe.length >= 60 ? pe : null,
    pb: pb.length >= 60 ? pb : null,
  };
}

/** PE / PB 当前值与分位。当前值优先用行情接口给的现成 PE/PB。 */
function valuationSnapshot(code) {
  const q = State.data.quotes[code];
  const s = valuationSeries(code);
  const price = priceOf(code);

  // 手工改过价格时，用价格比例把行情 PE/PB 同步缩放，保持自洽
  const scale = (q?.price > 0 && Number.isFinite(price)) ? price / q.price : 1;
  const pe = Number.isFinite(q?.pe) && q.pe > 0 ? q.pe * scale : null;
  const pb = Number.isFinite(q?.pb) && q.pb > 0 ? q.pb * scale : null;

  return {
    pe,
    pb,
    // 估值页把 PE 静/TTM/动 三个口径并排显示，那两个也得按同一比例缩放，
    // 否则手工改价后只有 TTM 跟着动，三个数会自相矛盾
    scale,
    peSeries: s?.pe || null,
    pbSeries: s?.pb || null,
    pePct: s?.pe && pe != null ? percentileOf(s.pe.map((p) => p.value), pe) : null,
    pbPct: s?.pb && pb != null ? percentileOf(s.pb.map((p) => p.value), pb) : null,
  };
}
