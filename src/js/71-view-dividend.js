/* ============================================================
   模块 2 · 股息率工作台
   ============================================================ */

/** 股息率大字的分色档 */
function yieldClass(y) {
  if (!Number.isFinite(y)) return 'y-lo';
  if (y >= 5) return 'y-hi';
  if (y >= 4) return 'y-mid';
  return 'y-lo';
}

/**
 * 浮标位置（占轨道宽度的百分比）。
 * 档位值落在各格中心：最左格中心 10%，最右格中心 90%。
 */
function markerPos(y, tiers) {
  const hi = tiers[0], lo = tiers[tiers.length - 1];
  const n = tiers.length;
  const halfCell = 100 / n / 2;                 // 10% (n=5)
  const span = 100 - halfCell * 2;              // 80%
  if (!Number.isFinite(y) || hi === lo) return { pos: 50, clamped: false };
  const raw = halfCell + ((hi - y) / (hi - lo)) * span;
  return { pos: clamp(raw, 2, 98), clamped: raw < halfCell - 0.01 || raw > 100 - halfCell + 0.01 };
}

function renderLadder(code, dps, price, y) {
  const tiers = tiersOf(code);
  const { pos, clamped } = markerPos(y, tiers);

  const cells = tiers.map((tier, i) => {
    const tp = targetPrice(dps, tier);
    // 达标 ⟺ 当前股息率 ≥ 该档（等价于 当前价 ≤ 该档目标价）
    const met = Number.isFinite(y) && y >= tier - 1e-9;
    const dropPct = Number.isFinite(tp) && Number.isFinite(price) && price > 0
      ? ((price - tp) / price) * 100 : null;

    const note = met
      ? `<span class="note"><span aria-hidden="true">✓</span>${esc(t('div.met'))}</span>`
      : `<span class="note"><span aria-hidden="true">↓</span>${fmt(Math.abs(dropPct ?? NaN), 1)}%</span>`;

    // 浮标所在格：位置落在该格区间内
    const w = 100 / tiers.length;
    const here = pos >= i * w && pos < (i + 1) * w;

    const title = met
      ? `${tier}% ${t('div.met')} · ${t('f.target')} ${fmt(tp, 2)}`
      : `${tier}% · ${t('f.target')} ${fmt(tp, 2)} · ${t('div.unmet')} ${fmt(Math.abs(dropPct ?? NaN), 1)}%`;

    return `<div class="cell ${met ? 'met' : 'unmet'}${here ? ' here' : ''}" title="${esc(title)}">
      <span class="tier">${tier}%</span>
      <span class="price">${fmt(tp, 2)}</span>
      ${note}
    </div>`;
  }).join('');

  const bubble = `${fmt(price, 2)} / ${fmtPct(y, 2)}`;
  const markerTitle = `${t('div.marker')}: ${bubble}`;

  return `<div class="ladder">
    <div class="ladder-head">
      <span>${esc(t('div.tierHead'))}</span>
      <span>${tiers[0]}% → ${tiers[tiers.length - 1]}%</span>
    </div>
    <div class="ladder-track">
      <div class="marker${clamped ? ' is-clamped' : ''}" style="left:${pos.toFixed(2)}%"
           title="${esc(markerTitle)}">
        <span class="marker-bubble">${esc(bubble)}</span>
        <span class="marker-stem"></span>
        <span class="marker-tip"></span>
      </div>
    </div>
    <div class="ladder-cells" style="--n:${tiers.length}">${cells}</div>
  </div>`;
}

/**
 * @param stock  自选股条目，或即时测算临时拼出来的 { code, zh, en }
 * @param opts.preview  即时测算模式：卡片带「加入自选 / 关闭」而不是只有还原
 */
