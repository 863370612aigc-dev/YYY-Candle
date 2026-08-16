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
    /**
     * 主动买盘占比 = 外盘 ÷ (外盘 + 内盘)。
     *
     * 外盘是以卖一价成交（买方主动），内盘是以买一价成交（卖方主动）。
     * 同样是放量，主动买占七成还是三成，含义完全相反 —— 而单看成交量
     * 是看不出方向的。这两个字段（索引 7/8）一直在响应里，从没被解析过。
     *
     * 只在两者都拿到时才算：缺一个就没有比例可言，给 dash 而不是当 0。
     */
    metric({
      k: t('f.buyRatio'),
      v: (Number.isFinite(q.outerVol) && Number.isFinite(q.innerVol) && q.outerVol + q.innerVol > 0)
        ? fmtPct((q.outerVol / (q.outerVol + q.innerVol)) * 100, 1)
        : dash,
      cls: (Number.isFinite(q.outerVol) && Number.isFinite(q.innerVol) && q.outerVol + q.innerVol > 0)
        ? (q.outerVol > q.innerVol ? 'up' : 'down') : '',
      tip: t('f.buyRatioTip'),
    }),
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
  if (tech.volSurge > 1.8) tags.push({ c: 'badge-warning', s: t('tech.sigSurge') });
  else if (tech.volSurge < 0.7) tags.push({ c: '', s: t('tech.sigDry') });
  if (tech.pos52 >= 95) tags.push({ c: 'badge-critical', s: t('tech.sigNearHigh') });
  if (tech.pos52 <= 5) tags.push({ c: 'badge-good', s: t('tech.sigNearLow') });
  if (tech.bullStack) tags.push({ c: 'badge-good', s: t('tech.bull') });
  if (tech.bearStack) tags.push({ c: 'badge-serious', s: t('tech.bear') });
  if (tech.macd.hist > 0) tags.push({ c: 'badge-good', s: t('tech.sigMacdUp') });
  if (Math.abs(tech.streak) >= 3) {
    tags.push({ c: tech.streak > 0 ? 'badge-warning' : 'badge-accent',
      s: tech.streak > 0 ? t('tech.streakUp', { n: tech.streak }) : t('tech.streakDown', { n: -tech.streak }) });
  }
  if (Number.isFinite(tech.ma[20]) && tech.price > tech.ma[20]) tags.push({ c: '', s: t('tech.sigAboveMa20') });
  else if (Number.isFinite(tech.ma[20])) tags.push({ c: '', s: t('tech.sigBelowMa20') });

  return `<div class="view">
    <section>
      ${secHead(t('tech.title'), stockName(stock))}
      ${stockPicker(code)}
      <div class="card card-pad">${chartCandles(bars, { title: `${stockName(stock)} · ${t('chart.dailyK')}`, limit: 160 })}</div>
    </section>
    ${todayMetrics ? `<section>
      ${secHead(t('tech.today'))}
      <div class="card card-pad"><div class="metrics">${todayMetrics}</div></div>
    </section>` : ''}
    <section>
      ${secHead(t('tech.keyMetrics'))}
      <div class="card card-pad"><div class="metrics">${metrics}</div></div>
    </section>
    <section>
      ${secHead(t('tech.periodReturns'))}
      <div class="card card-pad"><div class="metrics">${rets}</div></div>
    </section>
    <section>
      ${secHead(t('tech.signals'))}
      <div class="card card-pad"><div class="sigtags">${tags.map((x) => `<span class="badge ${x.c}">${esc(x.s)}</span>`).join('')}</div></div>
    </section>
    <section>
      ${secHead(`${t('tech.support')} / ${t('tech.resistance')}`, t('tech.srTip'))}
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
    metric({ k: t('f.mcap'), v: fmtBig(q?.totalCap), s: `${t('f.floatCap')} ${fmtBig(q?.floatCap)}` }),
    metric({ k: t('qual.eps'), v: fmt(epsTTM(code), 3) }),
  ].join('');

  /**
   * PE 三口径并列。
   *
   * 跟派息坚持「财年/TTM/手工三个口径必须同时可见」是同一条道理：单看一个
   * 会被口径本身骗过去。三者的分母不同 ——
   *   静 = 上一个完整年度的 EPS，最稳，但最旧；
   *   TTM = 滚动十二个月，标准口径；
   *   动 = 最新单季 × 4 年化，最新，但对季节性行业会严重失真。
   *
   * 神火股份就是活例子：8.74 / 6.29 / 15.02，三个数差出一倍以上。周期股
   * 在景气顶点时动态 PE 会低得离谱，看着最便宜的那一刻往往最贵。
   * 所以这里不挑一个「最好的」显示，而是三个都摆出来让差异自己说话。
   *
   * 手工改价时按同一比例缩放 —— 与 valuationSnapshot 对 pe/pb 的处理一致，
   * 否则改了价格只有 TTM 那个跟着动，三个数会自相矛盾。
   */
  const peRow = (q?.peStatic || q?.peDyn) ? `
    <div class="pe-calibers">
      <span class="pc-lab">${esc(t('val.peCalibers'))}</span>
      <span class="pc-item"><b>${fmt(scaled(q?.peStatic, v.scale), 2)}</b>${esc(t('val.peStatic'))}</span>
      <span class="pc-item is-on"><b>${fmt(v.pe, 2)}</b>${esc(t('val.peTtm'))}</span>
      <span class="pc-item"><b>${fmt(scaled(q?.peDyn, v.scale), 2)}</b>${esc(t('val.peDyn'))}</span>
      <span class="pc-tip" title="${esc(t('val.peCalibersTip'))}" aria-label="${esc(t('val.peCalibersTip'))}">ⓘ</span>
    </div>` : '';

  const charts = [];
  if (v.pbSeries) {
    charts.push(`<div class="card card-pad">${chartBand(v.pbSeries, {
      title: `${t('f.pb')} · ${t('val.weekly6y')}`,
      current: v.pb, valueFmt: (x) => x.toFixed(2),
    })}</div>`);
  }
  if (v.peSeries) {
    charts.push(`<div class="card card-pad">${chartBand(v.peSeries, {
      title: `${t('f.pe')} · ${t('val.weekly6y')}`,
      current: v.pe, valueFmt: (x) => x.toFixed(1),
    })}</div>`);
  }
  if (ySeries) {
    charts.push(`<div class="card card-pad">${chartBand(ySeries.map((p) => ({ date: p.date, value: p.yield })), {
      title: `${t('f.yield')} · ${t('val.weekly6yYield')}`,
      current: y, valueFmt: (x) => x.toFixed(2) + '%',
    })}</div>`);
  }

  return `<div class="view">
    <section>
      ${secHead(t('val.title'), stockName(stock))}
      ${stockPicker(code)}
      <div class="card card-pad"><div class="metrics">${metrics}</div>${peRow}</div>
    </section>
    ${charts.length ? `<section>
      ${secHead(t('val.bands'), t('val.pctTip'))}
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

  const cov = cashCoverage(code);
  const pq = profitQuality(code);

  const metrics = [
    metric({ k: t('qual.roe'), v: fmtPct(roeA, 2), s: latest?.q || '', cls: roeA >= 12 ? 'down' : roeA < 5 ? 'up' : '' }),
    metric({ k: t('qual.grossMargin'), v: fmtPct(latest?.grossMargin, 1) }),
    metric({ k: t('qual.profitYoY'), v: deltaHtml(latest?.profitYoY, { digits: 1 }) }),
    metric({ k: t('qual.revYoY'), v: deltaHtml(latest?.revYoY, { digits: 1 }) }),
    // 环比补在同比旁边：同比看「比去年这时候好没好」，环比看「最近一个季度
    // 是在加速还是在掉头」。只有同比时，连续两季的恶化会被一个还不错的
    // 同比数字盖住
    metric({ k: t('qual.profitQoQ'), v: deltaHtml(latest?.profitQoQ, { digits: 1 }) }),
    metric({ k: t('qual.revQoQ'), v: deltaHtml(latest?.revQoQ, { digits: 1 }) }),
    metric({ k: t('div.dpr'), v: fmtPct(dpr, 1), cls: dpr > 100 ? 'up' : '', tip: t('div.dprTip') }),
    // 这两个是本次补的主角：派息率只回答「赚的够不够分」，
    // 覆盖倍数回答「手里的现金够不够分」，含金量回答「赚的是不是真的」
    metric({
      k: t('qual.cashCover'), v: Number.isFinite(cov) ? `${fmt(cov, 2)}×` : dash,
      cls: cov < 1 ? 'up' : cov >= 1.5 ? 'down' : '', tip: t('qual.cashCoverTip'),
    }),
    metric({
      k: t('qual.profitQuality'), v: fmtPct(pq, 0),
      cls: pq < 0 ? 'up' : pq < 70 ? 'up' : '', tip: t('qual.profitQualityTip'),
    }),
    metric({ k: t('qual.eps'), v: fmt(epsTTM(code), 3) }),
    metric({ k: t('qual.deductEps'), v: fmt(ttmOf(code, 'deductEps'), 3), tip: t('qual.deductEpsTip') }),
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

  /**
   * 判定 → 词条的显式映射。别写成 t(`safe.${level}`) —— 拼出来的 key
   * 在源码里不以字面量出现，i18n 那条「死词条」护栏就永远扫不到它们，
   * 于是这四条即使哪天没人用了也不会被发现。护栏拦下过一次，这是修法。
   */
  const SAFE_VERDICT_KEY = {
    solid: 'safe.solid', watch: 'safe.watch',
    fragile: 'safe.fragile', unknown: 'safe.unknown',
  };

  /**
   * 分红可持续性体检。逐项列出，每项都带着那个可核对的数字 ——
   * 结论必须能被追回到具体某个数，否则它就只是一句口号。
   * 跑不了的检查照样列出来并写明「没有数据」，不悄悄少一行：
   * 少一行会让用户以为只做了四项检查，而不知道有一项是缺数据。
   */
  const safety = dividendSafety(code);
  const safeRows = safety.checks.map((c) => {
    const state = c.ok === null ? 'na' : c.ok ? 'ok' : 'no';
    const icon = c.ok === null ? '—' : c.ok ? '✓' : '✗';
    const text = c.ok === null ? t('safe.na') : t(c.key, c.vars);
    return `<li class="sf-${state}"><span class="si" aria-hidden="true">${icon}</span><span>${esc(text)}</span></li>`;
  }).join('');
  // 一票否决时把否决理由单列，否则用户会困惑「四项都通过了为什么是靠不住」
  const vetoKey = safety.level === 'fragile'
    ? (safety.checks.find((c) => c.id === 'cash' && c.ok === false) ? 'safe.vetoCash'
      : safety.checks.find((c) => c.id === 'quality' && c.ok === false && profitQuality(code) < 0) ? 'safe.vetoDeduct'
        : null)
    : null;
  const safeNote = safety.level === 'unknown'
    ? `<p class="sf-note">${esc(t('safe.short', { n: safety.ran }))}</p>`
    : vetoKey ? `<p class="sf-note">${esc(t(vetoKey))}</p>` : '';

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
      ${secHead(t('safe.title'), t('safe.hint'))}
      <div class="card card-pad">
        <div class="sf-head">
          <span class="sf-verdict sf-${safety.level}">${esc(t(SAFE_VERDICT_KEY[safety.level]))}</span>
          ${safety.level === 'unknown' ? '' :
            `<span class="sf-count">${esc(t('safe.count', { n: safety.passed, m: safety.ran }))}</span>`}
        </div>
        <ul class="sflist">${safeRows}</ul>
        ${safeNote}
      </div>
    </section>
    <section>
      ${secHead(t('flag.title'), t('flag.tip'))}
      <div class="card card-pad"><ul class="flaglist">${flagList}</ul></div>
    </section>
    <section>
      ${secHead(t('qual.trend'))}
      <div class="card card-pad">${trend}</div>
    </section>
    ${finRows ? `<section>
      ${secHead(t('qual.detail'))}
      <div class="card"><div class="tbl-wrap"><table class="tbl">
        <thead><tr>
          <th>${esc(t('qual.period'))}</th>
          <th>EPS</th><th>BPS</th><th>ROE</th>
          <th>${esc(t('qual.revYoY'))}</th><th>${esc(t('qual.profitYoY'))}</th>
          <th>${esc(t('qual.revenue'))}</th>
          <th>${esc(t('qual.profit'))}</th>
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

  // 录了成本价时，在阶梯上标出成本够到了哪一档。
  //
  // 只标「够得到的最高档」这一处：成本低于 5.5% 档的价格，必然也低于 4.5% 档
  // 的价格，三档全标等于把同一个事实说三遍。steps 已按档位从高到低排序，
  // 所以第一个满足的就是最严的那档。
  //
  // 成本是均价，无法还原每一批实际成交，因此只标位置，不声称这批已经买过。
  const myCost = positionOf(code)?.cost ?? null;
  const costIdx = myCost == null ? -1 : (ladder?.steps ?? []).findIndex((s) => myCost <= s.price);
  const steps = ladder ? ladder.steps.map((s, i) => `<div class="step${s.reached ? ' reached' : ''}${i === costIdx ? ' at-cost' : ''}">
    <span class="st">${s.tier}%</span>
    <span class="sp">${fmt(s.price, 2)}</span>
    <span class="sw">${s.weight}%</span>
    <span class="sn">${s.reached ? `✓ ${t('score.reached')}` : `↓ ${fmt(s.dropNeeded, 1)}%`}${i === costIdx ? ` <span class="cost-tag" title="${esc(t('score.costAtTip'))}">${esc(t('score.costAt', { v: fmt(myCost, 2) }))}</span>` : ''}</span>
  </div>`).join('') : '';

  // 持仓面板：只在录了股数时出现，没录就完全不占版面
  const pos = positionOf(code);
  const posPanel = pos ? `<section>
    ${secHead(t('pos.title'), t('pos.hint'))}
    <div class="card card-pad"><div class="grid grid-stats">
      ${statTile({ k: t('pos.shares'), v: fmt(pos.shares, 0), sub: pos.cost != null ? `${t('pos.cost')} ${fmt(pos.cost, 3)}` : t('pos.none') })}
      ${statTile({ k: t('pos.value'), v: fmtMoney(pos.value) })}
      ${statTile({
        k: t('pos.pnl'), v: fmtMoney(pos.pnl, { signed: true }), cls: dirClass(pos.pnl),
        sub: Number.isFinite(pos.pnlPct) ? fmtPctSigned(pos.pnlPct, 2) : '',
      })}
      ${statTile({
        k: t('pos.yieldOnCost'), v: fmtPct(pos.yieldOnCost, 2), cls: yieldClass(pos.yieldOnCost),
        sub: `${t('f.yieldNow')} ${fmtPct(currentYield(code), 2)}`, tip: t('pos.yieldOnCostTip'),
      })}
      ${statTile({
        k: t('pos.annualIncome'), v: fmtMoney(pos.annualDividend),
        sub: pos.annualDividend != null ? `${t('pos.afterTax')} ${fmtMoney(afterTaxYield(pos.annualDividend, State.taxTier, pos.code))}` : '',
      })}
    </div></div>
  </section>` : '';

  const flagList = sc.flags.length
    ? sc.flags.map((f) => `<li class="fl-${f.level}"><span class="fi" aria-hidden="true">${f.level === 'critical' ? '⛔' : '⚠'}</span><span>${esc(t(f.key, f.vars))}</span></li>`).join('')
    : `<li class="fl-none"><span class="fi" aria-hidden="true">✓</span><span>${esc(t('flag.none'))}</span></li>`;

  return `<div class="view">
    <section>
      ${secHead(t('score.total'), stockName(stock))}
      ${stockPicker(code)}
      ${pending || ''}
      <div class="card card-pad">
        <div class="scorecard" data-has-position="${pos ? '1' : '0'}">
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

    ${posPanel}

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
