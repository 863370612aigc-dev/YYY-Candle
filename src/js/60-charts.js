/* ============================================================
   图表基元 —— 纯手写 SVG，零外部依赖
   ------------------------------------------------------------
   遵循的硬约束（dataviz）：
   · 绝不做双 Y 轴。成交量、MACD、RSI 一律独立子图共享 X 轴。
   · 序列 ≥2 条时必有图例，且直接标注在线尾，识别不靠颜色单独承担。
   · 细笔画：线 2px、网格发丝线、标记 ≥8px。
   · 折线/面积图默认带十字光标 + tooltip 悬停层。
   ============================================================ */

/** 图表数据注册表：id -> 悬停所需的数据与几何 */
const chartReg = new Map();
let chartSeq = 0;
const nextChartId = () => `ch${++chartSeq}`;

/**
 * 已经放过入场描线的图表。
 *
 * 键取图表标题，不取 data-chart 的 id —— 后者是自增计数器，每次 render
 * 都换一个新值，拿它记「播过了」等于没记。
 *
 * 为什么需要这张表，而不是像视图入场那样直接挂在 .view-enter 上：
 * K 线是异步到货的，切到技术页那一刻图表往往还不存在，等数据回来时
 * 又是一次普通 render（同一个视图，没有 .view-enter），描线就永远不会放。
 * 反过来，如果不记，交易时段每 15 秒一次的行情刷新会让整屏图表重描一遍。
 *
 * 切模块时清空：重新进入一个页面，图表应该重新描一次。
 */
const chartIntroPlayed = new Set();
function resetChartIntro() { chartIntroPlayed.clear(); }

const svgEsc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

/** 数值 → 紧凑刻度文本 */
function tickLabel(v) {
  const a = Math.abs(v);
  if (a >= 1e8) return (v / 1e8).toFixed(1) + '亿';
  if (a >= 1e4) return (v / 1e4).toFixed(0) + '万';
  if (a >= 100) return v.toFixed(0);
  if (a >= 1) return v.toFixed(2);
  return v.toFixed(3);
}

/** 生成「好看」的刻度值 */
function niceTicks(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) return [min];
  const span = max - min;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/* ============================================================
   日K + 均线 + 成交量（独立子图）
   ============================================================ */

