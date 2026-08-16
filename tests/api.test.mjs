/**
 * 数据接入层。
 *
 * 这一层最脆：上游字段一挪位，界面上不会报错，只会安静地显示错数字
 * ——fmtAmount 错 100 倍那次就是这么漏过去的。所以这里把 FIELD_MAP.md
 * 里核验过的索引、单位口径、以及「索引 54 及以后一律不读」的约束
 * 全部钉成断言。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './harness.mjs';

const FILES = ['00-config.js', '20-store.js', '30-api.js'];
const load = (env) => loadApp(FILES, env);

/** 北京时间 → Date.now() 应当返回的毫秒数 */
const bj = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) - 8 * 3600000;

/**
 * 按 docs/FIELD_MAP.md 造一行 sh600795 国电电力的真实行情。
 * 未核验的索引一律填入可辨认的哨兵值，方便断言「它们没被读进来」。
 */
function quoteFields(over = {}) {
  const f = Array.from({ length: 80 }, (_, i) => `SENTINEL${i}`);
  Object.assign(f, {
    0: '1',
    1: '国电电力',
    2: '600795',
    3: '4.97',    // 现价
    4: '5.02',    // 昨收
    5: '5.00',    // 今开
    6: '722388',  // 成交量(手)
    30: '20260807134144',
    31: '-0.05',  // 涨跌
    32: '-1.00',  // 涨跌幅 %
    33: '5.02',   // 最高
    34: '4.96',   // 最低
    37: '36044',  // 成交额(万元)
    38: '0.41',   // 换手率 %
    39: '13.13',  // PE(TTM)
    43: '1.20',   // 振幅 %
    44: '886.43', // 流通市值(亿元)
    45: '886.43', // 总市值(亿元)
    46: '1.51',   // PB
    47: '5.52',   // 涨停价
    48: '4.52',   // 跌停价
    49: '0.88',   // 量比
    51: '4.99',   // 均价
  });
  return Object.assign(f, over);
}

/* ============================================================
   parseQuote
   ============================================================ */

test('parseQuote：按 FIELD_MAP 核验过的索引取值，一个都不许错位', () => {
  const { parseQuote } = load();
  const q = parseQuote('sh600795', quoteFields());

  assert.equal(q.code, 'sh600795');
  assert.equal(q.name, '国电电力');
  assert.equal(q.price, 4.97);
  assert.equal(q.prevClose, 5.02);
  assert.equal(q.open, 5.0);
  assert.equal(q.change, -0.05);
  assert.equal(q.changePct, -1.0);
  assert.equal(q.high, 5.02);
  assert.equal(q.low, 4.96);
  assert.equal(q.volume, 722388);
  assert.equal(q.turnover, 0.41);
  assert.equal(q.pe, 13.13);
  assert.equal(q.amplitude, 1.2);
  assert.equal(q.pb, 1.51);
  assert.equal(q.limitUp, 5.52);
  assert.equal(q.limitDown, 4.52);
  assert.equal(q.volRatio, 0.88);
  assert.equal(q.avgPrice, 4.99);
});

test('parseQuote：成交额是「万元」、市值是「亿元」——单位不做任何换算，原样透传', () => {
  const { parseQuote } = load();
  const q = parseQuote('sh600795', quoteFields());

  // 36044 万元 = 3.6 亿。若哪天这里被“顺手”改成元或亿元，
  // fmtAmount 的量级会整体错位——那正是历史上错 100 倍的 bug。
  assert.equal(q.amount, 36044);
  assert.equal(q.floatCap, 886.43);
  assert.equal(q.totalCap, 886.43);
});

test('parseQuote：索引 54 及以后含义不可靠，改动它们不得影响解析结果', () => {
  const { parseQuote } = load();
  const base = parseQuote('sh600795', quoteFields());

  const tampered = quoteFields();
  for (let i = 54; i < tampered.length; i++) tampered[i] = '999999';
  assert.deepEqual(parseQuote('sh600795', tampered), base);
});