function renderDividendCard(stock, { preview = false } = {}) {
  const code = stock.code;
  const q = State.data.quotes[code];
  const price = priceOf(code);
  const bases = dividendBases(code);
  const dps = bases.active;
  const y = currentYield(code);

  const priceManual = hasOverride(code, 'price');
  const dpsManual = hasOverride(code, 'dps');

  const pct = yieldPercentile(code);
  const dpr = payoutRatio(code);
  const years = consecutiveDividendYears(code);
  const spread = yieldSpread(code);
  const next = nextExDividend(code);
  const isHk = marketOf(code) === 'hk';
  const afterTax = afterTaxYield(y, State.taxTier, code);
  // 港股不按持股期限分档，标签得说的是它自己那套规则，不能照抄左边的按钮
  const taxLabel = isHk ? 'div.taxHk'
    : { over1y: 'div.taxOver1y', '1m_1y': 'div.tax1m1y', under1m: 'div.taxUnder1m' }[State.taxTier];

  // 派息构成：财年口径下把「年报 + 中期」拆开展示，含待除息标记
  let dpsTip = '';
  if (bases.activeBasis === 'fy' && bases.fyGroup) {
    const parts = bases.fyGroup.parts
      .map((p) => `${p.period} ${p.dps.toFixed(4)}${p.pending ? `(${t('div.fyPending')})` : ''}`)
      .join(' + ');
    dpsTip = `${t('div.fyLabel', { y: bases.fyGroup.year })}: ${parts} = ${bases.fyGroup.sum.toFixed(4)}`;
  }

  const meta = [];
  meta.push(`<span class="mi"${dpsTip ? ` title="${esc(dpsTip)}"` : ''}><span>${esc(t('f.dps'))}</span><b>${fmt(dps, 4)}${
    bases.activeBasis === 'fy' && bases.fyGroup?.pendingSum > 0 ? ' <span class="badge badge-accent">★</span>' : ''
  }</b></span>`);
  if (bases.activeBasis === 'fy' && bases.fyGroup) {
    meta.push(`<span class="mi"><span>${esc(t('div.fyLabel', { y: bases.fyGroup.year }))}</span><b class="muted">${
      bases.fyGroup.parts.map((p) => p.dps.toFixed(4) + (p.pending ? '*' : '')).join(' + ')
    }</b></span>`);
  }
  if (Number.isFinite(afterTax)) {
    const taxTip = isHk ? `${t('div.taxHk')} — ${t('div.taxHkTip')}` : t(taxLabel);
    meta.push(`<span class="mi" title="${esc(taxTip)}"><span>${esc(t('div.afterTax'))}</span><b>${fmtPct(afterTax)}</b></span>`);
  }
  if (Number.isFinite(pct)) {
    meta.push(`<span class="mi" title="${esc(t('div.percentileTip', { p: Math.round(pct) }))}"><span>${esc(t('div.percentile'))}</span><b>${Math.round(pct)}%</b></span>`);
  }
  if (Number.isFinite(dpr)) {
    const bad = dpr > 100;
    meta.push(`<span class="mi" title="${esc(t('div.dprTip'))}"><span>${esc(t('div.dpr'))}</span><b class="${bad ? 'up' : ''}">${fmtPct(dpr, 1)}${bad ? ' ⚠' : ''}</b></span>`);
  }
  if (years > 0) {
    meta.push(`<span class="mi"><span>${esc(t('div.years'))}</span><b>${years}${esc(t('unit.year'))}</b></span>`);
  }
  if (Number.isFinite(spread)) {
    meta.push(`<span class="mi" title="${esc(t('div.spread'))} = ${fmtPct(y)} − ${fmtPct(State.bondYield)}"><span>${esc(t('div.spread'))}</span><b class="${spread > 0 ? 'down' : 'up'}">${fmtSigned(spread, 2)}pp</b></span>`);
  }
  if (Number.isFinite(q?.pe)) meta.push(`<span class="mi"><span>${esc(t('f.pe'))}</span><b>${fmt(q.pe, 1)}</b></span>`);
  if (Number.isFinite(q?.pb)) meta.push(`<span class="mi"><span>${esc(t('f.pb'))}</span><b>${fmt(q.pb, 2)}</b></span>`);
  if (next) {
    meta.push(`<span class="mi" title="${esc(next.profile || '')}"><span>${esc(t('div.nextEx'))}</span><b>+${fmt(next.dps, 4)} · ${esc(next.progress)}</b></span>`);
  }

  const diverge = bases.diverge ? `<div class="diverge">
      <span class="ic" aria-hidden="true">⚠</span>
      <span><b>${esc(t('div.diverge'))}</b> · ${esc(t('div.divergeMsg', {
        manual: fmt(bases.diverge.manual, 4),
        auto: fmt(bases.diverge.auto, 4),
        pct: fmtSigned(bases.diverge.pct, 1),
      }))}</span>
    </div>` : '';

  const owned = !!findStock(code);

  return `<article class="card dcard${preview ? ' dcard-preview' : ''}" data-code="${esc(code)}">
    <div class="dcard-top">
      <div class="dcard-id">
        <div class="dcard-name">
          <b>${esc(stockName(stock))}</b>
          <code>${esc(code)}</code>
          ${isHk ? `<span class="badge">${esc(t('div.mktHk'))}</span>` : ''}
          ${preview && owned ? `<span class="badge badge-good">${esc(t('sr.owned'))}</span>` : ''}
          ${priceManual || dpsManual ? `<span class="badge badge-manual">${esc(t('div.basisManual'))}</span>` : ''}
        </div>
        <div class="dcard-px">
          <span class="px ${dirClass(q?.changePct)}">${fmt(price, 2)}</span>
          ${deltaHtml(q?.changePct)}
        </div>
      </div>
      <div class="dcard-yield">
        <div class="y ${yieldClass(y)}">${Number.isFinite(y) ? y.toFixed(2) : dash}<span style="font-size:.44em">%</span></div>
        <div class="lbl">${esc(t('f.yieldNow'))}</div>
      </div>
    </div>

    <div class="dcard-meta">${meta.join('')}</div>
    ${diverge}
    ${renderLadder(code, dps, price, y)}
    ${renderDividendHistory(code)}

    <div class="dcard-edit">
      <div class="field">
        <label class="lbl-row" for="dps-${esc(code)}">
          ${esc(t('f.dps'))}${dpsManual ? ' <span class="badge badge-manual">M</span>' : ''}
        </label>
        <input class="input${dpsManual ? ' is-manual' : ''}" id="dps-${esc(code)}" type="number" step="0.0001" min="0"
               value="${Number.isFinite(dps) ? dps : ''}" data-edit="dps" data-code="${esc(code)}">
      </div>
      <div class="field">
        <label class="lbl-row" for="px-${esc(code)}">
          ${esc(t('f.price'))}${priceManual ? ' <span class="badge badge-manual">M</span>' : ''}
        </label>
        <input class="input${priceManual ? ' is-manual' : ''}" id="px-${esc(code)}" type="number" step="0.01" min="0"
               value="${Number.isFinite(price) ? price : ''}" data-edit="price" data-code="${esc(code)}">
      </div>
      <span class="spacer"></span>
      ${(priceManual || dpsManual)
        ? `<button class="btn btn-sm" data-act="reset" data-code="${esc(code)}">${esc(t('act.reset'))}</button>`
        : ''}
      ${preview ? `
        ${owned ? '' : `<button class="btn btn-sm btn-primary" data-act="adoptLookup">${esc(t('sr.adopt'))}</button>`}
        <button class="btn btn-sm" data-act="closeLookup">${esc(t('act.close'))}</button>` : ''}
    </div>
  </article>`;
}

