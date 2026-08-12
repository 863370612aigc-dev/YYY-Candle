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

  assert.deepEqual(Object.keys(q).sort(), [
    'amount', 'amplitude', 'avgPrice', 'change', 'changePct', 'code', 'floatCap',
    'high', 'limitDown', 'limitUp', 'low', 'name', 'open', 'pb', 'pe', 'prevClose',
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
   ============================================================ */

/**
 * 让 httpGet 返回一段预设的 smartbox 响应。
 *
 * 夹具一律用 String.raw：smartbox 传的是**字面**反斜杠-u 转义，
 * 写成普通字符串的话 JavaScript 自己就把 贵 解析成「贵」了，
 * 于是测的是「已经解好的中文」，反而盖住了 unescapeU 有没有生效。
 */
const withSearchResponse = (app, hintBody) => app.__env.stubGbk(`v_hint="${hintBody}"`);

/**
 * 把中文名转成 smartbox 真实传输的形态：每个非 ASCII 字符写成
 * 反斜杠 + u + 四位十六进制。这里生成而不是手写，是因为手写的
 * 转义序列会先被 JavaScript 自己解掉，测出来的就不是真实响应了。
 */
const escName = (s) => [...s]
  .map((c) => (c.charCodeAt(0) < 128 ? c : '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
  .join('');

/** 造一条 smartbox 记录：市场~代码~名称~拼音~类型 */
const hit = (market, code, name, pinyin, type = 'GP-A') =>
  `${market}~${code}~${escName(name)}~${pinyin}~${type}`;

test('searchStocks：中文名 / 全拼 / 简拼 / 代码都能落到同一只票', async () => {
  const app = load();
  withSearchResponse(app, hit('sh', '600519', '贵州茅台', 'gzmt'));

  for (const q of ['贵州茅台', 'maotai', 'mt', '600519']) {
    const hits = await app.searchStocks(q);
    assert.equal(hits.length, 1, `输入「${q}」应当有结果`);
    assert.equal(hits[0].code, 'sh600519');
    assert.equal(hits[0].name, '贵州茅台', 'Unicode 转义必须还原成中文，否则界面上是一串转义符');
    assert.equal(hits[0].pinyin, 'gzmt');
  }
});

test('searchStocks：只放行 A 股——ETF / 指数 / 美股不该混进来', async () => {
  const app = load();
  // 「mt」的真实返回：A股 + 美股 + 指数混在一起
  withSearchResponse(app, [
    hit('sh', '600519', '贵州茅台', 'gzmt'),
    hit('us', 'mat.oq', '美泰', 'mt', 'GP'),
    hit('us', 'mt.n', '安赛乐米塔尔', 'aslmte', 'GP'),
    hit('sh', '000820', '煤炭指数', 'mtzs', 'ZS'),
    hit('sz', '399990', '煤炭等权', 'mtdq', 'ZS'),
    hit('sh', '601677', '明泰铝业', 'mtly'),
    hit('sh', '515220', '煤炭ETF', 'mtetf', 'ETF'),
  ].join('^'));

  const hits = await app.searchStocks('mt');
  assert.deepEqual(plain(hits.map((h) => h.code)), ['sh600519', 'sh601677']);
  // 股息工作台建立在 A 股分红惯例上，其他品种加进来只会显示一片破折号
  assert.ok(hits.every((h) => h.type === 'GP-A'));
});

test('searchStocks：结果去重并受 limit 限制', async () => {
  const app = load();
  withSearchResponse(app, [
    hit('sh', '600519', '贵州茅台', 'gzmt'),
    hit('sh', '600519', '贵州茅台', 'gzmt'),   // 重复
    hit('sh', '601677', '明泰铝业', 'mtly'),
    hit('sz', '000651', '格力电器', 'gldq'),
  ].join('^'));

  assert.equal((await app.searchStocks('x')).length, 3, '重复的应当被去掉');
  assert.equal((await app.searchStocks('x', { limit: 2 })).length, 2);
});

test('searchStocks：空查询直接返回空数组，不打接口', async () => {
  const app = load();
  let called = false;
  app.__env.fetchImpl = () => { called = true; throw new Error('不该被调用'); };

  for (const q of ['', '   ', null, undefined]) {
    assert.deepEqual(plain(await app.searchStocks(q)), []);
  }
  assert.equal(called, false);
});

test('searchStocks：接口返回空 hint 或格式异常时给空数组，不抛错', async () => {
  const app = load();
  for (const body of ['', 'sh~600519', '~~~~', 'garbage']) {
    withSearchResponse(app, body);
    assert.deepEqual(plain(await app.searchStocks('x')), [], `body=${body}`);
  }
});

test('searchStocks：代码位数不对的记录直接丢掉，不让脏数据进自选股', async () => {
  const app = load();
  withSearchResponse(app, [
    hit('sh', '60051', '位数不足', 'x'),
    hit('sh', '6005199', '位数超了', 'x'),
    hit('xx', '600519', '市场前缀非法', 'x'),
    hit('sz', '000651', '格力电器', 'gldq'),
  ].join('^'));

  const hits = await app.searchStocks('x');
  assert.deepEqual(plain(hits.map((h) => h.code)), ['sz000651']);
});

test('searchStocks：返回的 code 能直接喂给 normalizeCode 而不被改写', async () => {
  const app = loadApp(['00-config.js', '20-store.js', '30-api.js', '76-view-manage.js']);
  app.__env.stubGbk(
    'v_hint="sh~600519~贵州茅台~gzmt~GP-A^sz~000651~格力电器~glbq~GP-A^bj~430047~诺思兰德~nsld~GP-A"',
  );

  for (const h of await app.searchStocks('x')) {
    assert.equal(app.normalizeCode(h.code), h.code, `${h.code} 应当已经是规范形式`);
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
