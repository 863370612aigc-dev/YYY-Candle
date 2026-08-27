/* ============================================================
   标的搜索 + 即时测算
   ------------------------------------------------------------
   全 A 股五千余只，让用户记住六位代码是不现实的，把票一只只加进
   自选股才能看到股息率同样不现实 —— 大多数时候用户只想问一句
   「这只票现在股息率多少」，问完就走。

   于是这里做两件事：

     1. 一个搜索框，名称 / 全拼 / 简拼 / 代码都能落到标的上；
     2. 选中即算 —— 不进自选股，直接在股息页顶部长出一张完整的
        股息卡（派息构成、税后、分位、派息率、档位目标价、分红历史），
        看完可以「加入自选」，也可以直接关掉。

   两个入口共用这一套组件，靠输入框上的 data-search-mode 区分落点：
     look  即时测算（股息页）
     add   直接加入自选股（管理页）

   界面上的两个硬约束，都是被真实故障逼出来的：

   · 下拉必须直接写 DOM，不能走 render()。后者整块替换 #main.innerHTML，
     输入框会被重建，焦点与光标全丢，边打字边搜索根本没法用。
   · 但 render() 仍会因为别的原因发生 —— 交易时段每 15 秒刷一次行情就
     调一次。所以每次渲染后必须由 mountSearch() 把输入框的值、光标、
     焦点和下拉状态原样装回去，否则用户打字打到一半就被行情刷新吞掉。
   ============================================================ */

const SEARCH_ID = 'stkSearch';
const RESULTS_ID = 'stkResults';

const Search = {
  q: '',
  /** 当前下拉里的条目：搜索结果或最近查过 */
  hits: [],
  /** 键盘高亮项下标，-1 表示没有选中 */
  idx: -1,
  /** 竞态令牌：慢查询晚回来时不许覆盖新查询的结果 */
  seq: 0,
  timer: null,
  /** idle（未搜索/展示最近） | loading | done | error */
  status: 'idle',
  mode: 'look',
  focused: false,
  caret: 0,
};

/* ------------------------------ 结构 ------------------------------ */

/**
 * 搜索框。同一时刻页面上只会有一个（两个视图不会同时渲染），
 * 所以用固定 id，事件全部委托到 document，跨 render() 存活。
 */
function renderSearchBox({ mode = 'look', label = '', hint = '', big = false } = {}) {
  return `<div class="stk-search${big ? ' is-big' : ''}" data-search-root>
    ${label ? `<label class="sr-label" for="${SEARCH_ID}">${esc(label)}</label>` : ''}
    <div class="sr-field">
      <span class="sr-ico" aria-hidden="true">⌕</span>
      <input class="input sr-input" id="${SEARCH_ID}" type="text"
             placeholder="${esc(hint)}" autocomplete="off" spellcheck="false"
             role="combobox" aria-expanded="false" aria-controls="${RESULTS_ID}"
             aria-autocomplete="list" aria-label="${esc(label || t('sr.label'))}"
             data-search-mode="${esc(mode)}">
      <span class="sr-busy" aria-hidden="true" hidden></span>
      <button class="sr-clear" type="button" data-search-clear hidden
              aria-label="${esc(t('sr.clear'))}" title="${esc(t('sr.clear'))}">×</button>
    </div>
    <div class="sr-panel" id="${RESULTS_ID}" role="listbox"
         aria-label="${esc(t('sr.results'))}" hidden></div>
  </div>`;
}

/**
 * 一条候选。已在自选股里的仍然列出但不可选，比直接隐藏好 —— 否则用户会以为没搜到。
 *
 * 港股要标出来。它跟 A 股在这张列表里长得一模一样，但选中之后是另一套东西：
 * 港币计价、20% 股息税、末期/中期而不是年度分红 —— 让人看完卡片才反应过来
 * 「哦这是港股」，前面读到的每个数字都得重读一遍。
 */