/* ============================================================
   即时测算
   ------------------------------------------------------------
   客户要的核心动作只有一个：输进一个代码，立刻看到股息率。
   全 A 股五千余只，绝大多数不该也不会进自选股 —— 问完就走的查询
   不能要求先「添加」再「查看」再「删除」。

   这一段就是那条最短路径：搜索框 → 选中 → 完整股息卡。
   卡片本体复用 renderDividendCard，所以自选股里能看到的东西
   （派息构成、税后、分位、派息率、档位目标价、分红历史）
   在这里一样不少。
   ============================================================ */

/** 数据还在路上时先把卡片的骨架立起来，避免搜完一片空白 */
function lookupSkeleton(lk) {
  return `<article class="card dcard dcard-preview is-loading">
    <div class="dcard-top">
      <div class="dcard-id">
        <div class="dcard-name"><b>${esc(lk.name || lk.code)}</b><code>${esc(lk.code)}</code></div>
        <div class="dcard-px"><span class="px muted">${dash}</span></div>
      </div>
      <div class="dcard-yield">
        <div class="y y-lo">${dash}<span style="font-size:.44em">%</span></div>
        <div class="lbl">${esc(t('f.yieldNow'))}</div>
      </div>
    </div>
    <div class="sk-rows"><i></i><i></i><i></i></div>
    <div class="dcard-loading"><span class="sr-dots" aria-hidden="true"><i></i><i></i><i></i></span>${esc(t('sr.loading'))}</div>
  </article>`;
}

