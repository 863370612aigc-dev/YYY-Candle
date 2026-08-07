/* ============================================================
   模块 1 · 驾驶舱
   ============================================================ */

function renderIndexRibbon() {
  const cards = INDICES.map((idx) => {
    const q = State.data.indices[idx.code];
    const name = State.lang === 'en' ? idx.en : idx.zh;
    return `<div class="idx" title="${esc(name)} ${esc(idx.code)}">
      <div class="idx-name">${esc(name)}</div>
      <div class="idx-px ${dirClass(q?.changePct)}">${fmt(q?.price, 2)}</div>
      <div class="idx-chg">${deltaHtml(q?.changePct)}</div>
    </div>`;
  }).join('');
  return `<div class="idx-ribbon">${cards}</div>`;
}

/** 组合概览：以等权重看待自选股（没有持仓数量信息，等权是最诚实的口径） */
function portfolioSummary() {
  const list = State.watchlist;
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
  return {
    count: list.length,
    avgYield: avg(yields),
    avgChg: avg(chgs),
    metCount,
    avgScore: avg(scores),
  };
}

/**
 * 今日信号：只放「今天需要动作或注意」的东西。
 * 排序按紧要程度 —— 红旗在最前，其次是刚够到的买点。
 */
function todaySignals() {
  const sigs = [];
  const scored = State.watchlist
    .map((s) => ({ s, sc: scoreOf(s.code) }))
    .filter((x) => Number.isFinite(x.sc.total))
    .sort((a, b) => b.sc.total - a.sc.total);
  const topCodes = new Set(scored.slice(0, 3).map((x) => x.s.code));

  for (const stock of State.watchlist) {
    const code = stock.code;
    const y = currentYield(code);
    const price = priceOf(code);
    const tiers = tiersOf(code);
    const { active: dps } = dividendBases(code);
    const sc = scoreOf(code);

    for (const f of sc.flags) {
      if (f.level === 'critical') {
        sigs.push({ rank: 0, code, stock, level: 'critical', text: t(f.key, f.vars) });
      }
    }

    if (Number.isFinite(y)) {
      // 已达到的最高档位
      const met = tiers.filter((tr) => y >= tr);
      if (met.length) {
        sigs.push({ rank: 1, code, stock, level: 'good', text: t('dash.sigMet', { tier: Math.max(...met) }) });
      }
      // 距下一个更高档位很近
      const next = tiers.filter((tr) => tr > y).sort((a, b) => a - b)[0];
      if (next && dps && price) {
        const tp = targetPrice(dps, next);
        const need = ((price - tp) / price) * 100;
        if (need > 0 && need <= 3) {
          sigs.push({ rank: 2, code, stock, level: 'warning', text: t('dash.sigNear', { tier: next, pct: fmt(need, 1) }) });
        }
      }
    }

    if (topCodes.has(code) && Number.isFinite(sc.total) && sc.total >= 60) {
      sigs.push({ rank: 3, code, stock, level: 'accent', text: t('dash.sigTop', { v: Math.round(sc.total) }) });
    }

    const next = nextExDividend(code);
    if (next?.noticeDate) {
      const days = -daysFromToday(next.noticeDate);
      if (days >= 0 && days <= 120) {
        sigs.push({ rank: 4, code, stock, level: '', text: t('dash.sigEx', { n: days }) });
      }
    }
  }

  return sigs.sort((a, b) => a.rank - b.rank).slice(0, 14);
}