test('parseQuote：未核验的索引不得混进结果——字段集合是封闭的', () => {
  const { parseQuote } = load();
  const q = parseQuote('sh600795', quoteFields());

  // 加字段必须来改这份清单 —— 这正是这条断言存在的意义：
  // 让「多读了一个索引」成为一次显式决定，而不是顺手加一行。
  // 新增的四个（outerVol/innerVol/peDyn/peStatic）索引分别是 7/8/52/53，
  // 全部落在 FIELD_MAP 已校验的范围内。
  assert.deepEqual(Object.keys(q).sort(), [
    'amount', 'amplitude', 'avgPrice', 'change', 'changePct', 'code', 'floatCap',
    'high', 'innerVol', 'limitDown', 'limitUp', 'low', 'market', 'name', 'open',
    'outerVol', 'pb', 'pe', 'peDyn', 'peStatic', 'prevClose',
    'price', 'time', 'totalCap', 'turnover', 'volRatio', 'volume',
  ]);
  // 哨兵值一个都不许出现（说明没有读到未核验的索引）
  const leaked = Object.values(q).filter((v) => typeof v === 'string' && v.startsWith('SENTINEL'));
  assert.deepEqual(leaked, []);
});

test('parseQuote：字段数不足 54 时返回 null——半截响应不能当成有效行情', () => {
  const { parseQuote } = load();
  assert.equal(parseQuote('sh600795', quoteFields().slice(0, 53)), null);
  assert.equal(parseQuote('sh600795', []), null);
  assert.equal(parseQuote('sh600795', null), null);
});

test('parseQuote：现价缺失时返回 null——没有价格的行情没有任何用处', () => {
  const { parseQuote } = load();
  assert.equal(parseQuote('sh600795', quoteFields({ 3: '' })), null);
  assert.equal(parseQuote('sh600795', quoteFields({ 3: '-' })), null);
});

test('parseQuote：个别字段为空时给 null，不给 NaN——NaN 会一路渗进算式', () => {
  const { parseQuote } = load();
  const q = parseQuote('sh600795', quoteFields({ 39: '', 46: '-', 49: 'null' }));

  assert.equal(q.pe, null);
  assert.equal(q.pb, null);
  assert.equal(q.volRatio, null);
  assert.ok(!Object.values(q).some((v) => Number.isNaN(v)), '结果里不许出现 NaN');
});

test('parseQuote：停牌股 PE 为 0 时如实给 0，不当成缺失', () => {
  const { parseQuote } = load();
  assert.equal(parseQuote('sh600795', quoteFields({ 39: '0.00' })).pe, 0);
});

/* ============================================================
   parseQuoteTime
   ============================================================ */

test('parseQuoteTime：交易所时间戳按北京时间解释，不跟随本地时区', () => {
  const { parseQuoteTime } = load();
  // 北京时间 2026-08-07 13:41:44
  assert.equal(parseQuoteTime('20260807134144'), Date.UTC(2026, 7, 7, 13, 41, 44) - 8 * 3600000);
});

test('parseQuoteTime：格式不对一律给 0，不给 Invalid Date', () => {
  const { parseQuoteTime } = load();
  for (const bad of ['', '2026080713414', '202608071341445', '2026-08-07 13:41:44', 'abcdefghijklmn', null, undefined]) {
    assert.equal(parseQuoteTime(bad), 0, `输入 ${JSON.stringify(bad)} 应当给 0`);
  }
});

test('parseQuote：时间戳解析结果直接落到 time 字段上', () => {
  const { parseQuote, parseQuoteTime } = load();
  const q = parseQuote('sh600795', quoteFields());
  assert.equal(q.time, parseQuoteTime('20260807134144'));
  assert.ok(q.time > 0);
});

/* ============================================================
   parseKline
   ============================================================ */

test('parseKline：字段顺序是 开-收-高-低，不是 OHLC——搞反了图形会整体失真', () => {
  const { parseKline } = load();
  const [bar] = parseKline([['2026-08-07', '4.90', '4.97', '5.02', '4.88', '722388']]);

  assert.equal(bar.date, '2026-08-07');
  assert.equal(bar.open, 4.9);
  assert.equal(bar.close, 4.97);
  assert.equal(bar.high, 5.02);
  assert.equal(bar.low, 4.88);
  assert.equal(bar.volume, 722388);
  // 自洽：最高价必须是这四个里最大的，最低价必须是最小的
  assert.equal(bar.high, Math.max(bar.open, bar.close, bar.high, bar.low));
  assert.equal(bar.low, Math.min(bar.open, bar.close, bar.high, bar.low));
});

test('parseKline：收盘价取不到的行直接丢掉，不留 NaN 也不留 0 元 K 线', () => {
  const { parseKline } = load();
  const bars = parseKline([
    ['2026-08-05', '1', '2', '3', '0.5', '10'],
    ['2026-08-06', '1', '', '3', '0.5', '10'],      // +'' === 0，曾经会被 isFinite 放行
    ['2026-08-07', '1', 'N/A', '3', '0.5', '10'],   // NaN
    ['2026-08-11', '1', null, '3', '0.5', '10'],    // +null === 0
    ['2026-08-10', '1', '2.5', '3', '0.5', '10'],
  ]);
  assert.equal(bars.length, 2);
  assert.deepEqual(plain(bars.map((b) => b.date)), ['2026-08-05', '2026-08-10']);
});

