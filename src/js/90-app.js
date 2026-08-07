/* ============================================================
   应用外壳：路由、主题、语言、刷新调度、事件
   ============================================================ */

const VIEWS = [
  { id: 'dashboard', key: 'nav.dashboard', render: () => viewDashboard() },
  { id: 'dividend',  key: 'nav.dividend',  render: () => viewDividend() },
  { id: 'valuation', key: 'nav.valuation', render: () => viewValuation() },
  { id: 'technical', key: 'nav.technical', render: () => viewTechnical() },
  { id: 'quality',   key: 'nav.quality',   render: () => viewQuality() },
  { id: 'scorecard', key: 'nav.scorecard', render: () => viewScorecard() },
  { id: 'manage',    key: 'nav.manage',    render: () => viewManage() },
];

/* ------------------------------ 主题 / 语言 ------------------------------ */

function applyTheme() {
  document.documentElement.dataset.theme = State.theme;
  document.documentElement.style.colorScheme = State.theme;
}

function applyLang() {
  const root = document.documentElement;
  root.dataset.lang = State.lang;
  root.lang = State.lang === 'en' ? 'en' : 'zh-CN';
  for (const n of $$('[data-i18n]')) n.textContent = t(n.dataset.i18n);
  const badge = $('#btnLang .lang-badge');
  if (badge) badge.textContent = State.lang === 'zh' ? '中' : 'EN';
  $('#boot .boot-text') && ($('#boot .boot-text').textContent = t('act.refreshing'));
}

/* ------------------------------ 顶栏 ------------------------------ */

function renderNav() {
  $('#modnav').innerHTML = VIEWS.map((v, i) => `
    <button type="button" data-view="${v.id}" ${State.view === v.id ? 'aria-current="page"' : ''}>
      <span class="nav-idx">${i + 1}</span>${esc(t(v.key))}
    </button>`).join('');
}

function renderMarketStatus() {
  const st = marketStatus();
  const node = $('#mktStatus');
  const label = { open: 'mkt.open', lunch: 'mkt.lunch', pre: 'mkt.pre', closed: 'mkt.closed' }[st];
  node.dataset.open = st === 'open' ? '1' : '0';
  $('.mkt-label', node).textContent = t(label);
  const ts = quoteTimestamp();
  $('.mkt-time', node).textContent = ts ? fmtTime(ts) : '';
  node.title = ts ? `${t('mkt.updated')} ${fmtTime(ts)}` : '';
}

function renderStaleBanner() {
  const b = $('#staleBanner');
  if (State.quoteFailed && State.lastQuoteAt) {
    b.hidden = false;
    b.innerHTML = `<span aria-hidden="true">⚠</span><span>${esc(t('mkt.stale'))} · ${fmtTime(quoteTimestamp())}</span>`;
  } else {
    b.hidden = true;
  }
}

/* ------------------------------ 渲染 ------------------------------ */

let renderQueued = false;
/**
 * 合并同一轮内的多次 render 调用。
 * 用 setTimeout 而非 requestAnimationFrame —— 后台标签页不合成帧，
 * rAF 回调可能永远不触发，页面会停在空白骨架上。
 */
function render() {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => {
    renderQueued = false;
    renderNav();
    renderMarketStatus();
    renderStaleBanner();
    const view = VIEWS.find((v) => v.id === State.view) || VIEWS[0];
    const main = $('#main');
    const keepScroll = main.dataset.view === view.id ? window.scrollY : 0;
    main.dataset.view = view.id;
    try {
      main.innerHTML = view.render();
    } catch (err) {
      console.error('[render]', err);
      main.innerHTML = `<div class="empty"><b>${esc(t('err.noData'))}</b><span>${esc(String(err && err.message || err))}</span></div>`;
    }
    if (keepScroll) window.scrollTo(0, keepScroll);
    afterRender();
  }, 0);
}

/** 渲染后需要 JS 介入的部分（图表等）由各视图自行挂钩 */
function afterRender() {
  if (typeof mountCharts === 'function') mountCharts();
}

function go(viewId) {
  if (!VIEWS.some((v) => v.id === viewId)) return;
  State.view = viewId;
  persist();
  render();
}

/* ------------------------------ 取数 ------------------------------ */

