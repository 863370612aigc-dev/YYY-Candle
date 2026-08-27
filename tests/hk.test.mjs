/**
 * 港股接入。
 *
 * 两处都是「猜错了不会报错，只会安静地显示错数字」的地方：
 *
 *   行情  同一个端点返回的是另一套排布（78 段），单位还全都跟 A 股相反
 *         —— 成交量是股不是手、成交额是元不是万元、PB 在 58 不在 46。
 *   分红  金额埋在一句中文里，实测 10 只票 256 条记录、30 种句式变体。
 *
 * 所以这份夹具全部抄自真实响应，一条都不是编的：这种解析靠想象力写不对。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './harness.mjs';

const FILES = ['00-config.js', '20-store.js', '30-api.js'];
const load = () => loadApp(FILES);

/* ============================================================
   分红说明解析
   ============================================================ */

test('parseHkDividend：直接以港币宣派', () => {
  const { parseHkDividend } = load();
  assert.deepEqual(plain(parseHkDividend('每股派港币5.3元')), { hkd: 5.3, amount: 5.3, currency: 'HKD' });
  assert.equal(parseHkDividend('每股派港币4.46元(可选择以股代息)').hkd, 4.46, '以股代息不影响现金金额');
});

test('parseHkDividend：人民币宣派时取接口自带的港币折算值——不必自己找汇率源', () => {
  const { parseHkDividend } = load();
  const cases = [
    ['每股派人民币0.1689元(相当于港币0.19441元)', 0.19441],
    ['每股派人民币0.2617元(相当于港币0.330354元(计算值))', 0.330354],
    ['每股派人民币0.184元(相当于港币0.220708元,汇率0.83368)', 0.220708],
    ['每股派人民币0.17元(含税)(相当于港币0.193278元(计算值))', 0.193278],
    ['每股派人民币0.065元(相当于港币0.07354772,汇率0.88378)', 0.07354772],
    ['每股派人民币0.62元(相当于港币0.707157港元)', 0.707157],
    ['每股派人民币0.15元(相当于港币股0.1834元)', 0.1834],
    ['每股派人民币0.2元(相等于港币0.2065元)', 0.2065],
    ['每股派人民币0.25元(相等於每股0.3149港元)', 0.3149],
  ];
  for (const [text, hkd] of cases) assert.equal(parseHkDividend(text)?.hkd, hkd, text);
});

test('parseHkDividend：汇率子句里的「港币1.00元」绝不能被当成派息', () => {
  const { parseHkDividend } = load();
  // 这两条里「港币」出现两次，第一次在汇率子句里，值是 1.00
  assert.equal(parseHkDividend('每股派人民币0.2365元(汇率港币1.00元:人民币0.81419元)(相当于港币0.2904元)').hkd, 0.2904);
  assert.equal(parseHkDividend('每股派人民币0.3元(汇率人民币0.79964元:港币1.00元)(相当于港币0.3752元)').hkd, 0.3752);
});

test('parseHkDividend：分拆派股不是现金分红——算进去股息率会虚高几倍', () => {
  const { parseHkDividend } = load();
  // 腾讯派京东、派美团。美团那条带着「相当于每股派18.13港元」，是它常规
  // 年度派息（5.3）的三倍多；当成现金就凭空造出一个假的高股息，
  // 而虚高的股息率正是股息陷阱的入口
  for (const text of [
    '特殊说明:每10股分派1股美团B类普通股股份(相当于每股派18.13港元)',
    '特殊说明:每21股腾讯股份分派1股京东集团A类普通股股份',
    '每3900股分派1股腾讯音乐娱乐集团美国预托股份',
    '每1256股分派1股China Literature Ltd.预留股份',
  ]) {
    assert.equal(parseHkDividend(text), null, text);
  }
});

test('parseHkDividend：同一条里既有现金又有送股时，只取现金那部分', () => {
  const { parseHkDividend } = load();
  // 送股那半句也带港币折算值 0.6336，不能盖掉现金的 0.5
  assert.equal(parseHkDividend('每股派港币0.5元(相当于人民币0.5元),每10股派送10股(相当于港币0.6336元)').hkd, 0.5);
});