test('parseKline：拿到的不是数组时给空数组，不抛错', () => {
  const { parseKline } = load();
  for (const bad of [null, undefined, {}, '', 0]) assert.deepEqual(plain(parseKline(bad)), []);
});

/* ============================================================
   marketStatus
   ============================================================ */

/** marketStatus 会读 State.lastQuoteAt 兜底，默认场景下先清干净 */
function atBeijing(app, ms) {
  app.setNow(ms);
  app.State.lastQuoteAt = 0;
  app.State.data.quotes = {};
  app.State.data.indices = {};
  return app.marketStatus();
}

test('marketStatus：工作日各时段判定（2026-08-12 是周三）', () => {
  const app = load();
  assert.equal(atBeijing(app, bj(2026, 8, 12, 9, 0)),  'closed', '09:00 还没开始集合竞价');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 9, 20)), 'pre',    '09:20 集合竞价');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 10, 0)), 'open',   '10:00 早盘');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 12, 0)), 'lunch',  '12:00 午休');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 14, 0)), 'open',   '14:00 尾盘');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 15, 30)),'closed', '15:30 已收盘');
});

test('marketStatus：时段边界是左闭右开——09:30 已开盘，11:30 已午休，15:00 已收盘', () => {
  const app = load();
  assert.equal(atBeijing(app, bj(2026, 8, 12, 9, 15)),  'pre');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 9, 29)),  'pre');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 9, 30)),  'open');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 11, 29)), 'open');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 11, 30)), 'lunch');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 12, 59)), 'lunch');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 13, 0)),  'open');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 14, 59)), 'open');
  assert.equal(atBeijing(app, bj(2026, 8, 12, 15, 0)),  'closed');
});

test('marketStatus：周末无论几点都是休市', () => {
  const app = load();
  assert.equal(atBeijing(app, bj(2026, 8, 15, 10, 0)), 'closed', '周六');
  assert.equal(atBeijing(app, bj(2026, 8, 16, 10, 0)), 'closed', '周日');
});

test('marketStatus：判定只看北京时间，与宿主本地时区无关', () => {
  const app = load();
  // 传的是绝对时刻（UTC 纪元毫秒），换任何时区跑这个断言结果都一样
  assert.equal(atBeijing(app, Date.UTC(2026, 7, 12, 2, 0)), 'open', 'UTC 02:00 = 北京 10:00');
  assert.equal(atBeijing(app, Date.UTC(2026, 7, 12, 10, 0)), 'closed', 'UTC 10:00 = 北京 18:00');
});

test('marketStatus：节假日兜底——应当开盘的时段里行情超 10 分钟没更新，判为休市', () => {
  const app = load();
  const now = bj(2026, 8, 12, 10, 0);
  app.setNow(now);
  app.State.lastQuoteAt = now;

  app.State.data.quotes = { sh600795: { time: now - 3 * 60 * 1000 } };
  assert.equal(app.marketStatus(), 'open', '3 分钟前更新过，正常开盘');

  app.State.data.quotes = { sh600795: { time: now - 11 * 60 * 1000 } };
  assert.equal(app.marketStatus(), 'closed', '11 分钟没动静，多半是节假日或接口停更');
});

test('marketStatus：还没拿到过行情时不做兜底，免得启动瞬间误报休市', () => {
  const app = load();
  const now = bj(2026, 8, 12, 10, 0);
  app.setNow(now);
  app.State.lastQuoteAt = 0;
  app.State.data.quotes = { sh600795: { time: now - 60 * 60 * 1000 } };
  assert.equal(app.marketStatus(), 'open');
});

test('quoteTimestamp：自选股没有时间戳时退到指数上取', () => {
  const app = load();
  app.State.data.quotes = { sh600795: {} };
  app.State.data.indices = { sh000001: { time: 1234567 } };
  assert.equal(app.quoteTimestamp(), 1234567);

  app.State.data.indices = {};
  assert.equal(app.quoteTimestamp(), 0);
});