function hitRow(h, i) {
  const owned = !!findStock(h.code);
  const dead = owned && Search.mode === 'add';
  const hk = (h.kind || marketOf(h.code)) === 'hk';
  return `<button type="button" class="sr-hit${i === Search.idx ? ' is-active' : ''}${dead ? ' is-owned' : ''}"
    role="option" aria-selected="${i === Search.idx}" tabindex="-1"
    data-hit-idx="${i}" ${dead ? 'disabled' : ''}>
    <span class="hn">${esc(h.name || h.code)}</span>
    <code class="hc">${esc(h.code)}</code>
    ${hk ? `<span class="hm">${esc(t('sr.mktHk'))}</span>` : '<span class="hm"></span>'}
    ${h.pinyin ? `<span class="hp">${esc(h.pinyin)}</span>` : '<span class="hp"></span>'}
    ${owned ? `<span class="badge">${esc(t('sr.owned'))}</span>` : ''}
  </button>`;
}

function searchPanelHtml() {
  if (Search.status === 'loading' && !Search.hits.length) {
    return `<div class="sr-msg"><span class="sr-dots" aria-hidden="true"><i></i><i></i><i></i></span>${esc(t('sr.searching'))}</div>`;
  }
  if (Search.status === 'error') {
    return `<div class="sr-msg sr-msg-err">${esc(t('sr.failed'))}</div>`;
  }
  if (Search.hits.length) {
    const head = Search.status === 'idle'
      ? `<div class="sr-head"><span>${esc(t('sr.recent'))}</span>
           <button type="button" class="sr-mini" data-search-forget>${esc(t('sr.forget'))}</button></div>`
      : '';
    return head + Search.hits.map(hitRow).join('') +
      `<div class="sr-foot">${esc(t('sr.tip'))}</div>`;
  }
  // 搜过了但一条都不剩，跟「还没开始搜」是两回事。泛词（「银行」）会被
  // smartbox 排满 ETF，滤掉后就空了 —— 留个空白下拉用户只会以为接口坏了。
  if (Search.status === 'done') return `<div class="sr-nohit">${esc(t('sr.noHit'))}</div>`;
  return '';
}

/** 只重画下拉，不碰输入框本身 */
function renderSearchPanel() {
  const box = $('#' + RESULTS_ID);
  const input = $('#' + SEARCH_ID);
  if (!box) return;
  const html = searchPanelHtml();
  box.innerHTML = html;
  box.hidden = !html;
  input?.setAttribute('aria-expanded', html ? 'true' : 'false');
  if (input) {
    $('.sr-busy', input.parentNode).hidden = Search.status !== 'loading';
    $('.sr-clear', input.parentNode).hidden = !Search.q;
  }
  // 键盘翻到视野外的条目要跟着滚
  const active = $('.sr-hit.is-active', box);
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
}

/** 收起下拉并丢弃在途查询 */
function resetSearch({ keepQuery = false } = {}) {
  Search.seq++;
  clearTimeout(Search.timer);
  Search.hits = [];
  Search.idx = -1;
  Search.status = 'idle';
  if (!keepQuery) {
    Search.q = '';
    const input = $('#' + SEARCH_ID);
    if (input) input.value = '';
  }
  renderSearchPanel();
}

/** 输入框为空时展示最近查过的标的，一键回看 */
function showRecent() {
  Search.hits = State.recent.map((r) => ({ ...r, recent: true }));
  Search.idx = -1;
  Search.status = 'idle';
  renderSearchPanel();
}

/* ------------------------------ 取数 ------------------------------ */

async function runSearch(q) {
  const mine = ++Search.seq;
  Search.status = 'loading';
  renderSearchPanel();
  try {
    const hits = await searchStocks(q, { limit: CFG.searchLimit });
    if (mine !== Search.seq) return;
    Search.hits = hits;
    Search.idx = hits.length ? 0 : -1;
    Search.status = 'done';
  } catch (err) {
    if (mine !== Search.seq) return;
    console.warn('[search]', err);
    Search.hits = [];
    Search.idx = -1;
    Search.status = 'error';
  }
  renderSearchPanel();
}

/* ------------------------------ 选中 ------------------------------ */

function pickSearchHit(hit) {
  if (!hit?.code) return;
  if (Search.mode === 'add') {
    if (findStock(hit.code)) { toast(t('mg.exists'), true); return; }
    resetSearch();
    addStock(hit.code);
    return;
  }
  resetSearch();
  openLookup(hit.code, hit.name);
}