test('parseHkDividend：美元宣派同样走港币折算值', () => {
  const { parseHkDividend } = load();
  assert.deepEqual(plain(parseHkDividend('每股派美元0.1元(相当于港币0.784234元(计算值))')),
    { hkd: 0.784234, amount: 0.1, currency: 'USD' });
});

test('parseHkDividend：空值与没有现金子句的一律给 null，不抛错', () => {
  const { parseHkDividend } = load();
  for (const bad of ['', null, undefined, '每股派港币0元', '不分配']) {
    assert.equal(parseHkDividend(bad), null, JSON.stringify(bad));
  }
});

/* ============================================================
   期间归集
   ============================================================ */

test('hkReportDate：期间映射到报告期，好让港股沿用 A 股那套财年归集', () => {
  const { hkReportDate } = load();
  assert.deepEqual(plain(hkReportDate('2025末期')), { reportDate: '2025-12-31', special: false });
  assert.deepEqual(plain(hkReportDate('2025中期')), { reportDate: '2025-06-30', special: false });
  assert.deepEqual(plain(hkReportDate('2025一季')), { reportDate: '2025-03-31', special: false });
  assert.deepEqual(plain(hkReportDate('2025三季')), { reportDate: '2025-09-30', special: false });
  assert.deepEqual(plain(hkReportDate('2025四季')), { reportDate: '2025-12-31', special: false },
    '四季派完这个财年才算完整');
});

test('hkReportDate：特别分配单独标出——一次性的钱不能拿去推算明年的股息率', () => {
  const { hkReportDate } = load();
  assert.deepEqual(plain(hkReportDate('特别分配')), { reportDate: null, special: true });
});

/* ============================================================
   代码与市场
   ============================================================ */

test('normalizeCode：港股按位数区分，3~5 位补零——用户不会去数前面该打几个零', () => {
  const { normalizeCode } = load();
  assert.equal(normalizeCode('00700'), 'hk00700');
  assert.equal(normalizeCode('0700'), 'hk00700');
  assert.equal(normalizeCode('700'), 'hk00700');
  assert.equal(normalizeCode('hk00700'), 'hk00700');
  assert.equal(normalizeCode('HK09988'), 'hk09988');
  assert.equal(normalizeCode('600795'), 'sh600795', '6 位仍然是 A 股，两个市场靠位数分开');
  assert.equal(normalizeCode('70'), null, '1~2 位更像是还没打完');
});

test('codeOf：hk 前缀也要剥掉——漏掉它接口会安静地回一个空结果', () => {
  const { codeOf } = load();
  // 实测踩过：filter 拼成 SECUCODE="hk00700.HK"，东财不报错，只回「返回数据为空」，
  // 于是港股分红全是 0，界面上看不出任何异常
  assert.equal(codeOf('hk00700'), '00700');
  assert.equal(codeOf('sh600795'), '600795');
  assert.equal(codeOf('bj920047'), '920047');
});

test('marketOf：只认前缀，不去猜数字段位', () => {
  const { marketOf } = load();
  assert.equal(marketOf('hk00700'), 'hk');
  assert.equal(marketOf('sh600795'), 'a');
  assert.equal(marketOf('sz000933'), 'a');
  assert.equal(marketOf('bj920047'), 'a');
});

/* ============================================================
   行情字段
   ============================================================ */

/** 按 docs/FIELD_MAP.md 港股一节造一行腾讯 00700 的真实行情 */
function hkFields(over = {}) {
  const f = Array.from({ length: 78 }, (_, i) => `HKSENTINEL${i}`);
  Object.assign(f, {
    0: '100',
    1: '腾讯控股',
    2: '00700',
    3: '449.000',
    4: '461.600',
    5: '446.400',
    30: '2026/08/13 09:46:08',
    31: '-12.600',
    32: '-2.73',
    33: '452.200',
    34: '444.000',
    36: '14240953.0',      // 股
    37: '6378050578.54',   // 元
    39: '16.38',
    43: '1.78',
    44: '40781.4204',
    45: '40781.4204',
    46: 'TENCENT',
    47: '1.18',
    48: '677.700',
    49: '411.000',
    58: '3.12',
  });
  return Object.assign(f, over);
}