/* ============================================================
   标的搜索
   ------------------------------------------------------------
   接口原始响应体是 `v_hint="sh~600519~\u8d35\u5dde\u8305\u53f0~gzmt~GP-A"`
   —— 中文以**字面**反斜杠-u 转义传输。

   实现走 <script> 标签而不是 fetch：smartbox 不返回 Access-Control-Allow-Origin
   （行情端点 qt.gtimg.cn 返回，很容易想当然），fetch 会被 CORS 直接挡死。
   而浏览器把响应体当 JS 源码执行时，字符串字面量里的转义由 JavaScript 自己解掉，
   window.v_hint 拿到的已经是真中文 —— 所以解析层不需要、也不该再反转义一次。
   下面的夹具按解析层实际收到的形态写。

   parseSearchHits 是纯函数，过滤规则全在它身上；真正的取数由浏览器实测覆盖。
   ============================================================ */

/** 造一条 smartbox 记录：市场~代码~名称~拼音~类型 */
const hit = (market, code, name, pinyin, type = 'GP-A') =>
  `${market}~${code}~${name}~${pinyin}~${type}`;

test('parseSearchHits：解析出代码、中文名与拼音', () => {
  const { parseSearchHits } = load();
  const hits = parseSearchHits(hit('sh', '600519', '贵州茅台', 'gzmt'));

  assert.equal(hits.length, 1);
  assert.equal(hits[0].code, 'sh600519');
  assert.equal(hits[0].name, '贵州茅台');
  assert.equal(hits[0].pinyin, 'gzmt');
  assert.equal(hits[0].plain, '600519');
});

test('parseSearchHits：只放行 A 股——ETF / 指数 / 美股不该混进自选股', () => {
  const { parseSearchHits } = load();
  // 「mt」的真实返回：A股 + 美股 + 指数 + ETF 混在一起
  const hits = parseSearchHits([
    hit('sh', '600519', '贵州茅台', 'gzmt'),
    hit('us', 'mat.oq', '美泰', 'mt', 'GP'),
    hit('us', 'mt.n', '安赛乐米塔尔', 'aslmte', 'GP'),
    hit('sh', '000820', '煤炭指数', 'mtzs', 'ZS'),
    hit('sz', '399990', '煤炭等权', 'mtdq', 'ZS'),
    hit('sh', '601677', '明泰铝业', 'mtly'),
    hit('sh', '515220', '煤炭ETF', 'mtetf', 'ETF'),
  ].join('^'));

  // 股息工作台建立在 A 股的分红惯例、财年归集与差别化个税之上，
  // 其他品种加进来只会显示一片破折号
  assert.deepEqual(plain(hits.map((h) => h.code)), ['sh600519', 'sh601677']);
  assert.ok(hits.every((h) => h.type === 'GP-A'));
});

test('parseSearchHits：去重并受 limit 限制', () => {
  const { parseSearchHits } = load();
  const body = [
    hit('sh', '600519', '贵州茅台', 'gzmt'),
    hit('sh', '600519', '贵州茅台', 'gzmt'),   // 重复
    hit('sh', '601677', '明泰铝业', 'mtly'),
    hit('sz', '000651', '格力电器', 'gldq'),
  ].join('^');

  assert.equal(parseSearchHits(body).length, 3, '重复的应当被去掉');
  assert.equal(parseSearchHits(body, 2).length, 2);
});

test('parseSearchHits：代码位数或市场前缀不对的记录直接丢掉', () => {
  const { parseSearchHits } = load();
  const hits = parseSearchHits([
    hit('sh', '60051', '位数不足', 'x'),
    hit('sh', '6005199', '位数超了', 'x'),
    hit('xx', '600519', '市场前缀非法', 'x'),
    hit('sz', '000651', '格力电器', 'gldq'),
  ].join('^'));

  assert.deepEqual(plain(hits.map((h) => h.code)), ['sz000651']);
});

test('parseSearchHits：空值或残缺输入给空数组，不抛错', () => {
  const { parseSearchHits } = load();
  for (const bad of ['', null, undefined, 'garbage', 'sh~600519', '~~~~']) {
    assert.deepEqual(plain(parseSearchHits(bad)), [], `输入 ${JSON.stringify(bad)}`);
  }
});

test('parseSearchHits：产出的 code 已是规范形式，可直接进自选股', () => {
  const app = loadApp(['00-config.js', '20-store.js', '30-api.js', '76-view-manage.js']);
  const hits = app.parseSearchHits([
    hit('sh', '600519', '贵州茅台', 'gzmt'),
    hit('sz', '000651', '格力电器', 'gldq'),
    hit('bj', '430047', '诺思兰德', 'nsld'),
  ].join('^'));

  assert.equal(hits.length, 3);
  for (const h of hits) {
    assert.equal(app.normalizeCode(h.code), h.code, `${h.code} 应当已经是规范形式`);
  }
});