function renderLookup() {
  const lk = State.lookup;

  let body;
  if (!lk) {
    // 空态不是废话：它要回答「这个框能干什么」和「我上次查的那只呢」
    const chips = State.recent.length
      ? `<div class="lookup-recent"><span class="k">${esc(t('sr.recent'))}</span>${
        State.recent.map((r) => `<button type="button" class="chip" data-act="lookup"
          data-code="${esc(r.code)}" data-name="${esc(r.name)}">${esc(r.name || r.code)}</button>`).join('')
      }</div>`
      : '';
    body = `<div class="lookup-idle">
      <p>${esc(t('sr.idle'))}</p>
      ${chips}
    </div>`;
  } else if (lk.phase === 'error') {
    body = `<div class="lookup-err">
      <span class="ic" aria-hidden="true">⚠</span>
      <span><b>${esc(lk.name || lk.code)}</b> · ${esc(t(lk.error || 'sr.lookupFail'))}</span>
      <span class="spacer"></span>
      <button class="btn btn-sm" data-act="lookup" data-code="${esc(lk.code)}"
              data-name="${esc(lk.name)}">${esc(t('sr.retry'))}</button>
      <button class="btn btn-sm" data-act="closeLookup">${esc(t('act.close'))}</button>
    </div>`;
  } else if (lk.phase === 'quote') {
    body = lookupSkeleton(lk);
  } else {
    const stock = findStock(lk.code) || { code: lk.code, zh: lk.name, en: lk.name };
    /**
     * 行情到了、分红没到：股息率一定是空的，必须说明原因，
     * 否则用户会把「没取到数据」读成「这只票不分红」——结论正好相反。
     *
     * 三种「股息率是空的」必须分开说，它们的含义完全不同：
     *   error            取数失败了      → 重试能解决
     *   phase==='dividend'  还在路上      → 等几秒就有
     *   以上都不是        取到了、确实没有 → 这才是「这票不分红」
     *
     * 前两种曾经一起掉进第三种。实测代价很具体：查贵州茅台（客户最可能拿来
     * 试的那只），头几秒界面斩钉截铁地说「查不到任何分红记录…不分红的票
     * 不适合用本工具评估」，六秒后才换成真实的 3.87%、连续分红 25 年。
     * 一个专做股息的工具，把茅台判成不分红，比慢几秒严重得多。
     *
     * 判定顺序是「先看有没有数据」而不是「先看阶段」：自选股里的票分红
     * 早就缓存好了，这时虽然仍处于 dividend 阶段，却没有任何理由再提示加载。
     */
    const hasDiv = State.data.dividends[lk.code]?.some((r) => r.dps > 0);
    const note = lk.error ? { ic: '⚠', key: lk.error }
      : hasDiv ? null
        : lk.phase === 'dividend' ? { ic: '⏳', key: 'sr.divLoading' }
          : { ic: 'ⓘ', key: 'sr.noDividend' };
    const warn = note
      ? `<div class="diverge"><span class="ic" aria-hidden="true">${note.ic}</span><span>${esc(t(note.key))}</span></div>`
      : '';
    body = warn + renderDividendCard(stock, { preview: true });
  }

  return `<section class="lookup">
    ${secHead(t('sr.title'), t('sr.subtitle'))}
    <div class="card card-pad lookup-bar">
      ${renderSearchBox({ mode: 'look', hint: t('sr.hint'), big: true })}
    </div>
    ${body}
  </section>`;
}

/**
 * 分红历史 + 除息倒计时。
 *
 * 这些数据一直都拿到手了（fetchDividends 取的是全历史，含尚未除息的预案），
 * 但此前只用来算合计，明细从没露过面 —— 而「下一笔什么时候到账、过去几年
 * 分得稳不稳」恰恰是股息投资者每天要查的东西，本来就该在这儿看到。
 *
 * 默认折叠：一屏十几只票，全展开会把档位阶梯挤下去。
 */
