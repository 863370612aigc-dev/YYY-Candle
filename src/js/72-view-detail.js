/* ============================================================
   模块 3/4/5/6 · 估值 / 技术 / 质量 / 评分卡（单只标的视图）
   ============================================================ */

/** 标的选择器 —— 四个单标的视图共用 */
function stockPicker(active) {
  const btns = State.watchlist.map((s) => {
    const y = currentYield(s.code);
    return `<button type="button" data-act="focus" data-code="${esc(s.code)}"
      aria-pressed="${s.code === active}">${esc(stockName(s))}<span class="py">${fmtPct(y, 1)}</span></button>`;
  }).join('');
  return `<div class="picker">${btns}</div>`;
}

function metric({ k, v, s = '', cls = '', tip = '' }) {
  return `<div class="metric"${tip ? ` title="${esc(tip)}"` : ''}>
    <div class="mk">${esc(k)}</div>
    <div class="mv ${cls}">${v}</div>
    ${s ? `<div class="ms">${s}</div>` : ''}
  </div>`;
}

/** 没有 K 线时的占位 —— K 线是按需加载的 */
function needKline(code, period = 'day') {
  if (State.data.klines[code]?.[period]) return null;
  loadKlines([code], period);
  return `<div class="card card-pad"><div class="empty">
    <div class="boot-spinner" style="width:22px;height:22px"></div>
    <span>${esc(t('act.refreshing'))}</span>
  </div></div>`;
}

/* ============================================================
   技术面
   ============================================================ */