test('searchStocks：空查询直接返回空数组，不碰网络', async () => {
  const app = load();
  for (const q of ['', '   ', null, undefined]) {
    assert.deepEqual(plain(await app.searchStocks(q)), []);
  }
});

/* ============================================================
   重试
   ============================================================ */

test('withRetry：一次成功就不重试', async () => {
  const { withRetry } = load();
  let calls = 0;
  const v = await withRetry(() => { calls++; return Promise.resolve('ok'); }, 'x');
  assert.equal(v, 'ok');
  assert.equal(calls, 1);
});

test('withRetry：首次失败后重试一次并返回第二次的结果', async () => {
  const { withRetry } = load();
  let calls = 0;
  const v = await withRetry(() => {
    calls++;
    return calls === 1 ? Promise.reject(new Error('冷启动超时')) : Promise.resolve('第二次');
  }, 'x');
  assert.equal(v, '第二次');
  assert.equal(calls, 2);
});

test('withRetry：只重试一次——接口真的不可用时不许反复捶打', async () => {
  const { withRetry } = load();
  let calls = 0;
  await assert.rejects(
    () => withRetry(() => { calls++; return Promise.reject(new Error('挂了')); }, 'x'),
    /挂了/,
  );
  assert.equal(calls, 2, '总共只应该调用两次');
});

/* ============================================================
   缓存
   ============================================================ */

test('cacheSet / cacheGet：TTL 内命中，过期即失效', () => {
  const app = load();
  app.setNow(1_000_000);
  app.cacheSet('k', { a: 1 });

  assert.deepEqual(app.cacheGet('k', 60_000), { a: 1 });

  app.setNow(1_000_000 + 59_999);
  assert.deepEqual(app.cacheGet('k', 60_000), { a: 1 }, '差 1 毫秒到期，仍然命中');

  app.setNow(1_000_000 + 60_000);
  assert.equal(app.cacheGet('k', 60_000), null, '正好到期即失效');
});

test('cacheGet：没写过的键给 null', () => {
  const app = load();
  assert.equal(app.cacheGet('never-written', 60_000), null);
});

test('cacheSet：localStorage 配额满时降级为纯内存缓存，不抛错', () => {
  const app = load();
  app.__env.localStorage.failWrites = true;
  app.setNow(1_000_000);

  assert.doesNotThrow(() => app.cacheSet('k', [1, 2, 3]));
  assert.deepEqual(app.cacheGet('k', 60_000), [1, 2, 3], '内存里还在');
  assert.equal(app.__env.localStorage.getItem('cache:k'), null, '确实没落盘');
});

test('cacheGet：localStorage 里是坏 JSON 时当作未命中，不炸', () => {
  const app = load();
  app.__env.localStorage.setItem('cache:k', '{ 这不是 JSON');
  assert.equal(app.cacheGet('k', 60_000), null);
});

test('cacheGet：内存缓存丢失后能从 localStorage 恢复（刷新页面的情形）', () => {
  const app = load();
  app.setNow(1_000_000);
  app.cacheSet('k', { a: 1 });

  app.memCache.clear();  // 模拟页面刷新：内存没了，localStorage 还在
  assert.deepEqual(plain(app.cacheGet('k', 60_000)), { a: 1 });
});

/* ============================================================
   东财报表：逐只缓存 + 按行数上限分批
   ------------------------------------------------------------
   这一节钉的是一个**静默**故障：东财单次请求最多回 500 行，超了不报错，
   count 字段照实写、data 里少一截。实测 12 只票的财报总行数 1190，
   而旧实现一次性 pageSize=400 全要 —— 于是 790 行历史凭空消失，
   PE/PB 分位与连续派息年数跟着算错，界面上一点异常都看不出来。

   分批数由「单只票的最大行数」反推（见 CFG.em 注释）：
     分红 每只 ~28 行 → 8 只一批
     财报 每只 ~102 行 → 4 只一批
   ============================================================ */

/** 从请求 URL 里读出这一批问了哪些代码 */
const codesInUrl = (url) => [...decodeURIComponent(url).matchAll(/"(\d{6})"/g)].map((m) => m[1]);