function renderDividendHistory(code) {
  const recs = (State.data.dividends[code] || []).filter((r) => r.dps > 0);
  if (!recs.length) return '';

  const open = State.divHistory[code] === true;
  const next = nextExDividend(code);

  /* —— 下次除息 —— */
  let countdown;
  if (!next) {
    // 港股这个源只收录已实施的分红，「暂无待实施方案」在这里会被读成
    // 「公司最近不打算分红」——完全是另一个意思，必须说明是数据源的边界
    countdown = marketOf(code) === 'hk'
      ? `<span class="muted" title="${esc(t('div.hkNoPlan'))}">${esc(t('div.noPlan'))} <span aria-hidden="true">ⓘ</span></span>`
      : `<span class="muted">${esc(t('div.noPlan'))}</span>`;
  } else {
    // 预案往往只有公告日、还没定除息日，这时只能说「已公告待实施」
    const days = next.exDate ? daysFromToday(next.exDate) : null;
    const when = days == null ? esc(t('div.pending'))
      : days >= 0 ? esc(t('div.exIn', { n: days }))
      : esc(t('div.exPassed'));
    countdown = `<b>+${fmt(next.dps, 4)}</b> · ${when}${
      next.progress ? ` <span class="muted">${esc(next.progress)}</span>` : ''}`;
  }

  /* —— 历史明细：按除息日倒序，最近的在上 —— */
  const rows = recs.slice(0, open ? 40 : 0).map((r) => {
    const done = !!r.exDate;
    return `<tr>
      <td class="mono">${esc(r.reportDate || r.period || dash)}${
        r.special ? ` <span class="badge" title="${esc(t('div.hkSpecialTip'))}">${esc(t('div.hkSpecial'))}</span>` : ''}</td>
      <td class="mono"><b>${fmt(r.dps, 4)}</b></td>
      <td class="mono">${esc(r.exDate || dash)}</td>
      <td><span class="badge ${done ? 'badge-good' : 'badge-accent'}">${
        esc(t(done ? 'div.implemented' : 'div.pending'))}</span></td>
    </tr>`;
  }).join('');

  return `<div class="dhist${open ? ' is-open' : ''}">
    <div class="dhist-head">
      <span class="dhist-next"><span class="k">${esc(t('div.nextEx'))}</span>${countdown}</span>
      <button class="btn btn-sm" data-act="toggleHistory" data-code="${esc(code)}"
              aria-expanded="${open}">${esc(t(open ? 'act.collapse' : 'act.expand'))} · ${
        esc(t('div.history'))} (${recs.length})</button>
    </div>
    ${open ? `<div class="tbl-wrap"><table class="tbl tbl-sm">
      <thead><tr>
        <th>${esc(t('qual.period'))}</th>
        <th>${esc(t('f.dps'))}</th>
        <th>${esc(t('div.exDate'))}</th>
        <th>${esc(t('f.verdict'))}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : ''}
  </div>`;
}

/**
 * 浮标气泡贴边修正。
 * 气泡默认以浮标为中心，浮标滑到两端时会横向溢出卡片。
 * 宽度依赖语言与数值位数，只能渲染后实测再纠偏。
 */
function mountLadders() {
  for (const track of $$('.ladder-track')) {
    const marker = $('.marker', track);
    const bubble = $('.marker-bubble', marker || track);
    if (!marker || !bubble) continue;

    bubble.style.translate = '';                  // 先清掉上一轮的修正再测量
    const tw = track.getBoundingClientRect();
    const bw = bubble.getBoundingClientRect();
    if (!tw.width || !bw.width) continue;

    const overLeft = tw.left - bw.left;
    const overRight = bw.right - tw.right;
    if (overLeft > 0) bubble.style.translate = `${overLeft.toFixed(1)}px 0`;
    else if (overRight > 0) bubble.style.translate = `${(-overRight).toFixed(1)}px 0`;
  }
}

/* ============================================================
   排列：排序 / 筛选 / 紧凑
   ------------------------------------------------------------
   十二只票就要滑很久，加到几十只时「一张张翻过去找」根本不是可行的读法。
   这三件事各自回答一个具体问题：
     排序 —— 现在哪只最便宜？（股息率 / 相对自身历史的分位）
     筛选 —— 哪些已经能买了？（至少踩到一档）
     紧凑 —— 我要一眼扫完全部，不看档位阶梯。
   ============================================================ */

/**
 * 每种排序自带一个「合理的默认方向」：股息率当然是高的在前，
 * 而距下一档是差得少的在前，派息率是低的在前（低 = 分红更可持续）。
 * 用户点第二下才反向。
 */
const DIV_SORTS = [
  { id: 'custom', key: 'div.sortCustom', dir: 1,  value: null },
  { id: 'yield',  key: 'div.sortYield',  dir: -1, value: (c) => currentYield(c) },
  { id: 'pct',    key: 'div.sortPct',    dir: -1, value: (c) => yieldPercentile(c) },
  { id: 'gap',    key: 'div.sortGap',    dir: 1,  value: (c) => gapToNextTier(c) },
  { id: 'dpr',    key: 'div.sortDpr',    dir: 1,  value: (c) => payoutRatio(c) },
];

const divSortDef = (id = State.divSort) => DIV_SORTS.find((s) => s.id === id) || DIV_SORTS[0];

/** 按当前排序/筛选取要显示的标的 */
function dividendRows() {
  const filters = {
    all: () => true,
    met: (s) => meetsAnyTier(s.code),
    held: (s) => Number.isFinite(s.shares) && s.shares > 0,
  };
  const rows = State.watchlist.filter(filters[State.divFilter] || filters.all);

  const def = divSortDef();
  if (!def.value) return rows;
  const dir = State.divSortDir;
  // 取不到值的排在最后，无论升降序 —— 一堆破折号顶在最前面没有任何意义
  return rows.slice().sort((a, b) => {
    const [x, y] = [def.value(a.code), def.value(b.code)];
    const [xn, yn] = [!Number.isFinite(x), !Number.isFinite(y)];
    if (xn || yn) return xn && yn ? 0 : (xn ? 1 : -1);
    return (x - y) * dir;
  });
}

/** 紧凑视图：一只票一行，不画档位阶梯 */
function renderDenseTable(rows) {
  const body = rows.map((s) => {
    const code = s.code;
    const q = State.data.quotes[code];
    const y = currentYield(code);
    const gap = gapToNextTier(code);
    const pct = yieldPercentile(code);
    const met = meetsAnyTier(code);
    return `<tr>
      <td class="dn-name">
        <button type="button" class="linkish" data-act="focus" data-code="${esc(code)}">${esc(stockName(s))}</button>
        <code>${esc(code)}</code>
      </td>
      <td class="mono">${fmt(priceOf(code), 2)}</td>
      <td>${deltaHtml(q?.changePct)}</td>
      <td class="mono"><b class="${met ? 'down' : ''}">${fmtPct(y)}</b></td>
      <td class="mono">${fmtPct(afterTaxYield(y, State.taxTier, code))}</td>
      <td class="mono">${Number.isFinite(pct) ? Math.round(pct) + '%' : dash}</td>
      <td class="mono">${fmt(dividendBases(code).active, 4)}</td>
      <td class="mono">${Number.isFinite(payoutRatio(code)) ? fmtPct(payoutRatio(code), 0) : dash}</td>
      <td class="mono">${
        gap === 0 ? `<span class="badge badge-good">${esc(t('div.topTier'))}</span>`
        : Number.isFinite(gap) ? `↓${fmt(gap, 1)}%` : dash}</td>
    </tr>`;
  }).join('');

  return `<div class="card tbl-wrap"><table class="tbl tbl-dense">
    <thead><tr>
      <th class="dn-name">${esc(t('f.name'))}</th>
      <th>${esc(t('f.price'))}</th>
      <th>${esc(t('dash.todayChg'))}</th>
      <th>${esc(t('f.yieldNow'))}</th>
      <th>${esc(t('div.afterTax'))}</th>
      <th>${esc(t('div.percentile'))}</th>
      <th>${esc(t('f.dps'))}</th>
      <th>${esc(t('div.dpr'))}</th>
      <th>${esc(t('div.sortGap'))}</th>
    </tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