function chartCandles(bars, opts = {}) {
  const {
    width = 720, priceH = 240, volH = 64, gap = 10,
    showMA = [5, 20, 60], refMA = [120, 250], title = '',
  } = opts;

  if (!bars?.length) return `<div class="empty">${esc(t('err.noData'))}</div>`;

  const padL = 4, padR = 52, padT = 8, padB = 18;
  const W = width, plotW = W - padL - padR;
  const totalH = padT + priceH + gap + volH + padB;

  const view = bars.slice(-Math.min(bars.length, opts.limit || 160));
  const n = view.length;
  const closes = view.map((b) => b.close);

  // 均线用完整序列计算后再截取，避免开头缺值
  const allCloses = bars.map((b) => b.close);
  const maSeries = {};
  for (const p of [...showMA, ...refMA]) maSeries[p] = sma(allCloses, p).slice(-n);

  const lo = Math.min(...view.map((b) => b.low), ...Object.values(maSeries).flat().filter(Number.isFinite));
  const hi = Math.max(...view.map((b) => b.high), ...Object.values(maSeries).flat().filter(Number.isFinite));
  const pad = (hi - lo) * 0.06 || 1;
  const yMin = lo - pad, yMax = hi + pad;

  const x = (i) => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v) => padT + priceH - ((v - yMin) / (yMax - yMin)) * priceH;
  const volMax = Math.max(...view.map((b) => b.volume), 1);
  const vy = (v) => padT + priceH + gap + volH - (v / volMax) * volH;

  const cw = Math.max(1.5, Math.min(7, (plotW / n) * 0.62));

  // 价格网格 + 右侧刻度
  let grid = '';
  for (const tk of niceTicks(yMin, yMax, 4)) {
    const yy = y(tk);
    if (yy < padT || yy > padT + priceH) continue;
    grid += `<line class="c-grid" x1="${padL}" y1="${yy.toFixed(1)}" x2="${padL + plotW}" y2="${yy.toFixed(1)}"/>`
      + `<text class="c-tick" x="${padL + plotW + 5}" y="${(yy + 3).toFixed(1)}">${tickLabel(tk)}</text>`;
  }

  // 蜡烛（A股：红涨绿跌）+ 成交量子图，一次遍历同时产出
  const volBase = padT + priceH + gap + volH;
  let candles = '', vols = '';
  for (let i = 0; i < n; i++) {
    const b = view[i];
    const up = b.close >= b.open;
    const cls = up ? 'c-up' : 'c-down';
    const cx = x(i);
    const yO = y(b.open), yC = y(b.close);
    const top = Math.min(yO, yC);
    const h = Math.max(Math.abs(yC - yO), 1);
    candles += `<line class="${cls} c-wick" x1="${cx.toFixed(1)}" y1="${y(b.high).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${y(b.low).toFixed(1)}"/>`
      + `<rect class="${cls} c-body" x="${(cx - cw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${cw.toFixed(1)}" height="${h.toFixed(1)}" rx="0.5"/>`;

    const vyy = vy(b.volume);
    vols += `<rect class="${cls} c-vol" x="${(cx - cw / 2).toFixed(1)}" y="${vyy.toFixed(1)}" width="${cw.toFixed(1)}" height="${Math.max(volBase - vyy, 0.8).toFixed(1)}"/>`;
  }

  // 均线：主线用分类色槽（上限 3 条），长周期参考线用灰虚线
  const path = (arr) => {
    let d = '', started = false;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!Number.isFinite(v)) { started = false; continue; }
      d += `${started ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      started = true;
    }
    return d;
  };

  let lines = '', labels = '', legend = [];
  showMA.forEach((p, k) => {
    const arr = maSeries[p];
    lines += `<path class="c-ma c-s${k + 1}" pathLength="1" d="${path(arr)}"/>`;
    const last = [...arr].reverse().find(Number.isFinite);
    if (Number.isFinite(last)) {
      labels += `<text class="c-lab c-s${k + 1}" x="${padL + plotW + 5}" y="${(y(last) + 3).toFixed(1)}">MA${p}</text>`;
    }
    legend.push({ cls: `c-s${k + 1}`, label: `MA${p}`, dash: false });
  });
  refMA.forEach((p) => {
    const arr = maSeries[p];
    if (!arr.some(Number.isFinite)) return;
    lines += `<path class="c-ma c-ref" pathLength="1" d="${path(arr)}"/>`;
    legend.push({ cls: 'c-ref', label: `MA${p}`, dash: true });
  });

  const id = nextChartId();
  chartReg.set(id, {
    kind: 'candles', bars: view, x, y, padL, padT, plotW, priceH, n,
    maSeries, showMA, refMA,
  });

  const legendHtml = legend.map((l) =>
    `<span class="lg-item"><span class="lg-mark ${l.cls}${l.dash ? ' is-dash' : ''}"></span>${svgEsc(l.label)}</span>`).join('');

  return `<div class="chart" data-chart="${id}">
    ${title ? `<div class="chart-title">${esc(title)}</div>` : ''}
    <div class="chart-legend">${legendHtml}</div>
    <div class="chart-canvas">
      <svg viewBox="0 0 ${W} ${totalH}" preserveAspectRatio="none" role="img" aria-label="${esc(title || 'K')}">
        ${grid}
        <line class="c-axis" x1="${padL}" y1="${padT + priceH + gap + volH}" x2="${padL + plotW}" y2="${padT + priceH + gap + volH}"/>
        ${candles}${vols}${lines}${labels}
        <g class="c-cross" hidden>
          <line class="c-cross-v" y1="${padT}" y2="${padT + priceH + gap + volH}"/>
          <circle class="c-cross-dot" r="3.2"/>
        </g>
      </svg>
      <div class="chart-tip" hidden></div>
    </div>
  </div>`;
}

/* ============================================================
   分位带折线：历史序列 + 分位参考带 + 当前值标记
   ============================================================ */

function chartBand(series, opts = {}) {
  const {
    width = 720, height = 150, current = null, title = '',
    valueFmt = (v) => v.toFixed(2), unit = '',
  } = opts;

  if (!series?.length) return `<div class="empty">${esc(t('err.noData'))}</div>`;

  const padL = 4, padR = 52, padT = 10, padB = 18;
  const plotW = width - padL - padR, plotH = height - padT - padB;
  const vals = series.map((p) => p.value ?? p.yield);
  const n = vals.length;

  const q = { p10: quantile(vals, 10), p25: quantile(vals, 25), p50: quantile(vals, 50), p75: quantile(vals, 75), p90: quantile(vals, 90) };
  const lo = Math.min(...vals, current ?? Infinity);
  const hi = Math.max(...vals, current ?? -Infinity);
  const pad = (hi - lo) * 0.08 || 1;
  const yMin = lo - pad, yMax = hi + pad;

  const x = (i) => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v) => padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  // 25–75 分位带
  const bandY1 = y(q.p75), bandY2 = y(q.p25);
  const band = `<rect class="c-band" x="${padL}" y="${bandY1.toFixed(1)}" width="${plotW}" height="${Math.max(bandY2 - bandY1, 1).toFixed(1)}"/>`
    + `<line class="c-median" x1="${padL}" y1="${y(q.p50).toFixed(1)}" x2="${padL + plotW}" y2="${y(q.p50).toFixed(1)}"/>`;

  let d = '';
  for (let i = 0; i < n; i++) d += `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(vals[i]).toFixed(1)}`;
  const area = d + `L${x(n - 1).toFixed(1)} ${(padT + plotH).toFixed(1)}L${padL} ${(padT + plotH).toFixed(1)}Z`;

  let grid = '';
  for (const tk of niceTicks(yMin, yMax, 3)) {
    const yy = y(tk);
    if (yy < padT || yy > padT + plotH) continue;
    grid += `<line class="c-grid" x1="${padL}" y1="${yy.toFixed(1)}" x2="${padL + plotW}" y2="${yy.toFixed(1)}"/>`
      + `<text class="c-tick" x="${padL + plotW + 5}" y="${(yy + 3).toFixed(1)}">${valueFmt(tk)}</text>`;
  }

  const cur = Number.isFinite(current) ? `
    <line class="c-now" x1="${padL}" y1="${y(current).toFixed(1)}" x2="${padL + plotW}" y2="${y(current).toFixed(1)}"/>
    <circle class="c-now-dot" cx="${x(n - 1).toFixed(1)}" cy="${y(current).toFixed(1)}" r="4"/>
    <text class="c-now-lab" x="${padL + plotW + 5}" y="${(y(current) + 3).toFixed(1)}">${valueFmt(current)}</text>` : '';

  const id = nextChartId();
  chartReg.set(id, { kind: 'band', series, vals, x, y, padL, padT, plotW, plotH, n, unit, valueFmt, q });

  // 单序列不需要图例框（标题已经指明了它是什么），分位带另附说明
  const note = `<span class="lg-item"><span class="lg-mark c-band-mark"></span>25–75%</span>
    <span class="lg-item"><span class="lg-mark c-median-mark"></span>${esc(t('chart.median'))}</span>
    ${Number.isFinite(current) ? `<span class="lg-item"><span class="lg-mark c-now-mark"></span>${esc(t('chart.now'))}</span>` : ''}`;

  return `<div class="chart" data-chart="${id}">
    ${title ? `<div class="chart-title">${esc(title)}</div>` : ''}
    <div class="chart-legend">${note}</div>
    <div class="chart-canvas">
      <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(title)}">
        ${grid}${band}
        <path class="c-area" d="${area}"/>
        <path class="c-line" pathLength="1" d="${d}"/>
        ${cur}
        <g class="c-cross" hidden>
          <line class="c-cross-v" y1="${padT}" y2="${padT + plotH}"/>
          <circle class="c-cross-dot" r="3.2"/>
        </g>
      </svg>
      <div class="chart-tip" hidden></div>
    </div>
  </div>`;
}

/* ============================================================
   迷你走势线（无坐标轴，用于列表内嵌）
   ============================================================ */

function sparkline(values, opts = {}) {
  const { width = 96, height = 26 } = opts;
  const vals = values.filter(Number.isFinite);
  if (vals.length < 2) return '';
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  const x = (i) => (i / (vals.length - 1)) * width;
  const y = (v) => height - 2 - ((v - lo) / span) * (height - 4);
  let d = '';
  for (let i = 0; i < vals.length; i++) d += `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(vals[i]).toFixed(1)}`;
  const rising = vals[vals.length - 1] >= vals[0];
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
    <path class="${rising ? 'c-up' : 'c-down'}" d="${d}" fill="none" stroke="currentColor" stroke-width="1.6"/>
  </svg>`;
}

