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

/**
 * 组合概览磁贴。两种口径的数字含义完全不同，所以整组磁贴一起换，
 * 而不是在同一组里混着放 —— 免得用户把等权平均当成自己的实际收益。
 * 组合口径见 56-portfolio.js。
 */
function portfolioTiles(p) {
  const basisSub = t('div.basis') + ' · ' + t('div.basis' + State.basis[0].toUpperCase() + State.basis.slice(1));

  if (p.mode === 'equal') {
    return [
      statTile({ k: t('dash.count'), v: p.count }),
      statTile({ k: t('dash.avgYieldEqual'), v: fmtPct(p.avgYield, 2), cls: yieldClass(p.avgYield), sub: basisSub, tip: t('dash.equalTip') }),
      statTile({ k: t('dash.todayChg'), v: deltaHtml(p.avgChg), tip: t('dash.equalTip') }),
      statTile({ k: t('dash.metCount'), v: `${p.metCount}<span class="muted" style="font-size:.5em"> / ${p.count}</span>` }),
      statTile({ k: t('dash.avgScore'), v: Number.isFinite(p.avgScore) ? Math.round(p.avgScore) : dash, tip: t('score.totalTip') }),
    ].join('');
  }

  // 部分标的没录持仓（或没拿到行情）时，金额是不全的，必须说出来
  // 少算了就必须说出来。港币仓位不进人民币汇总（见 56-portfolio.js），
  // 不提一句的话，用户看到的组合市值会平白少一块而毫无线索
  const coverSub = p.foreignCount
    ? t('dash.foreignExcluded', { n: p.foreignCount })
    : (p.covered < p.count || p.priced < p.covered
      ? t('dash.coverPartial', { n: p.priced, m: p.count })
      : t('dash.coverAll', { n: p.covered }));

  return [
    statTile({ k: t('dash.mktValue'), v: fmtMoney(p.totalValue), sub: coverSub }),
    statTile({
      k: t('dash.pnl'), v: fmtMoney(p.pnl, { signed: true }), cls: dirClass(p.pnl),
      sub: Number.isFinite(p.pnlPct) ? `${fmtPctSigned(p.pnlPct, 2)} · ${t('dash.cost')} ${fmtMoney(p.totalCost)}` : '',
    }),
    statTile({
      k: t('dash.todayPnl'), v: fmtMoney(p.todayPnl, { signed: true }), cls: dirClass(p.todayPnl),
      sub: Number.isFinite(p.todayPnlPct) ? fmtPctSigned(p.todayPnlPct, 2) : '',
    }),
    statTile({
      k: t('dash.weightedYield'), v: fmtPct(p.weightedYield, 2), cls: yieldClass(p.weightedYield),
      sub: Number.isFinite(p.yieldOnCost) ? `${t('dash.yieldOnCost')} ${fmtPct(p.yieldOnCost, 2)}` : basisSub,
      tip: t('dash.weightedTip'),
    }),
    statTile({
      k: t('dash.annualIncome'), v: fmtMoney(p.annualDividend),
      sub: Number.isFinite(p.annualDividendAfterTax) ? `${t('pos.afterTax')} ${fmtMoney(p.annualDividendAfterTax)}` : '',
      tip: t('dash.incomeTip'),
    }),
    statTile({ k: t('dash.avgScore'), v: Number.isFinite(p.avgScore) ? Math.round(p.avgScore) : dash, tip: t('score.totalTip') }),
  ].join('');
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

    // 致命红旗逐条点名 —— 它们直接指向「这笔钱可能亏掉」的具体形态
    for (const f of sc.flags) {
      if (f.level === 'critical') {
        sigs.push({ rank: 0, code, stock, level: 'critical', text: t(f.key, f.vars) });
      }
    }
    // 其余等级（净利下滑、分红断档、被动高股息、ROE 偏低…）以前只在评分卡里，
    // 驾驶舱一个字都不提 —— 一只票可以一边攒着三条警告，一边在「今日信号」
    // 里静悄悄。逐条列会把信号区淹掉，所以这里只报一个数，点进去看明细。
    const minor = sc.flags.filter((f) => f.level !== 'critical');
    if (minor.length) {
      const worst = minor.some((f) => f.level === 'serious') ? 'serious' : 'warning';
      sigs.push({ rank: 3, code, stock, level: worst, text: t('dash.sigFlag', { n: minor.length }) });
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
      sigs.push({ rank: 4, code, stock, level: 'accent', text: t('dash.sigTop', { v: Math.round(sc.total) }) });
    }

    const next = nextExDividend(code);
    if (next?.noticeDate) {
      const days = -daysFromToday(next.noticeDate);
      if (days >= 0 && days <= 120) {
        sigs.push({ rank: 5, code, stock, level: '', text: t('dash.sigEx', { n: days }) });
      }
    }
  }

  return sigs.sort((a, b) => a.rank - b.rank).slice(0, 14);
}

function viewDashboard() {
  const p = portfolioStats();
  const held = p.mode === 'position';
  const sigs = todaySignals();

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
    const pos = held ? positionOf(code) : null;
    // 持仓列只在持仓口径下出现；没录这一只时留破折号，不是留空
    const posCells = held ? `
      <td class="mono">${pos ? fmtMoney(pos.value) : dash}</td>
      <td class="mono">${pos && Number.isFinite(pos.weight) ? Math.round(pos.weight) + '%' : dash}</td>
      <td class="mono ${dirClass(pos?.pnl)}">${pos ? fmtMoney(pos.pnl, { signed: true }) : dash}</td>
      <td class="mono ${pos ? yieldClass(pos.yieldOnCost) : ''}">${pos ? fmtPct(pos.yieldOnCost, 2) : dash}</td>` : '';
    return `<tr>
      <td><button class="link" data-act="focus" data-code="${esc(code)}">${esc(stockName(stock))}</button>
          <span class="muted mono" style="font-size:var(--fs-xxs)"> ${esc(code.slice(2))}</span></td>
      <td class="${dirClass(q?.changePct)}">${fmt(priceOf(code), 2)}</td>
      <td>${deltaHtml(q?.changePct)}</td>
      <td class="${yieldClass(y)}"><b>${fmtPct(y, 2)}</b></td>
      ${posCells}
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
      ${secHead(t('dash.portfolio'), held ? t('dash.basisPosition') : t('dash.basisEqual'))}
      <div class="grid grid-stats">${portfolioTiles(p)}</div>
    </section>

    <section>
      ${secHead(t('dash.signals'))}
      <div class="card card-pad"><ul class="siglist">${sigRows}</ul></div>
    </section>

    <section>
      ${secHead(t('dash.table'))}
      <div class="card"><div class="tbl-wrap"><table class="tbl">
        <thead><tr>
          <th>${esc(t('f.name'))}</th>
          <th>${esc(t('f.price'))}</th>
          <th>${esc(t('f.change'))}</th>
          <th>${esc(t('f.yield'))}</th>
          ${held ? `<th>${esc(t('pos.value'))}</th>
          <th>${esc(t('pos.weight'))}</th>
          <th>${esc(t('pos.pnl'))}</th>
          <th>${esc(t('pos.yieldOnCost'))}</th>` : ''}
          <th>${esc(t('val.pePct'))}</th>
          <th>${esc(t('val.pbPct'))}</th>
          <th>${esc(t('tech.pos52'))}</th>
          <th>${esc(t('f.spark52'))}</th>
          <th>${esc(t('score.total'))}</th>
          <th>${esc(t('f.verdict'))}</th>
          <th>${esc(t('flag.title'))}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div></div>
    </section>
  </div>`;
}