function renderDivToolbar(shown, total) {
  const metCount = State.watchlist.filter((s) => meetsAnyTier(s.code)).length;

  const sortBtn = (s) => {
    const on = State.divSort === s.id;
    // 方向箭头只画在当前生效的那一项上 —— 五个箭头一起亮，用户读不出哪个在起作用
    const arrow = on && s.value ? `<span class="arrow" aria-hidden="true">${State.divSortDir === -1 ? '▼' : '▲'}</span>` : '';
    return `<button type="button" data-act="divSort" data-sort="${s.id}" aria-pressed="${on}">${esc(t(s.key))}${arrow}</button>`;
  };
  const filterBtn = (id, key) => `<button type="button" data-act="divFilter" data-filter="${id}"
      aria-pressed="${State.divFilter === id}">${esc(t(key))}</button>`;

  return `<div class="div-toolbar">
    <span class="lab">${esc(t('div.sort'))}</span>
    <div class="seg">${DIV_SORTS.map(sortBtn).join('')}</div>
    <span class="lab">${esc(t('div.filter'))}</span>
    <div class="seg">
      ${filterBtn('all', 'div.filterAll')}
      ${filterBtn('met', 'div.filterMet')}
      ${filterBtn('held', 'div.filterHeld')}
    </div>
    <span class="spacer"></span>
    <span class="div-count">${esc(t('div.countMet', { met: metCount, total }))}${
      shown !== total ? ` · ${esc(t('div.countShown', { n: shown }))}` : ''}</span>
    <button type="button" class="btn btn-sm" data-act="divDense" aria-pressed="${State.divDense}">
      ${esc(t(State.divDense ? 'div.viewCards' : 'div.viewDense'))}
    </button>
  </div>`;
}