/* ============================================================
   位置条（52周位置等 0–100 定位）
   ============================================================ */

function posBar(pct, opts = {}) {
  const { lo = '', hi = '', now = '', title = '' } = opts;
  if (!Number.isFinite(pct)) return '';
  const p = clamp(pct, 0, 100);
  return `<div class="posbar" title="${esc(title)}">
    <div class="posbar-track">
      <div class="posbar-fill" style="width:${p.toFixed(1)}%"></div>
      <div class="posbar-knob" style="left:${p.toFixed(1)}%"><span>${esc(now)}</span></div>
    </div>
    <div class="posbar-ends"><span>${esc(lo)}</span><span>${esc(hi)}</span></div>
  </div>`;
}

/* ============================================================
   雷达图（五维评分）
   ============================================================ */

function chartRadar(dims, opts = {}) {
  const { size = 220 } = opts;
  // viewBox 比绘图区留出更多余量：轴标签在英文下可达 60px 宽，
  // 否则「Momentum」「Valuation」会顶到卡片边缘。
  // 最长的英文维度名（9 字符）按当前字号实测仍会压线几个像素，
  // 靠 .radar { overflow: visible } 溢出到外层卡片 padding 里兜底。
  const pad = 54;
  const cx = size / 2, cy = size / 2, R = size / 2 - pad;
  const n = dims.length;
  if (!n) return '';

  const ang = (i) => (Math.PI * 2 * i) / n - Math.PI / 2;
  const pt = (i, r) => [cx + Math.cos(ang(i)) * r, cy + Math.sin(ang(i)) * r];

  let rings = '';
  for (const f of [0.25, 0.5, 0.75, 1]) {
    const p = dims.map((_, i) => pt(i, R * f).map((v) => v.toFixed(1)).join(',')).join(' ');
    rings += `<polygon class="r-ring" points="${p}"/>`;
  }
  let spokes = '', labels = '';
  dims.forEach((d, i) => {
    const [ex, ey] = pt(i, R);
    spokes += `<line class="r-spoke" x1="${cx}" y1="${cy}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"/>`;
    const [lx, ly] = pt(i, R + 16);
    const anchor = Math.abs(lx - cx) < 6 ? 'middle' : lx > cx ? 'start' : 'end';
    labels += `<text class="r-lab" x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="${anchor}">${svgEsc(d.label)}</text>`
      + `<text class="r-val" x="${lx.toFixed(1)}" y="${(ly + 14).toFixed(1)}" text-anchor="${anchor}">${Math.round(d.score)}</text>`;
  });

  const poly = dims.map((d, i) => pt(i, R * clamp(d.score, 0, 100) / 100).map((v) => v.toFixed(1)).join(',')).join(' ');
  const dots = dims.map((d, i) => {
    const [px, py] = pt(i, R * clamp(d.score, 0, 100) / 100);
    return `<circle class="r-dot" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4"/>`;
  }).join('');

  return `<svg class="radar" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(t('nav.scorecard'))}">
    ${rings}${spokes}
    <polygon class="r-area" points="${poly}"/>
    ${dots}${labels}
  </svg>`;
}