test('parseQuoteHk：三个单位陷阱都跟 A 股相反，必须在这一层换算掉', () => {
  const { parseQuoteHk } = load();
  const q = parseQuoteHk('hk00700', hkFields());
  assert.equal(q.volume, 142409.53, '港股给的是股，除以 100 换成手');
  assert.equal(q.amount, 637805.057854, '港股给的是元，除以 1e4 换成万元');
  assert.equal(q.time, Date.UTC(2026, 7, 13, 9, 46, 8) - 8 * 3600000, '斜杠格式时间戳');
});

test('parseQuoteHk：PB 在 58 不在 46，读错位置只会安静地显示一个错数字', () => {
  const { parseQuoteHk } = load();
  const q = parseQuoteHk('hk00700', hkFields());
  assert.equal(q.pb, 3.12);
  assert.equal(q.pe, 16.38);
  assert.equal(q.price, 449);
  assert.equal(q.changePct, -2.73);
  assert.equal(q.vendorYield, 1.18, '交易所自算的股息率，用来跟我们自己算的交叉校验');
  assert.equal(q.market, 'hk');
});

test('parseQuoteHk：未核验的索引不得混进结果——字段集合是封闭的', () => {
  const { parseQuoteHk } = load();
  const q = parseQuoteHk('hk00700', hkFields());
  const leaked = Object.values(q).filter((v) => typeof v === 'string' && v.startsWith('HKSENTINEL'));
  assert.deepEqual(leaked, [], '读到了没核验过的索引');
});

test('parseQuoteHk：段数不足或没有现价时给 null', () => {
  const { parseQuoteHk } = load();
  assert.equal(parseQuoteHk('hk00700', hkFields().slice(0, 59)), null);
  assert.equal(parseQuoteHk('hk00700', hkFields({ 3: '' })), null);
});

test('parseHkQuoteTime：斜杠格式按香港时间解释；格式不对给 0 不给 Invalid Date', () => {
  const { parseHkQuoteTime } = load();
  assert.equal(parseHkQuoteTime('2026/08/13 09:46:08'), Date.UTC(2026, 7, 13, 9, 46, 8) - 8 * 3600000);
  for (const bad of ['', null, undefined, '20260813094608', '2026-08-13 09:46:08']) {
    assert.equal(parseHkQuoteTime(bad), 0, JSON.stringify(bad));
  }
});

/* ============================================================
   搜索：短代码这一路
   ------------------------------------------------------------
   沙箱里没有 document，两个联想源（都靠注入 <script> 取数）必然失败 ——
   这正好是真实的「广告插件屏蔽 gtimg.cn」故障，也让这几条用例只测
   新加的港股直查这一路。
   ============================================================ */

/** 造一条腾讯的港股行情响应，并记下每次请求的 URL */
function stubHkQuote(app, { body } = {}) {
  const urls = [];
  app.__env.fetchImpl = (url) => {
    urls.push(String(url));
    const text = body ?? `v_hk00700="${hkFields().join('~')}";`;
    return { ok: true, arrayBuffer: async () => new TextEncoder().encode(text).buffer };
  };
  return urls;
}

test('searchStocks：3~5 位数字按港股代码直查——「700」「0700」都该落到腾讯', async () => {
  for (const q of ['700', '0700', '00700']) {
    const app = load();
    stubHkQuote(app);
    const hits = plain(await app.searchStocks(q));
    assert.equal(hits.length, 1, q);
    assert.equal(hits[0].code, 'hk00700', q);
    assert.equal(hits[0].kind, 'hk', '标成港股，下拉才能把它跟 A 股区分开');
    assert.equal(hits[0].type, 'GP', '类型码也得跟着市场走');
  }
});

test('searchStocks：6 位数字不去问港股——那是 A 股代码，凭空多打一次请求没有意义', async () => {
  const app = load();
  const urls = stubHkQuote(app, { body: 'v_sh600519="";' });
  await app.searchStocks('600519');
  assert.equal(urls.length, 1, '只应问一次行情');
  assert.ok(urls[0].includes('sh600519'), urls[0]);
  assert.ok(!urls.some((u) => u.includes('hk')), '不该出现港股代码：' + urls.join(' '));
});

test('searchStocks：港股这一路查无此票时不再用同一个代码问第二遍', async () => {
  const app = load();
  const urls = stubHkQuote(app, { body: 'v_hk00700="";' });
  assert.deepEqual(plain(await app.searchStocks('700')), []);
  assert.equal(urls.length, 1, '同一个代码问两次是纯浪费——第二次的答案不会变');
});