/** 每个被问到的代码回一行，便于断言归位是否正确 */
function emStub(app, { rowsPerCode = 1, fail = () => false } = {}) {
  app.__env.stubJson((url, n) => {
    if (fail(codesInUrl(url), n)) return new Error('boom');
    const data = [];
    for (const c of codesInUrl(url)) {
      for (let i = 0; i < rowsPerCode; i++) {
        data.push({
          SECURITY_CODE: c,
          SECURITY_NAME_ABBR: '票' + c,
          PRETAX_BONUS_RMB: 3.5,
          EX_DIVIDEND_DATE: `2025-06-1${i} 00:00:00`,
          REPORT_DATE: '2024-12-31 00:00:00',
          PLAN_NOTICE_DATE: '2025-04-01 00:00:00',
          ASSIGN_PROGRESS: '实施方案',
          REPORTDATE: `2024-12-3${i} 00:00:00`,
          BASIC_EPS: 1.2,
        });
      }
    }
    return { result: { data } };
  });
}

const codes = (n) => Array.from({ length: n }, (_, i) => 'sh6000' + String(i).padStart(2, '0'));

test('fetchDividends：按 CFG.em.dividendChunk 分批，每批 pageSize 顶到行数上限', async () => {
  const app = load();
  emStub(app);
  await app.fetchDividends(codes(12));

  const { calls } = app.__env;
  assert.equal(calls.length, 2, '12 只票按 8 只一批应当发两次请求');
  assert.deepEqual(calls.map((u) => codesInUrl(u).length), [8, 4]);
  for (const u of calls) {
    assert.match(u, new RegExp(`pageSize=${app.CFG.em.maxRows}`), 'pageSize 必须顶到上限');
  }
});

test('fetchFinancials：财报每只票行数多得多，分批更细', async () => {
  const app = load();
  emStub(app);
  await app.fetchFinancials(codes(12));

  assert.equal(app.__env.calls.length, 3, '12 只票按 4 只一批应当发三次请求');
  assert.deepEqual(app.__env.calls.map((u) => codesInUrl(u).length), [4, 4, 4]);
});

test('分批后每批的行数不会撞上 500 行截断线', () => {
  const app = load();
  // 实测单只票的最大行数（分红 28 / 财报 102），留足余量后仍须小于上限
  assert.ok(app.CFG.em.dividendChunk * 40 <= app.CFG.em.maxRows, '分红分批太大');
  assert.ok(app.CFG.em.financialChunk * 120 <= app.CFG.em.maxRows, '财报分批太大');
});

test('fetchDividends：逐只缓存——再取时只拉没缓存过的那一只', async () => {
  const app = load();
  app.setNow(1_000_000);
  emStub(app);

  await app.fetchDividends(['sh600036', 'sh600690']);
  assert.equal(app.__env.calls.length, 1);

  // 加一只票：旧的两只必须走缓存，只有新的那只上网。
  // 旧实现的缓存键是整串代码拼起来的，加一只就全部重拉。
  app.__env.calls.length = 0;
  const out = await app.fetchDividends(['sh600036', 'sh600690', 'sz000651']);
  assert.equal(app.__env.calls.length, 1, '应当只发一次请求');
  assert.deepEqual(codesInUrl(app.__env.calls[0]), ['000651'], '而且只问新加的那一只');
  assert.deepEqual(Object.keys(out).sort(), ['sh600036', 'sh600690', 'sz000651'], '三只都要有数据');
});

test('fetchDividends：缓存过期后重新上网', async () => {
  const app = load();
  app.setNow(1_000_000);
  emStub(app);
  await app.fetchDividends(['sh600036']);

  app.__env.calls.length = 0;
  app.setNow(1_000_000 + app.CFG.ttl.dividend + 1);
  await app.fetchDividends(['sh600036']);
  assert.equal(app.__env.calls.length, 1);
});

test('fetchDividends：一批失败不拖垮其他批，失败的票也不会被写进缓存', async () => {
  const app = load();
  app.setNow(1_000_000);
  // 第二批（第 9~12 只）失败
  emStub(app, { fail: (_c, n) => n === 2 });

  const out = await app.fetchDividends(codes(12));
  assert.equal(Object.keys(out).length, 8, '成功的八只要照常返回');
  assert.equal(out['sh600008'], undefined, '失败那批不该凭空多出空数组');

  // 失败的票没写缓存，所以下一次会重试；成功的票不会
  app.__env.calls.length = 0;
  emStub(app);
  await app.fetchDividends(codes(12));
  assert.deepEqual(app.__env.calls.map((u) => codesInUrl(u).length), [4], '只重试失败的那四只');
});