/* ============================================================
   分组柱（财务趋势：营收同比 vs 净利同比，两条序列 → 分类槽 1/2）
   ============================================================ */

function chartBars(rows, opts = {}) {
  const { width = 560, height = 150, series = [], title = '' } = opts;
  if (!rows?.length || !series.length) return `<div class="empty">${esc(t('err.noData'))}</div>`;

  const padL = 4, padR = 46, padT = 10, padB = 26;
  const plotW = width - padL - padR, plotH = height - padT - padB;
  const all = rows.flatMap((r) => series.map((s) => r[s.key])).filter(Number.isFinite);
  if (!all.length) return `<div class="empty">${esc(t('err.noData'))}</div>`;

  const lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  const span = (hi - lo) || 1;
  const y = (v) => padT + plotH - ((v - lo) / span) * plotH;
  const y0 = y(0);

  const groupW = plotW / rows.length;
  const barW = Math.max(3, (groupW * 0.64) / series.length);

  let grid = '';
  for (const tk of niceTicks(lo, hi, 3)) {
    const yy = y(tk);
    grid += `<line class="c-grid${tk === 0 ? ' c-zero' : ''}" x1="${padL}" y1="${yy.toFixed(1)}" x2="${padL + plotW}" y2="${yy.toFixed(1)}"/>`
      + `<text class="c-tick" x="${padL + plotW + 5}" y="${(yy + 3).toFixed(1)}">${tk.toFixed(0)}%</text>`;
  }

  let bars = '', xlabs = '';
  rows.forEach((r, i) => {
    const gx = padL + groupW * i + groupW / 2;
    series.forEach((s, k) => {
      const v = r[s.key];
      if (!Number.isFinite(v)) return;
      // 2px 表面间隙隔开相邻柱
      const bx = gx - (series.length * barW + 2) / 2 + k * (barW + 2);
      const yy = Math.min(y(v), y0), hh = Math.max(Math.abs(y(v) - y0), 1);
      bars += `<rect class="c-bar c-s${k + 1}" x="${bx.toFixed(1)}" y="${yy.toFixed(1)}" width="${barW.toFixed(1)}" height="${hh.toFixed(1)}" rx="2"><title>${svgEsc(r.label + ' · ' + s.label + ' ' + fmtPctSigned(v, 1))}</title></rect>`;
    });
    if (rows.length <= 10 || i % 2 === 0) {
      xlabs += `<text class="c-xlab" x="${gx.toFixed(1)}" y="${(padT + plotH + 14).toFixed(1)}" text-anchor="middle">${svgEsc(r.label)}</text>`;
    }
  });

  const legend = series.map((s, k) =>
    `<span class="lg-item"><span class="lg-mark c-s${k + 1}"></span>${svgEsc(s.label)}</span>`).join('');

  return `<div class="chart">
    ${title ? `<div class="chart-title">${esc(title)}</div>` : ''}
    <div class="chart-legend">${legend}</div>
    <div class="chart-canvas">
      <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(title)}">
        ${grid}${bars}${xlabs}
      </svg>
    </div>
  </div>`;
}

