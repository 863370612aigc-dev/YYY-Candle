/* ============================================================
   模块 7 · 自选股管理
   ============================================================ */

/** 把用户输入的代码规范化成 shXXXXXX / szXXXXXX / bjXXXXXX */
function normalizeCode(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  if (/^(sh|sz|bj)\d{6}$/.test(s)) return s;
  const m = s.match(/^(\d{6})$/);
  if (!m) return null;
  const n = m[1];
  // 6/9 开头沪市，0/2/3 开头深市，4/8 开头北交所
  if (/^(6|9)/.test(n)) return 'sh' + n;
  if (/^(0|2|3)/.test(n)) return 'sz' + n;
  if (/^(4|8)/.test(n)) return 'bj' + n;
  return null;
}

function viewManage() {
  const rows = State.watchlist.map((s) => {
    const tiers = tiersOf(s.code).join(',');
    const bases = dividendBases(s.code);
    return `<div class="mg-row">
      <span class="mn"><b>${esc(stockName(s))}</b><code>${esc(s.code)}</code></span>
      <span class="mt" data-label="${esc(t('pos.shares'))}"><input class="input" type="number" step="100" min="0"
        value="${Number.isFinite(s.shares) ? s.shares : ''}" placeholder="—"
        data-mg="shares" data-code="${esc(s.code)}" aria-label="${esc(t('pos.shares'))}"></span>
      <span class="mt" data-label="${esc(t('pos.cost'))}"><input class="input" type="number" step="0.001" min="0"
        value="${Number.isFinite(s.cost) ? s.cost : ''}" placeholder="—"
        data-mg="cost" data-code="${esc(s.code)}" aria-label="${esc(t('pos.cost'))}"></span>
      <span class="mt" data-label="${esc(t('div.basisManual'))}"><input class="input" type="number" step="0.0001" min="0"
        value="${Number.isFinite(bases.manual) ? bases.manual : ''}"
        data-mg="dps" data-code="${esc(s.code)}" aria-label="${esc(t('f.dps'))}"></span>
      <span class="mt muted mono" data-label="${esc(t('div.basisFy'))}" style="font-size:var(--fs-xs)">${fmt(bases.fy, 4)}</span>
      <span class="md" data-label="${esc(t('mg.tiers'))}"><input class="input" type="text"
        value="${esc(tiers)}" data-mg="tiers" data-code="${esc(s.code)}"
        aria-label="${esc(t('mg.tiers'))}" placeholder="${esc(t('mg.tiersHint'))}"></span>
      <button class="btn btn-sm btn-danger" data-act="del" data-code="${esc(s.code)}">${esc(t('act.remove'))}</button>
    </div>`;
  }).join('');

  const ladderRows = State.ladder.slice().sort((a, b) => b.tier - a.tier).map((s, i) => `
    <div class="mg-row" style="grid-template-columns:1fr 96px 96px auto">
      <span class="mn"><b>${esc(t('score.batch'))} ${i + 1}</b></span>
      <span><input class="input" type="number" step="0.1" min="0.5" max="20" value="${s.tier}"
        data-ld="tier" data-idx="${i}" aria-label="${esc(t('f.yield'))}"></span>
      <span><input class="input" type="number" step="5" min="0" max="100" value="${s.weight}"
        data-ld="weight" data-idx="${i}" aria-label="${esc(t('score.weight'))}"></span>
      <span class="muted" style="font-size:var(--fs-xs)">${esc(t('score.weight'))} %</span>
    </div>`).join('');

  const exportJson = JSON.stringify({
    watchlist: State.watchlist,
    overrides: State.overrides,
    tiers: State.tiers,
    ladder: State.ladder,
  }, null, 2);

  return `<div class="view">
    <section>
      ${secHead(t('mg.title'))}
      <div class="card card-pad">
        <div class="mg-form">
          <div class="field mg-search">
            <label for="mgCode">${esc(t('mg.addCode'))}</label>
            <input class="input" id="mgCode" type="text" placeholder="${esc(t('mg.addHint'))}"
                   autocomplete="off" role="combobox" aria-expanded="false"
                   aria-controls="mgResults" aria-autocomplete="list">
            <div class="mg-results" id="mgResults" role="listbox" hidden></div>
          </div>
          <div class="field">
            <label for="mgDps">${esc(t('mg.dps'))}</label>
            <input class="input" id="mgDps" type="number" step="0.0001" min="0" placeholder="auto">
          </div>
          <button class="btn btn-primary" data-act="add">${esc(t('act.add'))}</button>
          <span class="spacer" style="flex:1"></span>
          <button class="btn" data-act="resetAll">${esc(t('mg.resetAll'))}</button>
        </div>
      </div>
    </section>

    <section>
      ${secHead(t('mg.pool'), t('mg.poolHint'))}
      <div class="card card-pad">
        <div class="mg-row mg-head" style="border-bottom:1px solid var(--line);padding-bottom:var(--sp-2)">
          <span class="mn muted" style="font-size:var(--fs-xxs)">${esc(t('f.name'))}</span>
          <span class="mt muted" style="font-size:var(--fs-xxs)">${esc(t('pos.shares'))}</span>
          <span class="mt muted" style="font-size:var(--fs-xxs)">${esc(t('pos.cost'))}</span>
          <span class="mt muted" style="font-size:var(--fs-xxs)">${esc(t('div.basisManual'))}</span>
          <span class="mt muted" style="font-size:var(--fs-xxs)">${esc(t('div.basisFy'))}</span>
          <span class="md muted" style="font-size:var(--fs-xxs)">${esc(t('mg.tiers'))}</span>
          <span></span>
        </div>
        <div class="mg-list">${rows || `<div class="empty">${esc(t('err.noData'))}</div>`}</div>
      </div>
    </section>

    <section>
      ${secHead(t('mg.ladderCfg'), t('score.ladderTip'))}
      <div class="card card-pad"><div class="mg-list">${ladderRows}</div></div>
    </section>

    <section>
      ${secHead(t('mg.share'), t('mg.shareHint'))}
      <div class="card card-pad">
        <div class="mg-io" style="flex-direction:column;align-items:stretch;gap:var(--sp-3)">
          <div class="mg-io">
            <button class="btn btn-primary" data-act="share">${esc(t('act.share'))}</button>
            <button class="btn" data-act="copyJson">${esc(t('act.export'))}</button>
            <button class="btn" data-act="importJson">${esc(t('act.import'))}</button>
          </div>
          <textarea id="mgJson" spellcheck="false" aria-label="JSON">${esc(exportJson)}</textarea>
        </div>
      </div>
    </section>
  </div>`;
}