test('fetchDividends：全部批次都失败才抛错——调用方要能区分「接口挂了」和「这些票不分红」', async () => {
  const app = load();
  emStub(app, { fail: () => true });
  await assert.rejects(() => app.fetchDividends(codes(12)));
});

test('fetchDividends：10 派 X 元换算成每股派息，字段按代码归位', async () => {
  const app = load();
  emStub(app);
  const out = await app.fetchDividends(['sh600036', 'sz000651']);
  assert.equal(out['sh600036'][0].dps, 0.35, 'PRETAX_BONUS_RMB 3.5 → 每股 0.35');
  assert.equal(out['sh600036'][0].exDate, '2025-06-10');
  assert.equal(out['sz000651'].length, 1);
});

test('fetchDividends：空代码列表不发请求', async () => {
  const app = load();
  emStub(app);
  assert.deepEqual(plain(await app.fetchDividends([])), {});
  assert.equal(app.__env.calls.length, 0);
});

/* ============================================================
   搜索降级：联想接口不可用时按代码直查
   ------------------------------------------------------------
   fetchSearchHint 靠注入 <script> 取数，沙箱里没有 document，
   这里正好模拟「广告插件/公司网络屏蔽了 gtimg.cn」的真实故障：
   联想彻底不可用，但用户知道代码时仍然必须能查到票。
   ============================================================ */

test('searchStocks：联想挂了但输入是合法代码时，改问行情接口并带回正式简称', async () => {
  const app = load();
  // 替身把响应体按 UTF-8 编码、源码按 GBK 解码，中文过不去这一层，
  // 名字用 ASCII 写（真实响应是 GBK 中文，编解码本身另有用例覆盖）
  app.__env.stubGbk('v_sh600519="1~MOUTAI~600519~1348.82~1346.50~1346.50~30327~15850~14477~' +
    Array.from({ length: 45 }, (_, i) => 'x' + i).join('~') + '";');
  const hits = plain(await app.searchStocks('600519'));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].code, 'sh600519');
  assert.equal(hits[0].name, 'MOUTAI', '名称以行情接口为准');
  assert.equal(hits[0].direct, true, '标记成直查结果，界面上可以区别对待');
});

test('searchStocks：联想挂了且输入不是代码时给空数组，不去瞎猜', async () => {
  const app = load();
  const hits = plain(await app.searchStocks('茅台'));
  assert.deepEqual(hits, []);
});

test('searchStocks：代码合法但行情查无此票时给空数组', async () => {
  const app = load();
  app.__env.stubGbk('v_sh600519="";');
  assert.deepEqual(plain(await app.searchStocks('600519')), []);
});

/* ============================================================
   缓存清理
   ============================================================ */

test('pruneCache：配额满时清掉最旧的一半 cache: 条目，用户存档不动', () => {
  const app = load();
  for (let i = 0; i < 10; i++) {
    app.setNow(1_000_000 + i * 1000);
    app.cacheSet('k' + i, { i });
  }
  app.__env.localStorage.setItem(app.APP.storeKey, '{"watchlist":[]}');

  app.pruneCache();

  const left = [];
  for (let i = 0; i < 10; i++) if (app.__env.localStorage.getItem('cache:k' + i)) left.push(i);
  assert.deepEqual(left, [5, 6, 7, 8, 9], '留下的应当是最新的五条');
  assert.ok(app.__env.localStorage.getItem(app.APP.storeKey), '用户存档不在清理范围内');
});

/* ============================================================
   东财联想（中文名 / 行业词）
   ------------------------------------------------------------
   加这个源是因为 smartbox 有个致命短板：中文行业词几乎只回 ETF。
   实测「银行」十条全是银行 ETF，按 A 股过滤完一条不剩 —— 而用户
   想要的是招商银行、浦发银行。东财这条正好补上，两者合并去重。
   ============================================================ */

/** 东财 suggest 的一条记录（字段名照抄真实响应） */
const emRow = (Code, Name, PinYin, Classify = 'AStock', SecurityTypeName = '沪A') =>
  ({ Code, Name, PinYin, Classify, SecurityTypeName });

const emJson = (...rows) => ({ QuotationCodeTable: { Data: rows } });

test('parseEmSuggest：取出代码、中文名与拼音，代码带上交易所前缀', () => {
  const { parseEmSuggest } = load();
  const hits = plain(parseEmSuggest(emJson(
    emRow('600036', '招商银行', 'ZSYH'),
    emRow('000001', '平安银行', 'PAYH', 'AStock', '深A'),
  )));
  assert.deepEqual(hits.map((h) => [h.code, h.name, h.pinyin]), [
    ['sh600036', '招商银行', 'zsyh'],
    ['sz000001', '平安银行', 'payh'],
  ]);
});

