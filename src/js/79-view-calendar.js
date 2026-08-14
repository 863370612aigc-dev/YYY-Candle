/* ============================================================
   模块 8 · 分红日历
   ------------------------------------------------------------
   两张表，同一份数据的两种看法：
     收入日历  未来 12 个月每个月能收到多少钱（要录了持仓才有金额）
     除息日历  接下来谁除息、每股派多少、把握有多大

   为什么只到月不到日、以及推算依据，见 51-schedule.js 顶部那段
   —— 一句话：待实施的方案根本没有除息日，日历只能建在历史节奏上，
   而历史节奏本身有 ±1~3 个月的抖动，排到日就是假精确。
   ============================================================ */

/**
 * 把握程度的角标。低把握的必须一眼看出来，否则用户会拿它当准数。
 * 词条 key 写成字面量而不是拼出来的 —— 拼出来的 key 既 grep 不到，
 * 也会被「没人用的词条」那条断言当成死词条误报。
 */
const CONF_BADGE = {
  high:   { cls: 'badge-good',    key: 'cal.confHigh' },
  medium: { cls: '',              key: 'cal.confMedium' },
  low:    { cls: 'badge-warning', key: 'cal.confLow' },
};

function confidenceBadge(ev) {
  const meta = CONF_BADGE[ev.confidence] || CONF_BADGE.low;
  const tip = ev.confidence === 'high' ? t('cal.confTipHigh') : t('cal.confTipLoose', { n: ev.spread });
  return `<span class="badge ${meta.cls}" title="${esc(tip)}">${esc(t(meta.key))}</span>`;
}

/** 月份标签：2026-07 → 「26年7月」／「Jul 26」 */
function monthLabel(month) {
  const [y, m] = month.split('-');
  return t('cal.month', { y: y.slice(2), m: +m });
}

/* ------------------------------ 收入日历 ------------------------------ */

function renderIncomeCalendar(buckets) {
  const withMoney = buckets.filter((b) => b.income > 0);
  const total = scheduleIncomeTotal(buckets);
  const afterTax = buckets.reduce((s, b) => s + b.incomeAfterTax, 0);
  const foreign = buckets.reduce((s, b) => s + b.foreign, 0);

  if (!withMoney.length) {
    // 没录持仓时这一页算不出金额。说清楚差什么，别只给一句「暂无数据」
    return `<section>
      ${secHead(t('cal.income'), t('cal.incomeHint'))}
      <div class="card card-pad"><div class="empty">
        <b>${esc(t('cal.needPosition'))}</b>
        <span>${esc(t('cal.needPositionHow'))}</span>
        <button class="btn btn-sm" data-view="manage">${esc(t('nav.manage'))}</button>
      </div></div>
    </section>`;
  }

  const peak = Math.max(...buckets.map((b) => b.income));
  const bars = buckets.map((b) => {
    const h = peak > 0 ? (b.income / peak) * 100 : 0;
    const names = b.events.filter((e) => e.money > 0).map((e) => stockName(e.stock)).join(t('ui.listSep'));
    const title = b.income > 0
      ? `${monthLabel(b.month)} · ${fmtMoney(b.income)}${names ? ' · ' + names : ''}`
      : `${monthLabel(b.month)} · ${t('cal.noneThisMonth')}`;
    return `<div class="cal-bar" title="${esc(title)}">
      <div class="cb-track"><div class="cb-fill" style="height:${h.toFixed(1)}%"></div></div>
      <div class="cb-val">${b.income > 0 ? esc(fmtMoney(b.income)) : ''}</div>
      <div class="cb-m">${esc(monthLabel(b.month))}</div>
    </div>`;
  }).join('');

  const rows = withMoney.map((b) => `<tr>
    <td class="dn-name">${esc(monthLabel(b.month))}</td>
    <td class="mono"><b>${esc(fmtMoney(b.income))}</b></td>
    <td class="mono muted">${esc(fmtMoney(b.incomeAfterTax))}</td>
    <td>${b.events.filter((e) => e.money > 0).map((e) => `<span class="cal-chip">${
      esc(stockName(e.stock))} ${esc(fmtMoney(e.money))}${e.status === 'pending' ? ' ★' : ''}</span>`).join('')}</td>
  </tr>`).join('');

  return `<section>
    ${secHead(t('cal.income'), t('cal.incomeHint'))}
    <div class="grid grid-stats" style="margin-bottom:var(--sp-4)">
      ${statTile({ k: t('cal.total12m'), v: fmtMoney(total), sub: `${t('pos.afterTax')} ${fmtMoney(afterTax)}`, tip: t('cal.totalTip') })}
      ${statTile({ k: t('cal.avgMonth'), v: fmtMoney(total / 12), sub: t('cal.avgMonthSub') })}
      ${statTile({ k: t('cal.payMonths'), v: `${withMoney.length}<span class="muted" style="font-size:.5em"> / 12</span>`,
        sub: withMoney.map((b) => monthLabel(b.month)).slice(0, 4).join(' ') })}
      ${foreign ? statTile({ k: t('cal.foreign'), v: foreign, sub: t('cal.foreignSub'), cls: 'muted' }) : ''}
    </div>
    <div class="card card-pad">
      <div class="cal-chart">${bars}</div>
      <div class="tbl-wrap" style="margin-top:var(--sp-5)"><table class="tbl tbl-dense">
        <thead><tr>
          <th class="dn-name">${esc(t('cal.monthCol'))}</th>
          <th>${esc(t('cal.pretax'))}</th>
          <th>${esc(t('pos.afterTax'))}</th>
          <th class="dn-name">${esc(t('cal.detail'))}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>
  </section>`;
}