/**
 * 没在下拉里选中任何一条就回车 —— 例如用户把代码整串打完直接敲回车，
 * 联想还没回来。只要输入本身是个合法代码就直接走，不让用户等。
 */
function submitSearch() {
  if (Search.idx >= 0 && Search.hits[Search.idx]) { pickSearchHit(Search.hits[Search.idx]); return; }
  const code = normalizeCode(Search.q);
  if (code) { pickSearchHit({ code, name: '' }); return; }
  if (Search.q.trim()) toast(t('sr.noHit'), true);
}

function addRecent(code, name) {
  if (!code) return;
  State.recent = [{ code, name: name || code }, ...State.recent.filter((r) => r.code !== code)]
    .slice(0, CFG.recentMax);
  persist();
}

/* ------------------------------ 即时测算 ------------------------------ */

let lookupSeq = 0;

/**
 * 查一只票的股息率。分三步落地，每步到货就重渲染一次：
 *   行情 → 有价格，卡片先立起来
 *   分红 → 有派息，股息率出数（主结果）
 *   财报 / 周线 → 派息率与历史分位，锦上添花，晚到不挡主结果
 *
 * 全部串成一个 await 链会把「主结果」压在最慢的那一环后面 ——
 * 实测东财财报接口单只票 1.6 秒，比分红慢一倍。
 */
async function openLookup(code, name = '') {
  if (!code) return;
  State.lookup = { code, name: name || code, phase: 'quote', error: null };
  State.view = 'dividend';
  addRecent(code, name);
  persist();
  render();
  await loadLookup(code);
}

async function loadLookup(code) {
  const mine = ++lookupSeq;
  // 用户在数据回来之前又查了别的票 / 关掉了卡片 —— 旧结果一律不许落地
  const stale = () => mine !== lookupSeq || State.lookup?.code !== code;

  try {
    const quotes = await withRetry(() => fetchQuotes([code]), 'lookup-quote');
    if (stale()) return;
    const q = quotes[code];
    if (!q) throw new Error('no quote');
    State.data.quotes[code] = q;
    State.lookup.name = q.name || State.lookup.name;
    State.lookup.phase = 'dividend';
    addRecent(code, State.lookup.name);   // 用行情返回的正式简称覆盖联想里的名字
    render();
  } catch (err) {
    if (stale()) return;
    console.warn('[lookup]', code, err);
    State.lookup.phase = 'error';
    State.lookup.error = 'sr.lookupFail';
    render();
    return;
  }

  try {
    Object.assign(State.data.dividends, await withRetry(() => fetchDividendsFor([code]), 'lookup-div'));
    if (stale()) return;
    State.lookup.error = null;
  } catch (err) {
    if (stale()) return;
    console.warn('[lookup-div]', code, err);
    // 行情有了、分红没有：卡片照样立着，但必须说清楚股息率为什么是空的，
    // 否则用户会以为「这只票不分红」——那是完全相反的结论。
    State.lookup.error = 'sr.divFail';
  }
  State.lookup.phase = 'ready';
  render();

  fetchFinancialsFor([code])
    .then((fin) => {
      if (stale()) return;
      Object.assign(State.data.financials, fin);
      render();
    })
    .catch((err) => console.warn('[lookup-fin]', code, err));

  // 周线用来还原历史股息率序列，算当前分位
  loadKlines([code], 'week');
}

function closeLookup() {
  const code = State.lookup?.code;
  lookupSeq++;                       // 在途请求作废
  State.lookup = null;
  // 即时测算时手改过的价格/派息随卡片一起丢掉 —— 这只票不在自选股里，
  // 留着就是 localStorage 里一条谁也看不见、却会影响下次查询的孤儿覆盖值
  if (code && !findStock(code)) {
    delete State.overrides[code];
    delete State.divHistory[code];
  }
  persist();
  render();
}

/** 即时测算的票加进自选股：数据都在手上了，加完不必重拉 */
async function adoptLookup() {
  const code = State.lookup?.code;
  if (!code) return;
  await addStock(code, { silentLoad: true });
  State.lookup = null;
  render();
}

/* ------------------------------ 事件 ------------------------------ */