function viewTechnical() {
  const stock = focusStock();
  if (!stock) return `<div class="view">${secHead(t('tech.title'))}<div class="empty">${esc(t('err.noData'))}</div></div>`;
  const code = stock.code;

  const pending = needKline(code, 'day');
  if (pending) return `<div class="view"><section>${secHead(t('tech.title'))}${stockPicker(code)}${pending}</section></div>`;

  const tech = techOf(code);
  const bars = State.data.klines[code].day;
  const q = State.data.quotes[code];
  if (!tech) {
    return `<div class="view"><section>${secHead(t('tech.title'))}${stockPicker(code)}
      <div class="card card-pad"><div class="empty"><b>${esc(t('err.noData'))}</b></div></div></section></div>`;
  }

  const stack = tech.bullStack ? { k: 'tech.bull', c: 'up' } : tech.bearStack ? { k: 'tech.bear', c: 'down' } : { k: 'tech.mixed', c: 'muted' };

  // 行情接口已经带了这些字段（换手率/振幅/量比/成交额等），只是此前一直没接进任何视图
  const todayMetrics = q ? [
    metric({ k: t('f.open'), v: fmt(q.open, 2) }),
    metric({ k: t('f.prevClose'), v: fmt(q.prevClose, 2) }),
    metric({ k: t('f.high'), v: fmt(q.high, 2), cls: 'up' }),
    metric({ k: t('f.low'), v: fmt(q.low, 2), cls: 'down' }),
    metric({ k: t('f.amplitude'), v: fmtPct(q.amplitude, 2) }),
    metric({ k: t('f.turnover'), v: fmtPct(q.turnover, 2) }),
    metric({ k: t('f.volRatio'), v: fmt(q.volRatio, 2) }),
    metric({ k: t('f.amount'), v: fmtAmount(q.amount) }),
  ].join('') : '';

  const metrics = [
    metric({ k: t('f.price'), v: fmt(tech.price, 2), cls: dirClass(q?.changePct) }),
    metric({ k: t('tech.pos52'), v: fmtPct(tech.pos52, 0), s: `${fmt(tech.low52, 2)} – ${fmt(tech.high52, 2)}` }),
    metric({ k: t('tech.maStack'), v: `<span class="${stack.c}">${esc(t(stack.k))}</span>` }),
    metric({ k: 'RSI(14)', v: fmt(tech.rsi, 1), cls: tech.rsi >= 70 ? 'up' : tech.rsi <= 30 ? 'down' : '' }),
    metric({ k: 'MACD', v: fmtSigned(tech.macd.hist, 3), cls: dirClass(tech.macd.hist), s: `DIF ${fmt(tech.macd.dif, 3)} · DEA ${fmt(tech.macd.dea, 3)}` }),
    metric({ k: t('tech.volSurge'), v: fmt(tech.volSurge, 2) }),
    metric({ k: t('tech.vol'), v: fmtPct(tech.vol1y, 1) }),
    metric({ k: t('tech.mdd'), v: fmtPct(tech.mdd1y, 1), cls: 'down' }),
    metric({ k: `ATR(14)`, v: `${fmt(tech.atr, 2)}`, s: fmtPct(tech.atrPct, 1) }),
    metric({ k: t('tech.streak'), v: tech.streak > 0 ? t('tech.streakUp', { n: tech.streak }) : t('tech.streakDown', { n: -tech.streak }), cls: tech.streak > 0 ? 'up' : 'down' }),
  ].join('');

  const rets = [
    ['5D', tech.ret.d5], ['20D', tech.ret.d20], ['60D', tech.ret.d60], ['250D', tech.ret.d250],
  ].map(([k, v]) => metric({ k, v: deltaHtml(v) })).join('');

  // 支撑压力：条长表示强度（聚簇成员数）
  const maxStrength = Math.max(1, ...[...tech.levels.support, ...tech.levels.resistance].map((l) => l.strength));
  const lvlRow = (l, kind) => `<div class="lvl ${kind}">
    <span class="lp">${fmt(l.price, 2)}</span>
    <span class="ld">${fmtPctSigned(((l.price - tech.price) / tech.price) * 100, 1)}</span>
    <span class="lbar"><i style="width:${((l.strength / maxStrength) * 100).toFixed(0)}%"></i></span>
  </div>`;

  const levels = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
    <div>
      <div class="mk" style="font-size:var(--fs-xxs);color:var(--ink-3);margin-bottom:6px">${esc(t('tech.resistance'))}</div>
      <div class="levels">${tech.levels.resistance.length ? tech.levels.resistance.map((l) => lvlRow(l, 'res')).join('') : `<span class="muted" style="font-size:var(--fs-xs)">${dash}</span>`}</div>
    </div>
    <div>
      <div class="mk" style="font-size:var(--fs-xxs);color:var(--ink-3);margin-bottom:6px">${esc(t('tech.support'))}</div>
      <div class="levels">${tech.levels.support.length ? tech.levels.support.map((l) => lvlRow(l, 'sup')).join('') : `<span class="muted" style="font-size:var(--fs-xs)">${dash}</span>`}</div>
    </div>
  </div>`;

  // 量价信号
  const tags = [];
  if (tech.volSurge > 1.8) tags.push({ c: 'badge-warning', s: State.lang === 'zh' ? '显著放量' : 'Volume surge' });
  else if (tech.volSurge < 0.7) tags.push({ c: '', s: State.lang === 'zh' ? '缩量' : 'Volume dry-up' });
  if (tech.pos52 >= 95) tags.push({ c: 'badge-critical', s: State.lang === 'zh' ? '接近52周高' : 'Near 52w high' });
  if (tech.pos52 <= 5) tags.push({ c: 'badge-good', s: State.lang === 'zh' ? '接近52周低' : 'Near 52w low' });
  if (tech.bullStack) tags.push({ c: 'badge-good', s: t('tech.bull') });
  if (tech.bearStack) tags.push({ c: 'badge-serious', s: t('tech.bear') });
  if (tech.macd.hist > 0) tags.push({ c: 'badge-good', s: State.lang === 'zh' ? 'MACD 柱转正' : 'MACD positive' });
  if (Math.abs(tech.streak) >= 3) {
    tags.push({ c: tech.streak > 0 ? 'badge-warning' : 'badge-accent',
      s: tech.streak > 0 ? t('tech.streakUp', { n: tech.streak }) : t('tech.streakDown', { n: -tech.streak }) });
  }
  if (Number.isFinite(tech.ma[20]) && tech.price > tech.ma[20]) tags.push({ c: '', s: State.lang === 'zh' ? '站上20日线' : 'Above MA20' });
  else if (Number.isFinite(tech.ma[20])) tags.push({ c: '', s: State.lang === 'zh' ? '跌破20日线' : 'Below MA20' });

  return `<div class="view">
    <section>
      ${secHead(t('tech.title'), stockName(stock))}
      ${stockPicker(code)}
      <div class="card card-pad">${chartCandles(bars, { title: `${stockName(stock)} · ${State.lang === 'zh' ? '日K' : 'Daily'}`, limit: 160 })}</div>
    </section>
    ${todayMetrics ? `<section>
      ${secHead(t('tech.today'))}
      <div class="card card-pad"><div class="metrics">${todayMetrics}</div></div>
    </section>` : ''}
    <section>
      ${secHead(State.lang === 'zh' ? '关键指标' : 'Key metrics')}
      <div class="card card-pad"><div class="metrics">${metrics}</div></div>
    </section>
    <section>
      ${secHead(State.lang === 'zh' ? '区间涨跌' : 'Period returns')}
      <div class="card card-pad"><div class="metrics">${rets}</div></div>
    </section>
    <section>
      ${secHead(t('tech.signals'))}
      <div class="card card-pad"><div class="sigtags">${tags.map((x) => `<span class="badge ${x.c}">${esc(x.s)}</span>`).join('')}</div></div>
    </section>
    <section>
      ${secHead(`${t('tech.support')} / ${t('tech.resistance')}`, State.lang === 'zh' ? '摆动高低点 + 关键均线 + 整数关口聚簇，条长表示强度' : 'Clustered swing points, key MAs and round numbers; bar length is strength')}
      <div class="card card-pad">${levels}</div>
    </section>
  </div>`;
}

/* ============================================================
   估值分位
   ============================================================ */

function pctBadge(p) {
  if (!Number.isFinite(p)) return `<span class="badge">${dash}</span>`;
  if (p <= 30) return `<span class="badge badge-good">${esc(t('val.cheap'))} ${Math.round(p)}%</span>`;
  if (p <= 70) return `<span class="badge badge-accent">${esc(t('val.fair'))} ${Math.round(p)}%</span>`;
  return `<span class="badge badge-serious">${esc(t('val.rich'))} ${Math.round(p)}%</span>`;
}

function viewValuation() {
  const stock = focusStock();
  if (!stock) return `<div class="view">${secHead(t('val.title'))}<div class="empty">${esc(t('err.noData'))}</div></div>`;
  const code = stock.code;

  const pending = needKline(code, 'week');
  if (pending) return `<div class="view"><section>${secHead(t('val.title'))}${stockPicker(code)}${pending}</section></div>`;

  const v = valuationSnapshot(code);
  const q = State.data.quotes[code];
  const y = currentYield(code);
  const yPct = yieldPercentile(code);
  const ySeries = historicalYieldSeries(code);
  const spread = yieldSpread(code);

  const metrics = [
    metric({ k: t('f.pe'), v: fmt(v.pe, 2), s: pctBadge(v.pePct), tip: t('val.pctTip') }),
    metric({ k: t('f.pb'), v: fmt(v.pb, 2), s: pctBadge(v.pbPct), tip: t('val.pctTip') }),
    metric({ k: t('f.yield'), v: fmtPct(y, 2), s: Number.isFinite(yPct) ? pctBadge(100 - yPct) : '', cls: yieldClass(y), tip: t('div.percentileTip', { p: Math.round(yPct ?? 0) }) }),
    metric({ k: t('div.spread'), v: fmtSigned(spread, 2) + 'pp', cls: spread > 0 ? 'down' : 'up', s: `10Y ${fmtPct(State.bondYield, 2)}` }),
    metric({ k: t('f.mcap'), v: fmtBig(q?.totalCap), s: `${State.lang === 'zh' ? '流通' : 'Float'} ${fmtBig(q?.floatCap)}` }),
    metric({ k: t('qual.eps'), v: fmt(epsTTM(code), 3) }),
  ].join('');

  const charts = [];
  if (v.pbSeries) {
    charts.push(`<div class="card card-pad">${chartBand(v.pbSeries, {
      title: `${t('f.pb')} · ${State.lang === 'zh' ? '近6年周线' : '6y weekly'}`,
      current: v.pb, valueFmt: (x) => x.toFixed(2),
    })}</div>`);
  }
  if (v.peSeries) {
    charts.push(`<div class="card card-pad">${chartBand(v.peSeries, {
      title: `${t('f.pe')} · ${State.lang === 'zh' ? '近6年周线' : '6y weekly'}`,
      current: v.pe, valueFmt: (x) => x.toFixed(1),
    })}</div>`);
  }
  if (ySeries) {
    charts.push(`<div class="card card-pad">${chartBand(ySeries.map((p) => ({ date: p.date, value: p.yield })), {
      title: `${t('f.yield')} · ${State.lang === 'zh' ? '近6年周线（按财年派息还原）' : '6y weekly (reconstructed)'}`,
      current: y, valueFmt: (x) => x.toFixed(2) + '%',
    })}</div>`);
  }

  return `<div class="view">
    <section>
      ${secHead(t('val.title'), stockName(stock))}
      ${stockPicker(code)}
      <div class="card card-pad"><div class="metrics">${metrics}</div></div>
    </section>
    ${charts.length ? `<section>
      ${secHead(State.lang === 'zh' ? '分位带' : 'Percentile bands', t('val.pctTip'))}
      <div class="grid grid-wide">${charts.join('')}</div>
    </section>` : `<section><div class="card card-pad"><div class="empty">${esc(t('err.noData'))}</div></div></section>`}
  </div>`;
}

/* ============================================================
   基本面质量
   ============================================================ */

function viewQuality() {
  const stock = focusStock();
  if (!stock) return `<div class="view">${secHead(t('qual.title'))}<div class="empty">${esc(t('err.noData'))}</div></div>`;
  const code = stock.code;

  const fin = State.data.financials[code] || [];
  const latest = fin[0];
  const flags = redFlags(code);
  const dpr = payoutRatio(code);
  const roeA = annualizedRoe(code);
  const years = consecutiveDividendYears(code);

  const metrics = [
    metric({ k: t('qual.roe'), v: fmtPct(roeA, 2), s: latest?.q || '', cls: roeA >= 12 ? 'down' : roeA < 5 ? 'up' : '' }),
    metric({ k: t('qual.profitYoY'), v: deltaHtml(latest?.profitYoY, { digits: 1 }) }),
    metric({ k: t('qual.revYoY'), v: deltaHtml(latest?.revYoY, { digits: 1 }) }),
    metric({ k: t('div.dpr'), v: fmtPct(dpr, 1), cls: dpr > 100 ? 'up' : '', tip: t('div.dprTip') }),
    metric({ k: t('qual.eps'), v: fmt(epsTTM(code), 3) }),
    metric({ k: t('qual.bps'), v: fmt(latest?.bps, 2) }),
    metric({ k: t('div.years'), v: `${years}${t('unit.year')}` }),
  ].join('');

  // 近八期趋势（时间轴从左到右）
  const rows = fin.slice(0, 8).reverse().map((f) => ({
    label: f.q || (f.date || '').slice(2, 7),
    rev: f.revYoY, profit: f.profitYoY,
  }));

  const trend = rows.length >= 2 ? chartBars(rows, {
    title: t('qual.trend'),
    series: [
      { key: 'rev', label: t('qual.revYoY') },
      { key: 'profit', label: t('qual.profitYoY') },
    ],
  }) : `<div class="empty">${esc(t('err.noData'))}</div>`;

  const flagList = flags.length
    ? flags.map((f) => `<li class="fl-${f.level}"><span class="fi" aria-hidden="true">${f.level === 'critical' ? '⛔' : '⚠'}</span><span>${esc(t(f.key, f.vars))}</span></li>`).join('')
    : `<li class="fl-none"><span class="fi" aria-hidden="true">✓</span><span>${esc(t('flag.none'))}</span></li>`;

  // 财务明细表
  const finRows = fin.slice(0, 8).map((f) => `<tr>
    <td>${esc(f.q || f.date)}</td>
    <td>${fmt(f.eps, 3)}</td>
    <td>${fmt(f.bps, 2)}</td>
    <td>${fmtPct(f.roe, 2)}</td>
    <td>${deltaHtml(f.revYoY, { digits: 1 })}</td>
    <td>${deltaHtml(f.profitYoY, { digits: 1 })}</td>
    <td>${fmtBig(f.revenue / 1e8)}</td>
    <td>${fmtBig(f.profit / 1e8)}</td>
  </tr>`).join('');

  return `<div class="view">
    <section>
      ${secHead(t('qual.title'), stockName(stock))}
      ${stockPicker(code)}
      <div class="card card-pad"><div class="metrics">${metrics}</div></div>
    </section>
    <section>
      ${secHead(t('flag.title'), State.lang === 'zh' ? '会让高股息变成亏钱的具体形态' : 'The shapes that turn a high yield into a loss')}
      <div class="card card-pad"><ul class="flaglist">${flagList}</ul></div>
    </section>
    <section>
      ${secHead(t('qual.trend'))}
      <div class="card card-pad">${trend}</div>
    </section>
    ${finRows ? `<section>
      ${secHead(State.lang === 'zh' ? '财务明细' : 'Financial detail')}
      <div class="card"><div class="tbl-wrap"><table class="tbl">
        <thead><tr>
          <th>${esc(State.lang === 'zh' ? '报告期' : 'Period')}</th>
          <th>EPS</th><th>BPS</th><th>ROE</th>
          <th>${esc(t('qual.revYoY'))}</th><th>${esc(t('qual.profitYoY'))}</th>
          <th>${esc(State.lang === 'zh' ? '营收' : 'Revenue')}</th>
          <th>${esc(State.lang === 'zh' ? '净利' : 'Net profit')}</th>
        </tr></thead>
        <tbody>${finRows}</tbody>
      </table></div></div>
    </section>` : ''}
  </div>`;
}

/* ============================================================
   评分卡
   ============================================================ */

function scoreClass(v) {
  if (!Number.isFinite(v)) return '';
  if (v >= 75) return 's-strong';
  if (v >= 60) return 's-ok';
  if (v >= 45) return 's-watch';
  return 's-weak';
}

function viewScorecard() {
  const stock = focusStock();
  if (!stock) return `<div class="view">${secHead(t('score.total'))}<div class="empty">${esc(t('err.noData'))}</div></div>`;
  const code = stock.code;

  // 评分依赖日K（技术/动量两维）
  const pending = needKline(code, 'day');

  const sc = scoreOf(code);
  const verdict = scoreVerdict(sc.total, sc.flags);
  const severe = sc.flags.some((f) => f.level === 'critical');
  const ladder = buildLadder(code);

  const dims = sc.dims.map((d) => `<div class="dim" title="${esc(d.label)} · ${t('score.weight')} ${d.weight}%">
    <span class="dk">${esc(d.label)}<span class="dw"> ${d.weight}%</span></span>
    <span class="dbar"><i style="width:${Number.isFinite(d.score) ? clamp(d.score, 0, 100).toFixed(0) : 0}%"></i></span>
    <span class="dv">${Number.isFinite(d.score) ? Math.round(d.score) : dash}</span>
  </div>`).join('');

  const steps = ladder ? ladder.steps.map((s, i) => `<div class="step${s.reached ? ' reached' : ''}">
    <span class="st">${s.tier}%</span>
    <span class="sp">${fmt(s.price, 2)}</span>
    <span class="sw">${s.weight}%</span>
    <span class="sn">${s.reached ? `✓ ${t('score.reached')}` : `↓ ${fmt(s.dropNeeded, 1)}%`}</span>
  </div>`).join('') : '';

  const flagList = sc.flags.length
    ? sc.flags.map((f) => `<li class="fl-${f.level}"><span class="fi" aria-hidden="true">${f.level === 'critical' ? '⛔' : '⚠'}</span><span>${esc(t(f.key, f.vars))}</span></li>`).join('')
    : `<li class="fl-none"><span class="fi" aria-hidden="true">✓</span><span>${esc(t('flag.none'))}</span></li>`;

  return `<div class="view">
    <section>
      ${secHead(t('score.total'), stockName(stock))}
      ${stockPicker(code)}
      ${pending || ''}
      <div class="card card-pad">
        <div class="scorecard">
          <div>
            <div class="score-hero">
              <div class="sv ${severe ? 's-trap' : scoreClass(sc.total)}">${Number.isFinite(sc.total) ? Math.round(sc.total) : dash}</div>
              <div class="sl">${esc(t('score.total'))}</div>
              <span class="badge ${verdict.cls}">${esc(t(verdict.key))}</span>
              <span class="muted" style="font-size:var(--fs-xxs)">${esc(t('score.coverage', { n: sc.covered }))}</span>
            </div>
            ${chartRadar(sc.dims.map((d) => ({ label: d.label, score: Number.isFinite(d.score) ? d.score : 0 })))}
          </div>
          <div style="display:flex;flex-direction:column;gap:var(--sp-5)">
            <div class="dims">${dims}</div>
            <ul class="flaglist">${flagList}</ul>
          </div>
        </div>
      </div>
    </section>

    ${ladder ? `<section>
      ${secHead(t('score.ladder'), t('score.ladderTip'))}
      <div class="card card-pad">
        <div class="grid grid-stats" style="margin-bottom:var(--sp-4)">
          ${statTile({ k: t('score.filled'), v: fmtPct(ladder.filledPct, 0), sub: `${t('score.weight')} ${ladder.totalW}%` })}
          ${statTile({ k: t('score.avgCost'), v: fmt(ladder.avgCost, 2) })}
          ${statTile({ k: t('score.avgYield'), v: fmtPct(ladder.avgYield, 2), cls: yieldClass(ladder.avgYield) })}
        </div>
        <div class="ladder-steps">${steps}</div>
      </div>
    </section>` : ''}
  </div>`;
}