/* ============================================================
   标的搜索（联想下拉）
   ------------------------------------------------------------
   全 A 股四千多只，要求用户记住六位代码不现实，所以输入框接了
   名称 / 拼音 / 代码联想。

   下拉必须直接写 DOM，不能走 render() —— 后者整块替换 #main.innerHTML，
   输入框会被重建，焦点和光标位置全丢，边打字边搜索根本没法用。
   ============================================================ */

const mgSearch = { hits: [], idx: -1, seq: 0, timer: null, searched: false };

function renderSearchResults() {
  const box = $('#mgResults');
  const input = $('#mgCode');
  if (!box) return;

  if (!mgSearch.hits.length) {
    // 搜过了但一条都不剩，跟「还没开始搜」是两回事。
    // 泛词（「银行」）会被 smartbox 排满 ETF，滤掉后就空了 —— 留个空白下拉
    // 用户只会以为接口坏了，得告诉他为什么、以及换什么词能搜到。
    if (mgSearch.searched) {
      box.innerHTML = `<div class="mg-nohit">${esc(t('mg.noHit'))}</div>`;
      box.hidden = false;
      input?.setAttribute('aria-expanded', 'true');
      return;
    }
    box.hidden = true;
    box.innerHTML = '';
    input?.setAttribute('aria-expanded', 'false');
    return;
  }

  box.innerHTML = mgSearch.hits.map((h, i) => {
    const owned = !!findStock(h.code);
    return `<button type="button" class="mg-hit${i === mgSearch.idx ? ' is-active' : ''}${owned ? ' is-owned' : ''}"
      role="option" aria-selected="${i === mgSearch.idx}"
      data-act="pickHit" data-code="${esc(h.code)}" data-name="${esc(h.name)}" ${owned ? 'disabled' : ''}>
      <span class="hn">${esc(h.name)}</span>
      <code class="hc">${esc(h.code)}</code>
      <span class="hp">${esc(h.pinyin)}</span>
      ${owned ? `<span class="badge">${esc(t('mg.exists'))}</span>` : ''}
    </button>`;
  }).join('');
  box.hidden = false;
  input?.setAttribute('aria-expanded', 'true');
}

function clearSearchResults() {
  mgSearch.hits = [];
  mgSearch.idx = -1;
  mgSearch.searched = false;
  renderSearchResults();
}

async function runSearch(q) {
  // seq 防竞态：慢查询晚回来时不许覆盖新查询的结果
  const mine = ++mgSearch.seq;
  try {
    const hits = await searchStocks(q, { limit: 8 });
    if (mine !== mgSearch.seq) return;
    mgSearch.hits = hits;
    mgSearch.idx = hits.length ? 0 : -1;
    mgSearch.searched = true;
    renderSearchResults();
  } catch (err) {
    if (mine !== mgSearch.seq) return;
    console.warn('[search]', err);
    clearSearchResults();
  }
}