function viewDashboard() {
  const p = portfolioSummary();
  const sigs = todaySignals();

  const stats = [
    statTile({ k: t('dash.count'), v: p.count }),
    statTile({
      k: t('dash.avgYield'), v: fmtPct(p.avgYield, 2),
      cls: yieldClass(p.avgYield),
      sub: t('div.basis') + ' · ' + t('div.basis' + State.basis[0].toUpperCase() + State.basis.slice(1)),
    }),
    statTile({ k: t('dash.todayChg'), v: deltaHtml(p.avgChg), cls: '' }),
    statTile({ k: t('dash.metCount'), v: `${p.metCount}<span class="muted" style="font-size:.5em"> / ${p.count}</span>` }),
    statTile({ k: t('dash.avgScore'), v: Number.isFinite(p.avgScore) ? Math.round(p.avgScore) : dash, tip: t('score.totalTip') }),
  ].join('');

  const sigRows = sigs.length ? sigs.map((s) => `
    <li class="sig sig-${s.level || 'plain'}">
      <span class="sig-dot" aria-hidden="true"></span>
      <button class="sig-name" data-act="focus" data-code="${esc(s.code)}">${esc(stockName(s.stock))}</button>
      <span class="sig-text">${esc(s.text)}</span>
    </li>`).join('')
    : `<li class="sig sig-plain"><span class="sig-text muted">${esc(t('dash.noSignal'))}</span></li>`;

  // 组合速览表：一行一只，密度拉满
  const rows = State.watchlist.map((stock) => {
    const code = stock.code;
    const q = State.data.quotes[code];
    const y = currentYield(code);
    const sc = scoreOf(code);
    const v = valuationSnapshot(code);
    const tech = techOf(code);
    const bars = State.data.klines[code]?.week;
    const spark = bars?.length ? sparkline(bars.slice(-52).map((b) => b.close)) : '';
    const verdict = scoreVerdict(sc.total, sc.flags);
    return `<tr>
      <td><button class="link" data-act="focus" data-code="${esc(code)}">${esc(stockName(stock))}</button>
          <span class="muted mono" style="font-size:var(--fs-xxs)"> ${esc(code.slice(2))}</span></td>
      <td class="${dirClass(q?.changePct)}">${fmt(priceOf(code), 2)}</td>
      <td>${deltaHtml(q?.changePct)}</td>
      <td class="${yieldClass(y)}"><b>${fmtPct(y, 2)}</b></td>
      <td>${Number.isFinite(v.pePct) ? Math.round(v.pePct) + '%' : dash}</td>
      <td>${Number.isFinite(v.pbPct) ? Math.round(v.pbPct) + '%' : dash}</td>
      <td>${Number.isFinite(tech?.pos52) ? Math.round(tech.pos52) + '%' : dash}</td>
      <td class="spark-cell">${spark}</td>
      <td><b>${Number.isFinite(sc.total) ? Math.round(sc.total) : dash}</b></td>
      <td><span class="badge ${verdict.cls}">${esc(t(verdict.key))}</span></td>
      <td>${sc.flags.length ? `<span class="badge badge-${sc.flags[0].level}">${sc.flags.length}</span>` : ''}</td>
    </tr>`;
  }).join('');

  return `<div class="view">
    <section>
      ${secHead(t('dash.indices'))}
      ${renderIndexRibbon()}
    </section>

    <section>
      ${secHead(t('dash.portfolio'))}
      <div class="grid grid-stats">${stats}</div>
    </section>

    <section>
      ${secHead(t('dash.signals'))}
      <div class="card card-pad"><ul class="siglist">${sigRows}</ul></div>
    </section>

    <section>
      ${secHead(State.lang === 'zh' ? '组合速览' : 'Portfolio at a glance')}
      <div class="card"><div class="tbl-wrap"><table class="tbl">
        <thead><tr>
          <th>${esc(State.lang === 'zh' ? '标的' : 'Name')}</th>
          <th>${esc(t('f.price'))}</th>
          <th>${esc(t('f.change'))}</th>
          <th>${esc(t('f.yield'))}</th>
          <th>${esc(t('val.pePct'))}</th>
          <th>${esc(t('val.pbPct'))}</th>
          <th>${esc(t('tech.pos52'))}</th>
          <th>${esc(State.lang === 'zh' ? '52周' : '52w')}</th>
          <th>${esc(t('score.total'))}</th>
          <th>${esc(State.lang === 'zh' ? '结论' : 'Verdict')}</th>
          <th>${esc(t('flag.title'))}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div></div>
    </section>
  </div>`;
}