test('parseEmSuggest：板块、指数、基金、美股一律挡在门外，港股放行', () => {
  const { parseEmSuggest } = load();
  const hits = plain(parseEmSuggest(emJson(
    emRow('BK0475', '银行Ⅱ', 'YH2', 'BK', '板块'),
    emRow('014269', '嘉实北交所精选', 'JS', 'OTCFUND', '基金'),
    emRow('03690', '美团-W', 'MT', 'HK', '港股'),
    emRow('MAT', '美泰', 'MT', 'UsStock', '美股'),
    emRow('600036', '招商银行', 'ZSYH'),
  )));
  assert.deepEqual(hits.map((h) => h.code), ['hk03690', 'sh600036'], '美股仍在门外——只做了港股');
});

test('parseEmSuggest：人民币柜台（8 开头）不放行——它以人民币交易，会让港币计价的前提失效', () => {
  const { parseEmSuggest } = load();
  const hits = plain(parseEmSuggest(emJson(
    emRow('00700', '腾讯控股', 'TXKG', 'HK', '港股'),
    emRow('80700', '腾讯控股-R', 'TXKGR', 'HK', '港股'),
  )));
  assert.deepEqual(hits.map((h) => h.code), ['hk00700']);
});

test('parseEmSuggest：北交所（京A）放行，新三板不放行——前者能交易，后者本工具算不了', () => {
  const { parseEmSuggest } = load();
  const hits = plain(parseEmSuggest(emJson(
    emRow('920047', '诺思兰德', 'NSLD', 'NEEQ', '京A'),
    emRow('835688', '平安环保', 'PAHB', 'NEEQ', '三板'),
  )));
  assert.deepEqual(hits.map((h) => h.code), ['bj920047']);
});

test('parseEmSuggest：响应不是预期形状时给空数组，不抛错', () => {
  const { parseEmSuggest } = load();
  for (const bad of [null, undefined, {}, { QuotationCodeTable: {} }, { QuotationCodeTable: { Data: 'x' } }]) {
    assert.deepEqual(plain(parseEmSuggest(bad)), [], JSON.stringify(bad));
  }
});

test('parseEmSuggest：去重并受 limit 限制', () => {
  const { parseEmSuggest } = load();
  const hits = plain(parseEmSuggest(emJson(
    emRow('600036', '招商银行', 'ZSYH'),
    emRow('600036', '招商银行', 'ZSYH'),
    emRow('600000', '浦发银行', 'PFYH'),
    emRow('600015', '华夏银行', 'HXYH'),
  ), 2));
  assert.deepEqual(hits.map((h) => h.code), ['sh600036', 'sh600000']);
});

test('normalizeCode：92 开头是北交所新代码段，不能按首位 9 判成沪市', () => {
  const { normalizeCode } = load();
  // 北交所 2023 年起把 430/83x 段换成 920xxx。判成 sh920047 的话，
  // 行情接口查无此票；bj920047 才是诺思兰德。
  assert.equal(normalizeCode('920047'), 'bj920047');
  assert.equal(normalizeCode('900901'), 'sh900901', '900 开头仍是沪B，不能被 92 规则误伤');
});

test('emReport：上游把「一行都没有」报成 success:false，那是合法答案不是故障', async () => {
  const app = load();
  // 从没分过红的票、刚上市还没出财报的票都会拿到这个响应
  app.__env.stubJson(() => ({ version: null, result: null, success: false, message: '返回数据为空', code: 9201 }));

  const out = plain(await app.fetchDividends(['sh600002']));
  assert.deepEqual(out, { sh600002: [] }, '应当是「这只票没有分红记录」，不是抛错');

  // 而且要写进缓存：否则每次打开页面都为一只查不出东西的票白跑一趟
  app.__env.calls.length = 0;
  await app.fetchDividends(['sh600002']);
  assert.equal(app.__env.calls.length, 0, '第二次应当命中缓存');
});

test('emReport：真正的接口错误照旧抛出，不能跟空结果混为一谈', async () => {
  const app = load();
  app.__env.stubJson(() => ({ result: null, success: false, message: '报表配置不存在', code: 9501 }));
  await assert.rejects(() => app.fetchDividends(['sh600036']), /报表配置不存在/);
});