/** 绑定一次，靠事件委托活过 render() —— 输入框每次重渲染都是新元素 */
function bindSearch() {
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'mgCode') return;
    const q = e.target.value.trim();
    clearTimeout(mgSearch.timer);
    if (!q) { mgSearch.seq++; clearSearchResults(); return; }
    // 防抖：边打字边请求会把接口打满，250ms 是「停顿一下」的手感阈值
    mgSearch.timer = setTimeout(() => runSearch(q), 250);
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.id !== 'mgCode') return;
    const n = mgSearch.hits.length;
    if (e.key === 'Escape') { clearSearchResults(); return; }
    if (!n) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      mgSearch.idx = (mgSearch.idx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      renderSearchResults();
    } else if (e.key === 'Enter' && mgSearch.idx >= 0) {
      // 选中了联想项就用它；没选中则退回「直接输代码」的老路径
      e.preventDefault();
      const hit = mgSearch.hits[mgSearch.idx];
      if (!findStock(hit.code)) addStock(hit.code);
    }
  });

  // 点别处收起下拉
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.mg-search')) clearSearchResults();
  });
}

/**
 * 加一只标的进自选股。搜索联想和「直接输代码」两条路都走这里。
 * 名称一律以行情接口返回的为准，不用搜索结果里的 —— 后者可能是简称。
 */
async function addStock(code) {
  if (!code) { toast(t('err.badCode'), true); return; }
  if (findStock(code)) { toast(t('mg.exists'), true); return; }

  const dpsRaw = parseFloat($('#mgDps')?.value);
  const btn = $('[data-act="add"]');
  btn?.setAttribute('disabled', '');
  try {
    const q = await validateCode(code);
    if (!q) throw new Error('no data');
    State.watchlist.push({
      code, zh: q.name, en: q.name,
      dps: Number.isFinite(dpsRaw) ? dpsRaw : null,
    });
    State.data.quotes[code] = q;
    persist();
    toast(t('mg.added', { name: q.name }));
    if ($('#mgCode')) $('#mgCode').value = '';
    if ($('#mgDps')) $('#mgDps').value = '';
    clearSearchResults();
    render();
    // 新增标的的分红/财报要重新批量拉一次
    refreshFundamentals();
  } catch {
    toast(t('err.badCode'), true);
  } finally {
    btn?.removeAttribute('disabled');
  }
}

/* ------------------------------ 视图内动作 ------------------------------ */

async function handleViewAction(act, data) {
  switch (act) {
    case 'toggleHistory': {
      State.divHistory[data.code] = !State.divHistory[data.code];
      render();
      break;
    }

    case 'focus': {
      State.focus = data.code;
      // 从驾驶舱点标的名 → 直接跳到评分卡（最完整的单只标的视图）
      if (State.view === 'dashboard') State.view = 'scorecard';
      persist(); render();
      break;
    }

    case 'pickHit':
      await addStock(data.code);
      break;

    case 'add':
      await addStock(normalizeCode($('#mgCode')?.value));
      break;

    case 'del': {
      State.watchlist = State.watchlist.filter((s) => s.code !== data.code);
      delete State.overrides[data.code];
      delete State.tiers[data.code];
      if (State.focus === data.code) State.focus = null;
      persist(); render();
      break;
    }

    case 'resetAll': {
      State.watchlist = DEFAULT_WATCHLIST.map((x) => ({ ...x }));
      State.overrides = {}; State.tiers = {};
      persist(); render(); refreshQuotes({ silent: true }); refreshFundamentals();
      break;
    }

    case 'share': {
      const url = buildShareUrl();
      try { await navigator.clipboard.writeText(url); toast(t('act.copyOk')); }
      catch { const ta = $('#mgJson'); if (ta) { ta.value = url; ta.select(); } toast(url.slice(0, 60) + '…'); }
      break;
    }

    case 'copyJson': {
      const ta = $('#mgJson');
      if (!ta) return;
      try { await navigator.clipboard.writeText(ta.value); toast(t('act.copyOk')); }
      catch { ta.select(); }
      break;
    }

    case 'importJson': {
      const ta = $('#mgJson');
      if (!ta) return;
      try {
        const p = JSON.parse(ta.value);
        if (!Array.isArray(p.watchlist) || !p.watchlist.length) throw new Error('bad');
        // 导入的是别人手打或旧版本导出的 JSON，股数/成本可能缺失或是字符串，
        // 一律过一遍 posNum：非正数与非数字都当作「没录」，而不是塞个 NaN 进 State
        const num = (v) => posNum(typeof v === 'string' ? parseFloat(v) : v);
        State.watchlist = p.watchlist.filter((s) => normalizeCode(s.code))
          .map((s) => ({
            code: normalizeCode(s.code),
            zh: s.zh || s.code,
            en: s.en || s.zh || s.code,
            dps: s.dps ?? null,
            shares: num(s.shares),
            cost: num(s.cost),
          }));
        State.overrides = p.overrides && typeof p.overrides === 'object' ? p.overrides : {};
        State.tiers = p.tiers && typeof p.tiers === 'object' ? p.tiers : {};
        if (Array.isArray(p.ladder) && p.ladder.length) State.ladder = p.ladder;
        persist();
        toast(t('mg.importOk', { n: State.watchlist.length }));
        render(); refreshQuotes({ silent: true }); refreshFundamentals();
      } catch {
        toast(t('mg.importErr'), true);
      }
      break;
    }
  }
}