function viewDividend() {
  const basisBtn = (id, key, tip) => `<button type="button" data-basis="${id}"
      aria-pressed="${State.basis === id}" title="${esc(t(tip))}">${esc(t(key))}</button>`;

  const bar = `<div class="basis-bar">
    <span class="lab">${esc(t('div.basis'))}</span>
    <div class="seg">
      ${basisBtn('fy', 'div.basisFy', 'div.basisFyTip')}
      ${basisBtn('ttm', 'div.basisTtm', 'div.basisTtmTip')}
      ${basisBtn('manual', 'div.basisManual', 'div.basisManualTip')}
    </div>
    <span class="lab">${esc(t('div.afterTax'))}</span>
    <div class="seg">
      <button type="button" data-tax="over1y" aria-pressed="${State.taxTier === 'over1y'}">${esc(t('div.taxOver1y'))}</button>
      <button type="button" data-tax="1m_1y" aria-pressed="${State.taxTier === '1m_1y'}">${esc(t('div.tax1m1y'))}</button>
      <button type="button" data-tax="under1m" aria-pressed="${State.taxTier === 'under1m'}">${esc(t('div.taxUnder1m'))}</button>
    </div>
    <span class="spacer"></span>
    <div class="field" style="width:118px">
      <label for="bondYield">${esc(t('div.spread'))} · 10Y %</label>
      <input class="input" id="bondYield" type="number" step="0.05" min="0" value="${State.bondYield}">
    </div>
  </div>`;

  const rows = dividendRows();
  let body;
  if (!rows.length) {
    body = `<div class="empty"><b>${esc(t('div.emptyFilter'))}</b>
      <button class="btn btn-sm" data-act="divFilter" data-filter="all">${esc(t('div.filterAll'))}</button></div>`;
  } else if (State.divDense) {
    body = renderDenseTable(rows);
  } else {
    // 显式包一层，别写成 .map(renderDividendCard) —— map 会把下标塞进
    // 第二个参数（选项对象）的位置，今后往里加一个默认为真的开关就会出事
    body = `<div class="grid grid-cards">${rows.map((s) => renderDividendCard(s)).join('')}</div>`;
  }

  return `<div class="view">
    ${renderLookup()}
    <section>
      ${secHead(t('div.title'), t('div.hint'))}
      ${bar}
      ${renderDivToolbar(rows.length, State.watchlist.length)}
      ${body}
    </section>
  </div>`;
}
