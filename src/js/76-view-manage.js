/* ============================================================
   模块 7 · 自选股管理
   ============================================================ */

/* normalizeCode 已挪到 30-api.js —— 搜索、即时测算、导入 JSON 都要用它 */

/**
 * 用户在导入框里粘过、改过的内容。
 *
 * 那个 textarea 平时显示的是「当前设置导出成 JSON」，每次渲染都按 State 重新
 * 生成一遍 —— 而交易时段每 15 秒刷一次行情就渲染一次。于是粘贴完一段备份、
 * 还没来得及点「导入」，内容就被导出值冲掉了，且毫无提示。
 * 存住草稿，导入成功或重新导出时再清掉。
 */
let mgJsonDraft = null;

function viewManage() {
  const rows = State.watchlist.map((s) => {
    const tiers = tiersOf(s.code).join(',');
    const bases = dividendBases(s.code);
    return `<div class="mg-row">
      <span class="mn"><b>${esc(stockName(s))}</b><code>${esc(s.code)}</code></span>
      <span class="mt" data-label="${esc(t('pos.shares'))}"><input class="input" type="number" step="100" min="0"
        id="mg-shares-${esc(s.code)}"
        value="${Number.isFinite(s.shares) ? s.shares : ''}" placeholder="—"
        data-mg="shares" data-code="${esc(s.code)}" aria-label="${esc(t('pos.shares'))}"></span>
      <span class="mt" data-label="${esc(t('pos.cost'))}"><input class="input" type="number" step="0.001" min="0"
        id="mg-cost-${esc(s.code)}"
        value="${Number.isFinite(s.cost) ? s.cost : ''}" placeholder="—"
        data-mg="cost" data-code="${esc(s.code)}" aria-label="${esc(t('pos.cost'))}"></span>
      <span class="mt" data-label="${esc(t('div.basisManual'))}"><input class="input" type="number" step="0.0001" min="0"
        id="mg-dps-${esc(s.code)}"
        value="${Number.isFinite(bases.manual) ? bases.manual : ''}"
        data-mg="dps" data-code="${esc(s.code)}" aria-label="${esc(t('f.dps'))}"></span>
      <span class="mt muted mono" data-label="${esc(t('div.basisFy'))}" style="font-size:var(--fs-xs)">${fmt(bases.fy, 4)}</span>
      <span class="md" data-label="${esc(t('mg.tiers'))}"><input class="input" type="text"
        id="mg-tiers-${esc(s.code)}"
        value="${esc(tiers)}" data-mg="tiers" data-code="${esc(s.code)}"
        aria-label="${esc(t('mg.tiers'))}" placeholder="${esc(t('mg.tiersHint'))}"></span>
      <button class="btn btn-sm btn-danger" data-act="del" data-code="${esc(s.code)}">${esc(t('act.remove'))}</button>
    </div>`;
  }).join('');

  const ladderRows = State.ladder.slice().sort((a, b) => b.tier - a.tier).map((s, i) => `
    <div class="mg-row" style="grid-template-columns:1fr 96px 96px auto">
      <span class="mn"><b>${esc(t('score.batch'))} ${i + 1}</b></span>
      <span><input class="input" type="number" step="0.1" min="0.5" max="20" value="${s.tier}"
        id="ld-tier-${i}" data-ld="tier" data-idx="${i}" aria-label="${esc(t('f.yield'))}"></span>
      <span><input class="input" type="number" step="5" min="0" max="100" value="${s.weight}"
        id="ld-weight-${i}" data-ld="weight" data-idx="${i}" aria-label="${esc(t('score.weight'))}"></span>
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
      <div class="card card-pad mg-form-card">
        <div class="mg-form">
          ${renderSearchBox({ mode: 'add', label: t('mg.addCode'), hint: t('mg.addHint') })}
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
          <textarea id="mgJson" spellcheck="false" aria-label="JSON">${esc(mgJsonDraft ?? exportJson)}</textarea>
        </div>
      </div>
    </section>
  </div>`;
}

/**
 * 加一只标的进自选股。搜索联想、直接输代码、即时测算里的「加入自选」
 * 三条路都走这里。名称一律以行情接口返回的为准，不用搜索结果里的
 * —— 后者可能是带空格的简称。
 *
 * 新标的的分红、财报、日线、周线全部只拉这一只（数据层按代码分别缓存），
 * 而不是把整个自选股重拉一遍。即时测算过来的票通常连行情带分红都已在
 * 缓存里，加进来是瞬间的事。
 */
async function addStock(code, { silentLoad = false } = {}) {
  if (!code) { toast(t('err.badCode'), true); return false; }
  if (findStock(code)) { toast(t('mg.exists'), true); return false; }

  const dpsRaw = parseFloat($('#mgDps')?.value);
  // 校验要打一次行情接口，实测一秒上下。只把按钮置灰的话，用户不知道是
  // 「点了没反应」还是「正在办」—— 把文案也换掉，等待就有了解释
  const btn = $('[data-act="add"]');
  const btnLabel = btn?.textContent;
  if (btn) { btn.setAttribute('disabled', ''); btn.textContent = t('mg.checking'); }
  try {
    // 即时测算刚查过的票行情已在手上，不必再问一次接口
    const q = State.data.quotes[code] || await validateCode(code);
    if (!q) throw new Error('no data');
    State.watchlist.push({
      code, zh: q.name, en: q.name,
      dps: Number.isFinite(dpsRaw) ? dpsRaw : null,
    });
    State.data.quotes[code] = q;
    persist();
    if (!silentLoad) toast(t('mg.added', { name: q.name }));
    if ($('#mgDps')) $('#mgDps').value = '';
    render();

    refreshFundamentals([code]);
    // 周线供股息率历史分位，日线供技术面与评分。以前这两样只在启动时拉，
    // 中途加进来的票要刷新页面才有分位和技术面。
    loadKlines([code], 'week').then(() => loadKlines([code], 'day'));
    return true;
  } catch {
    toast(t('err.badCode'), true);
    return false;
  } finally {
    // 成功那一路已经 render() 过，这个按钮多半已经不在了；还在就恢复原样
    if (btn?.isConnected) { btn.removeAttribute('disabled'); btn.textContent = btnLabel; }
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
      // 只有这四个是「单只标的」视图，它们自己带选择器，就地换一只即可。
      // 从别处（驾驶舱、日历、晨报…）点标的名，必须跳到评分卡 ——
      // 否则 State.focus 是改了，但当前页面根本不看这个字段，
      // 用户点了一下什么也没发生，只会以为这个名字不可点。
      // 实测踩过：日历里点「海尔智家」，focus 设成了 sh600690，页面纹丝不动。
      if (!FOCUS_VIEWS.includes(State.view)) State.view = 'scorecard';
      persist(); render();
      break;
    }

    // 「添加」按钮：等同于在搜索框里回车 —— 选中了联想项就用它，
    // 没选中而输入本身是合法代码就直接加。两条路都在 submitSearch 里。
    case 'add':
      submitSearch();
      break;

    case 'lookup':
      await openLookup(data.code, data.name || '');
      break;

    case 'closeLookup':
      closeLookup();
      break;

    // 点当前生效的那一项 = 反向；点别的 = 换过去，并用它自己合理的默认方向
    case 'divSort': {
      const def = divSortDef(data.sort);
      if (State.divSort === def.id) State.divSortDir = -State.divSortDir;
      else { State.divSort = def.id; State.divSortDir = def.dir; }
      persist(); render();
      break;
    }

    case 'divFilter':
      State.divFilter = data.filter;
      persist(); render();
      break;

    case 'briefReload':
      loadBrief({ force: true });
      break;

    case 'divDense':
      State.divDense = !State.divDense;
      persist(); render();
      break;

    case 'adoptLookup':
      await adoptLookup();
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
      catch {
        // 剪贴板不可用（非 HTTPS、或用户拒了权限）时把链接放进文本框让用户自己复制。
        // 存成草稿，否则下一次行情刷新就把它冲掉了 —— 那正是这条兜底路径存在的场景
        const ta = $('#mgJson');
        if (ta) { mgJsonDraft = url; ta.value = url; ta.select(); }
        toast(url.slice(0, 60) + '…');
      }
      break;
    }

    case 'copyJson': {
      // 「导出」= 我要当前设置。草稿作废，文本框回到 State 的实时快照
      mgJsonDraft = null;
      render();
      await new Promise((r) => setTimeout(r, 0));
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
        mgJsonDraft = null;                 // 导进去了，文本框回到实时快照
        toast(t('mg.importOk', { n: State.watchlist.length }));
        render(); refreshQuotes({ silent: true }); refreshFundamentals();
      } catch {
        // 草稿留着，用户才好在原文上改错再导一次
        toast(t('mg.importErr'), true);
      }
      break;
    }
  }
}