async function refreshQuotes({ silent = false } = {}) {
  const codes = [...State.watchlist.map((s) => s.code), ...INDICES.map((i) => i.code)];
  const btn = $('#btnRefresh');
  if (!silent) btn?.classList.add('is-busy');
  try {
    const q = await fetchQuotes(codes);
    if (!Object.keys(q).length) throw new Error('empty');
    for (const [code, v] of Object.entries(q)) {
      if (INDICES.some((i) => i.code === code)) State.data.indices[code] = v;
      else State.data.quotes[code] = v;
    }
    State.lastQuoteAt = Date.now();
    State.quoteFailed = false;
  } catch (err) {
    console.warn('[quotes]', err);
    State.quoteFailed = true;
    if (!silent) toast(t('err.quote'), true);
  } finally {
    if (!silent) btn?.classList.remove('is-busy');
    render();
  }
}

/** 分红与财报：日内基本不变，缓存 12 小时 */
async function refreshFundamentals() {
  const codes = State.watchlist.map((s) => s.code);
  if (!codes.length) return;
  const [div, fin] = await Promise.allSettled([fetchDividends(codes), fetchFinancials(codes)]);
  if (div.status === 'fulfilled') Object.assign(State.data.dividends, div.value);
  else console.warn('[dividends]', div.reason);
  if (fin.status === 'fulfilled') Object.assign(State.data.financials, fin.value);
  else console.warn('[financials]', fin.reason);
  render();
}

/** K 线按需加载，一只一只来，避免瞬间打满接口 */
async function loadKlines(codes, period = 'day') {
  for (const code of codes) {
    if (State.data.klines[code]?.[period]) continue;
    try {
      const bars = await fetchKline(code, period);
      (State.data.klines[code] ||= {})[period] = bars;
    } catch (err) {
      console.warn('[kline]', code, period, err);
      (State.data.klines[code] ||= {})[period] = [];
    }
  }
  render();
}

/* ------------------------------ 自动刷新 ------------------------------ */

let refreshTimer = null;
function scheduleRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.hidden) return;
    const st = marketStatus();
    if (st === 'open' || st === 'pre') refreshQuotes({ silent: true });
    else renderMarketStatus();
  }, CFG.refreshMs);
}

/* ------------------------------ 事件 ------------------------------ */

function bindEvents() {
  $('#btnTheme').addEventListener('click', () => {
    State.theme = State.theme === 'dark' ? 'light' : 'dark';
    applyTheme(); persist(); render();
  });

  $('#btnLang').addEventListener('click', () => {
    State.lang = State.lang === 'zh' ? 'en' : 'zh';
    applyLang(); persist(); render();
  });

  $('#btnRefresh').addEventListener('click', () => refreshQuotes());

  document.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-view]');
    if (nav) { go(nav.dataset.view); return; }

    const basis = e.target.closest('[data-basis]');
    if (basis) { State.basis = basis.dataset.basis; persist(); render(); return; }

    const tax = e.target.closest('[data-tax]');
    if (tax) { State.taxTier = tax.dataset.tax; persist(); render(); return; }

    const act = e.target.closest('[data-act]');
    if (act) { handleAction(act.dataset.act, act.dataset, e); return; }
  });

  // 手工编辑：change 事件（失焦或回车）才写入，避免边打字边重算
  document.addEventListener('change', (e) => {
    const inp = e.target.closest('[data-edit]');
    if (inp) {
      const v = parseFloat(inp.value);
      setOverride(inp.dataset.code, inp.dataset.edit, Number.isFinite(v) ? v : null);
      render();
      return;
    }
    if (e.target.id === 'bondYield') {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v)) { State.bondYield = v; persist(); render(); }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-edit]')) e.target.blur();
  });

  // 标签页重新可见时补一次行情
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ['open', 'pre'].includes(marketStatus())) refreshQuotes({ silent: true });
  });

  matchMedia('(prefers-color-scheme: light)').addEventListener('change', (ev) => {
    // 用户没手动切过主题时才跟随系统
    try { if (!JSON.parse(localStorage.getItem(APP.storeKey) || '{}').theme) {
      State.theme = ev.matches ? 'light' : 'dark'; applyTheme(); render();
    } } catch { /* 忽略 */ }
  });
}

function handleAction(act, data) {
  switch (act) {
    case 'reset':
      delete State.overrides[data.code];
      persist(); render();
      break;
    default:
      if (typeof handleViewAction === 'function') handleViewAction(act, data);
  }
}

/* ------------------------------ 启动 ------------------------------ */

async function boot() {
  restore();
  applyTheme();
  applyLang();
  bindEvents();

  $('#boot').hidden = true;
  $('#topbar').hidden = false;
  $('#main').hidden = false;
  $('#footer').hidden = false;
  applyLang();
  render();

  await refreshQuotes({ silent: true });
  scheduleRefresh();
  refreshFundamentals();
  loadKlines(State.watchlist.map((s) => s.code), 'week');
}

document.addEventListener('DOMContentLoaded', boot);