/* ============================================================
   悬停层：十字光标 + tooltip
   ============================================================ */

function mountCharts() {
  for (const wrap of $$('[data-chart]')) {
    const reg = chartReg.get(wrap.dataset.chart);
    if (!reg || wrap.dataset.bound === '1') continue;
    wrap.dataset.bound = '1';

    const canvas = $('.chart-canvas', wrap);
    const svg = $('svg', canvas);

    // 这张图这一轮还没描过就放一次入场动画（详见 chartIntroPlayed 的说明）
    const introKey = $('.chart-title', wrap)?.textContent || wrap.dataset.chart;
    if (svg && !chartIntroPlayed.has(introKey)) {
      chartIntroPlayed.add(introKey);
      svg.classList.add('is-intro');
    }
    const cross = $('.c-cross', svg);
    const vline = $('.c-cross-v', svg);
    const dot = $('.c-cross-dot', svg);
    const tip = $('.chart-tip', canvas);
    if (!canvas || !svg || !cross) continue;

    const vb = svg.viewBox.baseVal;

    const onMove = (ev) => {
      const rect = canvas.getBoundingClientRect();
      const cxPx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      // 画布用 preserveAspectRatio="none"，X 方向按宽度比例线性映射
      const ux = (cxPx / rect.width) * vb.width;
      const i = clamp(Math.round(((ux - reg.padL) / reg.plotW) * (reg.n - 1)), 0, reg.n - 1);

      const ux2 = reg.x(i);
      cross.removeAttribute('hidden');
      vline.setAttribute('x1', ux2); vline.setAttribute('x2', ux2);

      let html = '', uy;
      if (reg.kind === 'candles') {
        const b = reg.bars[i];
        uy = reg.y(b.close);
        const chg = b.open ? ((b.close - b.open) / b.open) * 100 : null;
        const maRows = [...reg.showMA, ...reg.refMA]
          .map((p) => { const v = reg.maSeries[p]?.[i]; return Number.isFinite(v) ? `<i>MA${p}</i><b>${fmt(v, 2)}</b>` : ''; })
          .join('');
        html = `<u>${b.date}</u>
          <i>${t('f.open')}</i><b>${fmt(b.open, 2)}</b>
          <i>${t('f.high')}</i><b>${fmt(b.high, 2)}</b>
          <i>${t('f.low')}</i><b>${fmt(b.low, 2)}</b>
          <i>${esc(t('chart.close'))}</i><b class="${dirClass(chg)}">${fmt(b.close, 2)}</b>
          <i>${esc(t('chart.chg'))}</i><b class="${dirClass(chg)}">${fmtPctSigned(chg, 2)}</b>
          <i>${esc(t('chart.vol'))}</i><b>${tickLabel(b.volume)}</b>
          ${maRows}`;
      } else {
        const p = reg.series[i];
        const v = reg.vals[i];
        uy = reg.y(v);
        html = `<u>${p.date}</u><i>${esc(t('chart.value'))}</i><b>${reg.valueFmt(v)}</b>`;
      }

      dot.setAttribute('cx', ux2); dot.setAttribute('cy', uy);

      tip.innerHTML = html;
      tip.removeAttribute('hidden');
      const tw = tip.offsetWidth || 150;
      const px = (ux2 / vb.width) * rect.width;
      tip.style.left = clamp(px + 12, 4, Math.max(rect.width - tw - 4, 4)) + 'px';
      tip.style.top = '6px';
    };

    const onLeave = () => { cross.setAttribute('hidden', ''); tip.setAttribute('hidden', ''); };

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('touchmove', onMove, { passive: true });
    canvas.addEventListener('touchend', onLeave);
  }
}