/* ------------------------------ 除息日历 ------------------------------ */

function renderExCalendar(buckets) {
  const events = buckets.flatMap((b) => b.events);
  if (!events.length) {
    return `<section>
      ${secHead(t('cal.ex'), t('cal.exHint'))}
      <div class="card card-pad"><div class="empty"><b>${esc(t('err.noData'))}</b>
        <span>${esc(t('cal.exEmpty'))}</span></div></div>
    </section>`;
  }

  const groups = buckets.filter((b) => b.events.length).map((b) => {
    const rows = b.events.map((ev) => `<tr>
      <td class="dn-name">
        <button type="button" class="linkish" data-act="focus" data-code="${esc(ev.code)}">${esc(stockName(ev.stock))}</button>
        <code>${esc(ev.code)}</code>
      </td>
      <td class="mono"><b>${fmt(ev.dps, 4)}</b>${ev.currency !== BASE_CCY ? ` <span class="muted">${esc(ev.currency)}</span>` : ''}</td>
      <td class="mono">${ev.money != null ? esc(fmtMoney(ev.money)) : dash}</td>
      <td>${esc(ev.period === '12-31' ? t('cal.periodAnnual') : t('cal.periodInterim', { p: ev.period }))}</td>
      <td>${ev.status === 'pending'
        ? `<span class="badge badge-accent" title="${esc(t('cal.pendingTip'))}">${esc(t('cal.pending'))}</span>`
        : `<span class="badge">${esc(t('cal.projected'))}</span>`}</td>
      <td>${confidenceBadge(ev)}</td>
    </tr>`).join('');

    return `<div class="cal-group">
      <div class="cal-group-head">
        <b>${esc(monthLabel(b.month))}</b>
        <span class="muted">${esc(t('cal.nEvents', { n: b.events.length }))}</span>
        ${b.income > 0 ? `<span class="spacer"></span><span class="div-count">${esc(fmtMoney(b.income))}</span>` : ''}
      </div>
      <div class="tbl-wrap"><table class="tbl tbl-dense">
        <thead><tr>
          <th class="dn-name">${esc(t('f.name'))}</th>
          <th>${esc(t('f.dps'))}</th>
          <th>${esc(t('cal.myAmount'))}</th>
          <th>${esc(t('qual.period'))}</th>
          <th>${esc(t('f.verdict'))}</th>
          <th>${esc(t('cal.confidence'))}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>`;
  }).join('');

  return `<section>
    ${secHead(t('cal.ex'), t('cal.exHint'))}
    <div class="card card-pad cal-note">
      <span class="ic" aria-hidden="true">ⓘ</span>
      <span>${esc(t('cal.method'))}</span>
    </div>
    <div class="cal-groups">${groups}</div>
  </section>`;
}

function viewCalendar() {
  const buckets = scheduleByMonth({ months: 12 });
  return `<div class="view">
    ${renderIncomeCalendar(buckets)}
    ${renderExCalendar(buckets)}
  </div>`;
}
