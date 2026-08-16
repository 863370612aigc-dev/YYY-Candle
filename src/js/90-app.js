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
  { id: 'calendar',  key: 'nav.calendar',  render: () => viewCalendar() },
  { id: 'brief',     key: 'nav.brief',     render: () => viewBrief() },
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
  if (badge) badge.textContent = t('ui.langBadge');
  $('#boot .boot-text') && ($('#boot .boot-text').textContent = t('act.refreshing'));
}

/* ------------------------------ 顶栏 ------------------------------ */

/**
 * 角标上的序号就是快捷键号，两者同出一个 i —— 改动 VIEWS 的顺序时它们一起动，
 * 不会出现「角标写 3、按 3 却跳到别处」。键盘那一侧见 bindEvents 里的数字键分支。
 *
 * 序号对读屏用户是纯噪音（会被念成「1 驾驶舱」），快捷键该走 aria-keyshortcuts
 * 这个语义通道，所以把视觉角标 aria-hidden 掉。
 */
function renderNav() {
  $('#modnav').innerHTML = VIEWS.map((v, i) => `
    <button type="button" data-view="${v.id}" ${State.view === v.id ? 'aria-current="page"' : ''}
            aria-keyshortcuts="${i + 1}" title="${esc(t('nav.shortcut', { n: i + 1 }))}">
      <span class="nav-idx" aria-hidden="true">${i + 1}</span>${esc(t(v.key))}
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
 * innerHTML 被替换的那一瞬间为真。
 * 拆掉一个带焦点的输入框时浏览器会派发 focusout，跟用户主动离开长得一模一样
 * ——提交逻辑必须能把这两者分开，否则打了一半的内容会被当成提交。
 */
let renderingNow = false;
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
    // 属性名不能用 data-view：导航按钮也是 [data-view]，而点击处理器靠
    // closest('[data-view]') 认导航。#main 一旦带上同名属性，它就成了
    // 所有子元素的最近匹配，main 里每一次点击都会被当成「切模块」吞掉。
    const sameView = main.dataset.currentView === view.id;
    const keepScroll = sameView ? window.scrollY : 0;
    main.dataset.currentView = view.id;
    /**
     * 入场动画只在真的换了模块时放。
     *
     * 绑在 render 上是错的：交易时段每 15 秒刷一次行情就调一次 render，
     * 绑上去等于整页每 15 秒抖一下 —— 用户正在读的数字会自己往上跳一格，
     * 输入到一半的框也跟着晃。动效要么服务于「这是一次导航」，
     * 要么就别放。
     *
     * 先摘掉再挂上：连续切同一个模块（比如从驾驶舱点标的名跳评分卡、
     * 再点回来）时，类名一直在的话动画不会重放。
     */
    main.classList.remove('view-enter');
    if (!sameView) {
      void main.offsetWidth;   // 强制回流，让浏览器认这是一次新动画
      main.classList.add('view-enter');
      // 图表的描线动画自己记「这一轮播过没」，换页时归零 —— K 线是异步
      // 到货的，不能跟着 .view-enter 走（详见 60-charts.js 里的说明）
      if (typeof resetChartIntro === 'function') resetChartIntro();
    }
    // 必须赶在 innerHTML 被替换之前问 —— 元素一没，焦点信息也就没了
    captureSearchFocus();
    const typing = captureTyping();
    renderingNow = true;
    try {
      main.innerHTML = view.render();
    } catch (err) {
      console.error('[render]', err);
      main.innerHTML = `<div class="empty"><b>${esc(t('err.noData'))}</b><span>${esc(String(err && err.message || err))}</span></div>`;
    } finally {
      renderingNow = false;
    }
    if (keepScroll) window.scrollTo(0, keepScroll);
    restoreTyping(typing);
    afterRender();
  }, 0);
}

/**
 * 正在编辑的输入框：连值带光标一起接管过重渲染。
 *
 * 手工派息、实时价、档位、股数、成本价这些输入框只在 change（失焦或回车）
 * 时才写进 State —— 这是对的，边打字边重算会让页面抖成一团。但代价是：
 * 交易时段每 15 秒一次的行情刷新会整块换掉 #main，正在输入、还没提交的
 * 那半截值连同焦点一起没了。用户打「4.9」打到一半，眼看着输入框跳回旧值。
 *
 * 所以渲染前把它记下来，渲染后原样放回去。只认 #main 里带 id 的输入框
 * ——重渲染后要靠 id 找回同一个框；搜索框有自己的一套（Search.q 才是它的
 * 真值来源，还要连下拉一起恢复），不在这里重复处理。
 */
function captureTyping() {
  const a = document.activeElement;
  if (!a || a.id === SEARCH_ID || !a.id || !a.matches?.('#main input, #main textarea')) return null;
  return { id: a.id, value: a.value, start: a.selectionStart, end: a.selectionEnd };
}

function restoreTyping(snap) {
  if (!snap) return;
  const node = document.getElementById(snap.id);
  if (!node) return;
  node.value = snap.value;
  node.focus();
  // number 型输入框在部分浏览器上不支持选区操作，拿不到就算了
  try { node.setSelectionRange(snap.start, snap.end); } catch { /* 忽略 */ }
}

/** 渲染后需要实测几何、或需要把 DOM 状态装回去的部分 */
function afterRender() {
  mountCharts();
  mountLadders();
  // #main.innerHTML 被整块换掉，搜索框是全新元素：值、光标、焦点、下拉
  // 都要重新装回去，否则交易时段每 15 秒一次的行情刷新会打断用户输入
  mountSearch();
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
  // 即时测算的票不在自选股里，但它的卡片就摆在屏幕上 —— 不带上它，
  // 那张卡的价格会一直停在查询那一刻，股息率跟着一起僵住
  if (State.lookup?.code && !codes.includes(State.lookup.code)) codes.push(State.lookup.code);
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

/**
 * 分红与财报：日内基本不变，缓存 12 小时。
 *
 * 串行拉，不并发。两者都是打东财的重查询（财报那条 12 列 × pageSize 400），
 * 并发时会互相拖慢——实测在全新 origin 首次访问时，财报必被 12 秒超时掐掉，
 * 而分红总能成功。后果比超时本身更糟：质量维度整个缺失，评分被 blend()
 * 重新归一化后虚高（实测 58 → 69），界面上却看不出任何异常。
 *
 * 归一化虚高这条后来在 blend() 里加了「证据不到一半就不给分」的下限收口，
 * 但串行取数这条纪律仍然要守：少等几秒 ≠ 值得拿一维数据去换。
 */
async function refreshFundamentals(codes = State.watchlist.map((s) => s.code)) {
  if (!codes.length) return;
  // 分红与财报都按市场分流，两个 ...For 入口内部各自处理 A 股与港股。
  // 别在这里直接调 fetchDividends / fetchFinancials —— 那样港股会安静地
  // 拿到空数组，界面上表现为「这只票不分红」「质量维永远是缺」。
  for (const [key, list, fetcher] of [
    ['dividends', codes, fetchDividendsFor],
    ['financials', codes, fetchFinancialsFor],
  ]) {
    if (!list.length) continue;
    try {
      Object.assign(State.data[key], await withRetry(() => fetcher(list), key));
    } catch (err) {
      console.warn(`[${key}]`, err);
    }
    render();   // 拿到一份就刷一次，不等两份都齐
  }
}

/**
 * K 线按需加载，固定几路并发。
 *
 * 原来是一只一只串行，理由是「避免瞬间打满接口」——方向对，但代价没量过：
 * 十三只票两个周期就是 26 个请求，实测串行要 20.4 秒，是整个冷启动
 * （29 秒）的绝对大头。并发数是量出来的，不是拍的（见 CFG.klineConcurrency）：
 * 四路 7.5 秒，六路反而退回 10.6 秒 —— 服务端在四路以上开始节流。
 *
 * 每拿到几只就重渲染一次，界面渐进填充而不是空等一整批。
 * 同一 (code, period) 的并发请求用 inflight 去重。
 */
const klineInflight = new Set();

async function loadKlines(codes, period = 'day') {
  // 先把要拉的挑出来并占坑，再分给几路工人 —— 占坑和取数分开，
  // 否则两路工人可能同时认领同一只票
  const queue = codes.filter((code) => {
    if (State.data.klines[code]?.[period]) return false;
    const key = code + ':' + period;
    if (klineInflight.has(key)) return false;
    klineInflight.add(key);
    return true;
  });
  if (!queue.length) return;

  let got = 0;
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const code = queue[next++];
      try {
        (State.data.klines[code] ||= {})[period] = await fetchKline(code, period);
      } catch (err) {
        console.warn('[kline]', code, period, err);
        // 存空数组，避免视图反复重试同一个失败的请求
        (State.data.klines[code] ||= {})[period] = [];
      } finally {
        klineInflight.delete(code + ':' + period);
      }
      if (++got % 3 === 0) render();
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CFG.klineConcurrency, queue.length) }, worker),
  );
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
    // 限定到 button：导航项都是按钮，容器元素不该被误认成导航
    const nav = e.target.closest('button[data-view]');
    if (nav) { go(nav.dataset.view); return; }

    const basis = e.target.closest('[data-basis]');
    if (basis) { State.basis = basis.dataset.basis; persist(); render(); return; }

    const tax = e.target.closest('[data-tax]');
    if (tax) { State.taxTier = tax.dataset.tax; persist(); render(); return; }

    const act = e.target.closest('[data-act]');
    if (act) { handleAction(act.dataset.act, act.dataset, e); return; }
  });

  // 导入框是唯一一个「内容由用户提供、而非由 State 生成」的文本框：
  // 逐字记下来，否则下一次行情刷新会拿导出值把它盖掉
  document.addEventListener('input', (e) => {
    if (e.target.id === 'mgJson') mgJsonDraft = e.target.value;
  });

  /**
   * 手工编辑一律在「离开输入框」时才写入，避免边打字边重算。
   *
   * change 和 focusout 两个事件都接，因为光靠 change 会漏一种情况：
   * 交易时段的行情刷新会整块重建 #main，restoreTyping 能把用户输了一半的
   * 文本放回去，却放不回浏览器内部那个「用户改过」的脏标记 —— 于是新节点
   * 在浏览器眼里是「程序填的值」，失焦时根本不派发 change。
   * 用户看着框里是自己输的数，一按回车却毫无反应。
   *
   * focusout 兜住这一种。重复触发无害：写进去的值跟 State 里已有的一样时，
   * 那次 render 什么也不会变。
   */
  // 两个事件都要挡住「渲染拆节点」那一下：浏览器拆掉一个正在编辑的输入框时，
  // change 和 focusout 都会派发，跟用户主动离开长得一模一样。
  // 实测代价很具体：在「实时价」里打到一半的 45.03（本想输 4.5），
  // 撞上一次行情刷新就被当成提交，这只票的价格从此按 45.03 算。
  const onCommit = (e) => { if (!renderingNow) commitEdit(e); };
  document.addEventListener('change', onCommit);
  document.addEventListener('focusout', onCommit);

  function commitEdit(e) {
    const inp = e.target.closest?.('[data-edit]');
    if (inp) {
      const v = parseFloat(inp.value);
      setOverride(inp.dataset.code, inp.dataset.edit, Number.isFinite(v) ? v : null);
      render();
      return;
    }
    if (e.target.id === 'bondYield') {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v)) { State.bondYield = v; persist(); render(); }
      return;
    }

    // 管理页：每股派息与档位
    const mg = e.target.closest('[data-mg]');
    if (mg) {
      const code = mg.dataset.code;
      if (mg.dataset.mg === 'dps') {
        const v = parseFloat(mg.value);
        const stock = findStock(code);
        if (stock) stock.dps = Number.isFinite(v) ? v : null;
        // 管理页改的是「这只股票的手工基准值」，不是临时覆盖，因此清掉覆盖
        setOverride(code, 'dps', null);
      } else if (mg.dataset.mg === 'shares' || mg.dataset.mg === 'cost') {
        // 清空输入框或填 0 都表示「没录持仓」，统一收敛成 null
        const stock = findStock(code);
        if (stock) stock[mg.dataset.mg] = posNum(parseFloat(mg.value));
      } else if (mg.dataset.mg === 'tiers') {
        const list = mg.value.split(/[,，\s]+/).map(parseFloat)
          .filter((x) => Number.isFinite(x) && x > 0 && x <= 30);
        if (list.length >= 2) State.tiers[code] = [...new Set(list)].sort((a, b) => b - a);
        else delete State.tiers[code];
      }
      persist(); render();
      return;
    }

    // 管理页：建仓阶梯
    const ld = e.target.closest('[data-ld]');
    if (ld) {
      const i = +ld.dataset.idx;
      const sorted = State.ladder.slice().sort((a, b) => b.tier - a.tier);
      const target = sorted[i];
      const v = parseFloat(ld.value);
      if (target && Number.isFinite(v)) {
        target[ld.dataset.ld] = v;
        persist(); render();
      }
      return;
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-edit]')) e.target.blur();

    /**
     * 数字键 1~9 直达对应模块。
     *
     * 这不是新功能，是把一个一直摆在那儿的承诺兑现掉：导航按钮左边那个小角标
     * 从第一版起就印着 1~9，还专门给当前项换了强调色 —— 界面上长得就是快捷键，
     * 但在此之前全项目没有任何一处监听数字键，按下去毫无反应。
     * 和「日历里点标的名点了等于没点」是同一类账：界面许诺了，代码没接。
     *
     * 三道闸必须留着：
     * - 输入框里的数字是数据不是快捷键。手工派息、实时价、股数、成本价、档位
     *   全是 number 框，在里面敲 3 必须落进框里，而不是把页面跳走。
     * - 带修饰键的不接。Ctrl/Cmd+数字是浏览器的切标签页，抢了就是砸用户的手。
     * - 输入法组字中的不接。中文输入法用数字选候选词，isComposing 期间的数字
     *   属于那次组字，不属于我们。
     */
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    if (!/^[1-9]$/.test(e.key)) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    const view = VIEWS[+e.key - 1];
    if (!view) return;
    e.preventDefault();
    go(view.id);
  });

  // 浮标贴边修正依赖实测宽度，窗口尺寸变了要重算
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(mountLadders, 120);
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
  bindSearch();

  $('#boot').hidden = true;
  $('#topbar').hidden = false;
  $('#main').hidden = false;
  $('#footer').hidden = false;
  applyLang();
  render();

  // 打开分享链接换掉了股票池，其中某些标的的持仓记录也跟着没了 —— 当场说一声。
  // 这时 persist 还没发生，用户仍有机会用浏览器后退键回到自己的存档。
  if (State.droppedPositions.length) {
    const list = State.droppedPositions.map(stockName).join(t('ui.listSep'));
    toast(t('mg.droppedPositions', { list }), true);
  }

  await refreshQuotes({ silent: true });
  scheduleRefresh();
  await refreshFundamentals();

  // 周线供估值/股息分位，日线供技术面与评分。串行拉，界面渐进填充。
  const codes = State.watchlist.map((s) => s.code);
  await loadKlines(codes, 'week');
  await loadKlines(codes, 'day');
}

document.addEventListener('DOMContentLoaded', boot);
