/* ============================================================
   模块 8 · 晨报
   ------------------------------------------------------------
   晨报（YYY_AI_Morning_Brief）是另一个项目：每天 06:00 前后往邮箱发一封
   AI 产业链盘前情报。客户看盘时要在邮箱和工作台之间来回切，所以把它
   接进来。

   工作台是纯静态单文件，没有后端，只能读**同源**的一个 JSON —— 于是
   契约就一条：晨报侧把结果多写一份到 docs/brief.json，跟 index.html 同目录。
   同源意味着不涉及 CORS，也不需要任何代理。样例见 docs/brief.sample.json。

   渲染一律「有什么画什么」：字段全是可选的，缺一节就少一节，绝不会因为
   晨报侧改了格式而白屏。这条约束不是客气 —— 两个项目各自演进，
   一方的字段调整不该让另一方挂掉。
   ============================================================ */

/** 晨报数据。null = 还没取过，false = 取过但没有 */
const Brief = { data: null, loading: false, error: null, at: 0 };

/** 隔多久重取一次。晨报一天只出一次，盘中反复拉没有意义 */
const BRIEF_TTL = 30 * 60 * 1000;

async function loadBrief({ force = false } = {}) {
  if (Brief.loading) return;
  if (!force && Brief.data && Date.now() - Brief.at < BRIEF_TTL) return;
  Brief.loading = true;
  Brief.error = null;
  render();
  try {
    // 相对路径：本地预览、Cloudflare Pages、任何子目录部署都能用
    const json = await httpGet('./brief.json?t=' + Math.floor(Date.now() / 60000), { as: 'json' });
    Brief.data = json && typeof json === 'object' ? json : false;
    Brief.at = Date.now();
  } catch (err) {
    console.warn('[brief]', err);
    // 文件不存在（404）跟「晨报还没接上」是同一件事，不当故障处理
    Brief.data = false;
    Brief.error = err?.message || 'error';
  } finally {
    Brief.loading = false;
    render();
  }
}

/**
 * 一条要点。level 决定色带，url 是 http/https 外链时才可点。
 *
 * url 必须过 safeUrl：这是全项目唯一一处把外部数据拼进 href 的地方，而 esc()
 * 只管转义、不管协议，`javascript:` 能原样穿过去。认不出来的地址降级成纯文本，
 * 跟本模块「有什么画什么」的调子一致 —— 少一个链接，不白屏也不留后门。
 */