/**
 * 渲染**前**记下焦点是不是在搜索框里。
 *
 * 不能靠 focusout 事件判断：innerHTML 被替换时 Chrome 会在节点还挂在树上的
 * 时候就派发一次 focusout，看起来和用户主动离开一模一样（isConnected 仍为 true，
 * 拦不住）。于是每次行情刷新都把「用户正在输入」误判成「用户走了」，
 * 焦点再也装不回去——实测就是这么丢的。
 *
 * 改成渲染前直接问 document.activeElement，没有歧义。
 * 框还没渲染出来时（例如刚按 / 从别的模块切过来）保留调用方的意图不动。
 */
function captureSearchFocus() {
  const input = $('#' + SEARCH_ID);
  if (!input) return;
  Search.focused = document.activeElement === input;
  if (Search.focused) Search.caret = input.selectionStart ?? Search.caret;
}

/** 渲染后把输入框恢复原样 —— 值、光标、焦点、下拉，一样都不能少 */
function mountSearch() {
  const input = $('#' + SEARCH_ID);
  if (!input) return;
  Search.mode = input.dataset.searchMode || 'look';
  if (input.value !== Search.q) input.value = Search.q;
  if (Search.focused) {
    input.focus();
    try { input.setSelectionRange(Search.caret, Search.caret); } catch { /* 个别浏览器不支持 */ }
  }
  renderSearchPanel();
}

/** 把焦点送进搜索框；当前视图没有搜索框就先切到股息页 */
function focusSearch() {
  Search.focused = true;
  const input = $('#' + SEARCH_ID);
  if (input) { input.focus(); input.select(); return; }
  State.view = 'dividend';
  persist();
  render();          // 渲染后 mountSearch() 会按 Search.focused 对焦
}

/** 绑定一次，靠事件委托活过 render() —— 输入框每次重渲染都是新元素 */
function bindSearch() {
  document.addEventListener('input', (e) => {
    if (e.target.id !== SEARCH_ID) return;
    Search.q = e.target.value;
    Search.caret = e.target.selectionStart ?? Search.q.length;
    clearTimeout(Search.timer);
    const q = Search.q.trim();
    if (!q) { Search.seq++; Search.status = 'idle'; showRecent(); return; }
    // 防抖：边打字边请求会把接口打满，220ms 是「停顿一下」的手感阈值
    Search.timer = setTimeout(() => runSearch(q), CFG.searchDebounceMs);
    renderSearchPanel();               // 先把清除按钮亮出来
  });

  document.addEventListener('keydown', (e) => {
    // 全局 `/` 唤起搜索。输入框里打斜杠是正常输入，不能抢
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag !== 'input' && tag !== 'textarea' && !e.target.isContentEditable) {
        e.preventDefault();
        focusSearch();
        return;
      }
    }
    if (e.target.id !== SEARCH_ID) return;

    if (e.key === 'Escape') { resetSearch(); e.target.blur(); return; }
    if (e.key === 'Enter') { e.preventDefault(); submitSearch(); return; }

    const n = Search.hits.length;
    if (!n || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    // idx 为 -1 时按下箭头应落到第 0 条：先归一到 0 再位移
    const base = Search.idx < 0 ? (e.key === 'ArrowDown' ? -1 : 0) : Search.idx;
    Search.idx = ((base + (e.key === 'ArrowDown' ? 1 : n - 1)) % n + n) % n;
    renderSearchPanel();
  });

  document.addEventListener('click', (e) => {
    const hit = e.target.closest('[data-hit-idx]');
    if (hit) { pickSearchHit(Search.hits[+hit.dataset.hitIdx]); return; }

    if (e.target.closest('[data-search-clear]')) {
      resetSearch();
      const input = $('#' + SEARCH_ID);
      if (input) { input.focus(); showRecent(); }
      return;
    }

    if (e.target.closest('[data-search-forget]')) {
      State.recent = [];
      persist();
      resetSearch({ keepQuery: true });
      return;
    }

    // 点别处收起下拉
    if (!e.target.closest('[data-search-root]')) resetSearch({ keepQuery: true });
  });

  // 失焦不在这里处理：见 captureSearchFocus() —— focusout 分不清
  // 「用户离开」和「render() 把输入框拆了」
  document.addEventListener('focusin', (e) => {
    if (e.target.id !== SEARCH_ID) return;
    Search.focused = true;
    if (!Search.q.trim()) showRecent();
  });
}