function briefItem(it) {
  if (!it || (!it.text && !it.title)) return '';
  const text = String(it.text || it.title);
  const tag = it.tag ? `<span class="bi-tag">${esc(String(it.tag))}</span>` : '';
  const href = safeUrl(it.url);
  const articleLink = (url, label, css = '') =>
    `<a class="${css}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  const body = href
    ? articleLink(href, text, 'bi-text')
    : `<span class="bi-text">${esc(text)}</span>`;
  const seen = new Set([href]);
  const otherLinks = [];
  for (const article of Array.isArray(it.related_sources) ? it.related_sources : []) {
    const url = safeUrl(article?.url);
    if (!url || seen.has(url) || !article?.source) continue;
    seen.add(url);
    otherLinks.push(articleLink(url, String(article.source)));
  }
  if (otherLinks.length) {
    const primary = it.source ? esc(String(it.source)) + ' · ' : '';
    return `<li class="bi bi-${esc(it.level || 'plain')}">${tag}<div>${body}<div class="muted">报道来源 · ${primary}${otherLinks.join(' · ')}</div></div></li>`;
  }
  return `<li class="bi bi-${esc(it.level || 'plain')}">${tag}${body}</li>`;
}

function briefSection(sec) {
  const items = Array.isArray(sec?.items) ? sec.items.map(briefItem).filter(Boolean) : [];
  if (!items.length) return '';
  return `<section>
    ${secHead(String(sec.title || sec.id || ''))}
    <div class="card card-pad"><ul class="bi-list">${items.join('')}</ul></div>
  </section>`;
}

/**
 * 板块强弱。
 *
 * 数字与文本两种形态都认：晨报侧的涨跌与资金流本来就是渲染好的文本
 * （"+3.21%"、"18.4亿"），邮件的口径与配色都建在那些文本上，让它反过来
 * 解析回数字只会多出一处可能对不上的地方。所以这边优先用数字（chg/flow），
 * 没有就原样显示文本（chgText/flowText）—— 原样显示至少不会算错。
 *
 * 评级是中文词，同样原样展示，不去猜它的分档语义。
 */
function briefSectors(list) {
  if (!Array.isArray(list) || !list.length) return '';
  const numOr = (n, text, render) => {
    const v = Number(n);
    if (Number.isFinite(v)) return render(v);
    return text ? esc(String(text)) : dash;
  };
  const rows = list.map((s) => `<tr>
    <td class="dn-name">${esc(String(s.name || ''))}</td>
    <td>${s.rating ? `<span class="badge${s.level ? ' badge-' + esc(String(s.level)) : ''}">${esc(String(s.rating))}</span>` : dash}</td>
    <td>${numOr(s.chg, s.chgText, (v) => deltaHtml(v))}</td>
    <td class="mono">${numOr(s.flow, s.flowText,
      // 资金流单位是「亿」，交给 fmtBig 按当前语言换算 —— 英文那边是另一套
      // 量级体系（B/M），不是把「亿」换个词的事
      (v) => `<span class="${dirClass(v)}">${(v > 0 ? '+' : '') + fmtBig(v)}</span>`)}</td>
  </tr>`).join('');
  return `<section>
    ${secHead(t('brief.sectors'))}
    <div class="card tbl-wrap"><table class="tbl tbl-dense">
      <thead><tr>
        <th class="dn-name">${esc(t('brief.sector'))}</th>
        <th>${esc(t('brief.rating'))}</th>
        <th>${esc(t('f.change'))}</th>
        <th>${esc(t('brief.flow'))}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </section>`;
}

/**
 * 晨报点名的个股。
 * 已经在自选股里的做成可点 —— 从「晨报说它今天有异动」到「我自己那套
 * 五维评分怎么看它」应该是一步的事，而不是回去手动搜一遍。
 */
function briefStocks(list) {
  if (!Array.isArray(list) || !list.length) return '';
  const rows = list.map((s) => {
    const code = normalizeCode(s.code) || String(s.code || '');
    const own = findStock(code);
    const name = own ? stockName(own) : (s.name || code);
    const label = own
      ? `<button type="button" class="linkish" data-act="focus" data-code="${esc(code)}">${esc(name)}</button>`
      : `<span>${esc(name)}</span>`;
    return `<li class="bi bi-${esc(s.level || 'plain')}">
      <span class="bi-tag">${label}</span>
      <span class="bi-text">${esc(String(s.text || ''))}</span>
      ${own ? '' : `<button type="button" class="btn btn-sm" data-act="lookup"
        data-code="${esc(code)}" data-name="${esc(String(s.name || ''))}">${esc(t('brief.look'))}</button>`}
    </li>`;
  }).join('');
  return `<section>
    ${secHead(t('brief.stocks'), t('brief.stocksHint'))}
    <div class="card card-pad"><ul class="bi-list">${rows}</ul></div>
  </section>`;
}

/** 落后几天算「停更」。晨报每天出，隔一天很正常（当天的还没生成），
    连着三天不动就不是节奏问题了 */
const BRIEF_STALE_DAYS = 3;

/**
 * 这一页落后了几天。
 *
 * 晨报是另一个项目每天推过来的。那条推送一断，这一页就静静地停在旧日期上 ——
 * 邮件照发、CI 全绿，只有这里不动。2026-08-13 到 08-27 就这么停了十四天，
 * 期间没人看出来，客户只觉得「工作台的数据不对」。所以「几天前」必须写在脸上，
 * 不能只摆一个日期让人自己去减。
 *
 * 天数走 daysFromToday（仪表盘算「公告过去几天」用的也是它取负），日期口径
 * 全项目保持一份。先截前 10 位：date 是 `2026-08-13`，但退路 generatedAt 带着
 * 时分秒时区，直接喂进去会被拼成非法时间串，算出 NaN。
 */
function briefAgeDays(dateStr) {
  const iso = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  // daysFromToday 是正数=未来；这里要的是「过去了几天」，方向正好相反
  const ahead = daysFromToday(iso);
  // 日期落在未来说明上游给的日期有问题，这时不该编一个天数出来
  if (!Number.isFinite(ahead) || ahead > 0) return null;
  return Math.abs(ahead);
}

function viewBrief() {
  // 进这一页才去取，别为一个可能没人看的模块拖慢启动
  if (Brief.data === null && !Brief.loading) loadBrief();

  const age = briefAgeDays(Brief.data?.date || Brief.data?.generatedAt);
  const ageText = age === null ? '' : age === 0 ? t('brief.staleToday') : t('brief.staleDays', { n: age });

  const head = `<div class="brief-bar">
    <span class="lab">${esc(t('brief.source'))}</span>
    <code>docs/brief.json</code>
    <span class="spacer"></span>
    ${Brief.data?.generatedAt || Brief.data?.date
      ? `<span class="div-count">${esc(t('brief.at', { v: String(Brief.data.generatedAt || Brief.data.date).replace('T', ' ').slice(0, 16) }))}</span>`
      : ''}
    ${ageText ? `<span class="brief-age${age >= BRIEF_STALE_DAYS ? ' is-stale' : ''}">${esc(ageText)}</span>` : ''}
    <button class="btn btn-sm" data-act="briefReload">${esc(t('act.refresh'))}</button>
  </div>`;

  if (Brief.loading && !Brief.data) {
    return `<div class="view"><section>${secHead(t('nav.brief'))}${head}
      <div class="card card-pad"><div class="dcard-loading">
        <span class="sr-dots" aria-hidden="true"><i></i><i></i><i></i></span>${esc(t('brief.loading'))}
      </div></div></section></div>`;
  }

  if (!Brief.data) {
    // 空态要能自己解释清楚「怎么才能有」—— 这一页依赖的是另一个项目的产物，
    // 不说明白的话，用户只会以为工作台坏了
    return `<div class="view"><section>${secHead(t('nav.brief'))}${head}
      <div class="card card-pad">
        <div class="empty">
          <b>${esc(t('brief.emptyTitle'))}</b>
          <span>${esc(t('brief.emptyHow'))}</span>
          <span class="muted">${esc(t('brief.emptySchema'))}</span>
        </div>
      </div></section></div>`;
  }

  const d = Brief.data;
  const sections = Array.isArray(d.sections) ? d.sections.map(briefSection).join('') : '';
  const sources = Array.isArray(d.sources) && d.sources.length
    ? `<p class="brief-src">${esc(t('foot.sources'))}: ${d.sources.map((x) => esc(String(x))).join(' · ')}</p>`
    : '';

  return `<div class="view">
    <section>
      ${secHead(String(d.title || t('nav.brief')), d.date ? String(d.date) : '')}
      ${head}
      ${age !== null && age >= BRIEF_STALE_DAYS
        ? `<div class="brief-stale"><span aria-hidden="true">⚠</span><span>${esc(t('brief.staleWarn', { n: age }))}</span></div>`
        : ''}
      ${d.headline ? `<div class="card card-pad brief-lead">${esc(String(d.headline))}</div>` : ''}
    </section>
    ${briefStocks(d.stocks)}
    ${briefSectors(d.sectors)}
    ${sections}
    ${sources ? `<section><div class="card card-pad">${sources}</div></section>` : ''}
  </div>`;
}
