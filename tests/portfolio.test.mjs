/**
 * 持仓与组合口径。
 *
 * 这一层直接决定用户看到的「我赚了多少」，算错没人能一眼发现。
 * 重点盯三件事：
 *   1. 没录持仓时行为与加持仓之前完全一致（等权口径不许被动了）
 *   2. 「没录入」「持有 0 股」「录了但拿不到行情」三种缺失各自的表现
 *   3. 市值加权确实是按市值加权，不是算术平均
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './harness.mjs';

const load = () => loadApp();

/** 造一个干净的组合：给定 [代码, 现价, 每股派息, 股数?, 成本?] */
function setup(rows) {
  const app = load();
  app.State.watchlist = rows.map(([code, , , shares, cost]) => ({
    code, zh: code, en: code, dps: null,
    ...(shares === undefined ? {} : { shares }),
    ...(cost === undefined ? {} : { cost }),
  }));
  app.State.data.quotes = {};
  for (const [code, price, dps] of rows) {
    app.State.data.quotes[code] = { code, price, prevClose: price, change: 0, changePct: 0 };
    // 用手工派息口径，绕开分红接口数据，让测试只盯组合数学
    const s = app.State.watchlist.find((x) => x.code === code);
    s.dps = dps;
  }
  app.State.basis = 'manual';
  return app;
}

/* ============================================================
   positionOf
   ============================================================ */

test('positionOf：没录股数时返回 null——「没录入」不是「持有 0 股」', () => {
  const app = setup([['sh600795', 5, 0.25]]);
  assert.equal(app.positionOf('sh600795'), null);
});

test('positionOf：录了 0 股（已清仓但继续观察）同样不算持仓', () => {
  const app = setup([['sh600795', 5, 0.25, 0]]);
  assert.equal(app.positionOf('sh600795'), null);
});

test('positionOf：股数 + 成本齐全时，市值、盈亏、成本股息率都算出来', () => {
  const app = setup([['sh600795', 5, 0.25, 10000, 4]]);
  const p = app.positionOf('sh600795');

  assert.equal(p.shares, 10000);
  assert.equal(p.cost, 4);
  assert.equal(p.value, 50000, '10000 股 × 5 元');
  assert.equal(p.costValue, 40000);
  assert.equal(p.pnl, 10000);
  assert.equal(p.pnlPct, 25);
  assert.equal(p.annualDividend, 2500, '10000 股 × 0.25 元');
  assert.equal(p.yieldOnCost, 6.25, '0.25 / 4 = 6.25%，高于按现价的 5%');
});

test('positionOf：只录股数没录成本时，市值照算，盈亏类字段为 null', () => {
  const app = setup([['sh600795', 5, 0.25, 10000]]);
  const p = app.positionOf('sh600795');

  assert.equal(p.value, 50000);
  assert.equal(p.annualDividend, 2500);
  assert.equal(p.costValue, null);
  assert.equal(p.pnl, null);
  assert.equal(p.pnlPct, null);
  assert.equal(p.yieldOnCost, null);
});

test('positionOf：行情拿不到价格时市值为 null，不退化成 0', () => {
  const app = setup([['sh600795', 5, 0.25, 10000, 4]]);
  delete app.State.data.quotes.sh600795;
  const p = app.positionOf('sh600795');

  assert.equal(p.value, null, '0 元市值会被当成真的一分不值');
  assert.equal(p.pnl, null);
  assert.equal(p.annualDividend, 2500, '股息只跟股数和派息有关，跟现价无关');
});

test('positionOf：手工改价后市值跟着手工价走', () => {
  const app = setup([['sh600795', 5, 0.25, 10000, 4]]);
  app.setOverride('sh600795', 'price', 6);
  assert.equal(app.positionOf('sh600795').value, 60000);
});

test('positionOf：今日盈亏 = 每股涨跌额 × 股数', () => {
  const app = setup([['sh600795', 5, 0.25, 10000, 4]]);
  app.State.data.quotes.sh600795.change = -0.08;
  assert.equal(Math.round(app.positionOf('sh600795').todayPnl), -800);
});

test('positionOf：股数为负数或非数字一律当作没录', () => {
  for (const bad of [-100, NaN, Infinity, null, undefined, '1000']) {
    const app = setup([['sh600795', 5, 0.25, bad]]);
    assert.equal(app.positionOf('sh600795'), null, `shares=${String(bad)} 应当不算持仓`);
  }
});

/* ============================================================
   等权口径不许被破坏
   ============================================================ */

test('一只都没录持仓时是等权口径，组合股息率 = 各标的算术平均', () => {
  const app = setup([
    ['sh600795', 5, 0.25],   // 5%
    ['sz000933', 10, 0.30],  // 3%
  ]);
  const p = app.portfolioStats();

  assert.equal(p.mode, 'equal');
  assert.equal(p.covered, 0);
  assert.equal(p.count, 2);
  assert.equal(p.avgYield, 4, '(5 + 3) / 2');
  assert.equal(p.totalValue, null, '等权口径下不许凭空造出金额');
  assert.equal(p.weightedYield, null);
  assert.equal(p.annualDividend, null);
});

test('等权口径下的达标计数按最低档位判定，与持仓无关', () => {
  const app = setup([
    ['sh600795', 5, 0.25],    // 5% ≥ 4%
    ['sz000933', 10, 0.30],   // 3% < 4%
  ]);
  assert.equal(app.portfolioStats().metCount, 1);
});

test('hasPositions：只要有一只录了股数就为真', () => {
  assert.equal(setup([['sh600795', 5, 0.25]]).hasPositions(), false);
  assert.equal(setup([['sh600795', 5, 0.25, 0]]).hasPositions(), false);
  assert.equal(setup([['sh600795', 5, 0.25, 100]]).hasPositions(), true);
});

/* ============================================================
   持仓口径
   ============================================================ */

test('组合股息率按市值加权，不是算术平均——大仓位就该更有话语权', () => {
  const app = setup([
    ['sh600795', 5, 0.25, 180000],  // 市值 90 万，股息率 5%
    ['sz000933', 10, 0.30, 10000],  // 市值 10 万，股息率 3%
  ]);
  const p = app.portfolioStats();

  assert.equal(p.mode, 'position');
  assert.equal(p.totalValue, 1000000);
  assert.equal(p.annualDividend, 48000, '45000 + 3000');
  assert.equal(p.weightedYield, 4.8, '按市值加权是 4.8%，算术平均会给出 4%');
  assert.notEqual(p.weightedYield, p.avgYield);
});

test('仓位占比按市值算，合计 100%', () => {
  const app = setup([
    ['sh600795', 5, 0.25, 180000],
    ['sz000933', 10, 0.30, 10000],
  ]);
  const p = app.portfolioStats();
  assert.deepEqual(plain(p.positions.map((x) => x.weight)), [90, 10]);
  assert.equal(p.positions.reduce((a, x) => a + x.weight, 0), 100);
});

test('浮动盈亏 = 总市值 − 总成本，百分比按成本算', () => {
  const app = setup([
    ['sh600795', 5, 0.25, 10000, 4],   // 市值 5 万，成本 4 万
    ['sz000933', 10, 0.30, 1000, 12],  // 市值 1 万，成本 1.2 万
  ]);
  const p = app.portfolioStats();

  assert.equal(p.totalValue, 60000);
  assert.equal(p.totalCost, 52000);
  assert.equal(p.pnl, 8000);
  assert.ok(Math.abs(p.pnlPct - (8000 / 52000) * 100) < 1e-9);
});

test('组合成本股息率高于市值股息率——只要现价高于成本', () => {
  const app = setup([['sh600795', 5, 0.25, 10000, 4]]);
  const p = app.portfolioStats();
  assert.equal(p.weightedYield, 5);
  assert.equal(p.yieldOnCost, 6.25);
});

test('年度股息按当前持股期限档扣税', () => {
  const app = setup([['sh600795', 5, 0.25, 10000, 4]]);

  app.State.taxTier = 'over1y';
  assert.equal(app.portfolioStats().annualDividendAfterTax, 2500, '持股超 1 年免税');

  app.State.taxTier = '1m_1y';
  assert.equal(app.portfolioStats().annualDividendAfterTax, 2250, '10% 税');

  app.State.taxTier = 'under1m';
  assert.equal(app.portfolioStats().annualDividendAfterTax, 2000, '20% 税');
});

test('部分标的没录持仓时只汇总录了的那部分，并如实报出覆盖数', () => {
  const app = setup([
    ['sh600795', 5, 0.25, 10000, 4],
    ['sz000933', 10, 0.30],           // 只观察，没持仓
    ['sh600011', 7, 0.40, 1000, 6],
  ]);
  const p = app.portfolioStats();

  assert.equal(p.count, 3);
  assert.equal(p.covered, 2);
  assert.equal(p.priced, 2);
  assert.equal(p.totalValue, 57000, '50000 + 7000，不含没录的那只');
  assert.equal(p.positions.length, 2);
});

test('持仓里有行情缺失时，priced 小于 covered——界面据此提示金额不完整', () => {
  const app = setup([
    ['sh600795', 5, 0.25, 10000, 4],
    ['sz000933', 10, 0.30, 1000, 8],
  ]);
  delete app.State.data.quotes.sz000933;
  const p = app.portfolioStats();

  assert.equal(p.covered, 2);
  assert.equal(p.priced, 1);
  assert.equal(p.totalValue, 50000, '拿不到价的那只不计入市值');
  assert.equal(p.annualDividend, 2800, '但它的股息照算：2500 + 300');
});

test('持仓口径下等权字段照样算出来，供界面做对照', () => {
  const app = setup([
    ['sh600795', 5, 0.25, 180000],
    ['sz000933', 10, 0.30, 10000],
  ]);
  const p = app.portfolioStats();
  assert.equal(p.avgYield, 4, '算术平均仍然可用');
  assert.equal(p.weightedYield, 4.8);
});

test('自选股为空时不炸，各项为 null 而不是 0 或 NaN', () => {
  const app = load();
  app.State.watchlist = [];
  const p = app.portfolioStats();

  assert.equal(p.mode, 'equal');
  assert.equal(p.count, 0);
  assert.equal(p.covered, 0);
  assert.equal(p.avgYield, null);
  assert.equal(p.totalValue, null);
  assert.equal(p.pnl, null);
  assert.ok(!Object.values(p).some((v) => Number.isNaN(v)), '不许出现 NaN');
});

/* ============================================================
   持仓不进分享链接
   ============================================================ */

test('分享链接不携带股数与成本——那是账户信息', () => {
  const app = setup([['sh600795', 5, 0.25, 10000, 4]]);
  const url = app.buildShareUrl();
  const payload = app.b64urlDecode(url.slice(url.indexOf('#s=') + 3));

  assert.ok(!payload.includes('10000'), `股数泄漏进了分享链接: ${payload}`);
  assert.ok(!payload.includes('shares'), '字段名泄漏进了分享链接');
  assert.ok(payload.includes('sh600795'), '股票代码本身应当带上');
});

test('打开分享链接不许抹掉本地已录的持仓', () => {
  // 甲把自选股分享出来（不含持仓）
  const a = setup([['sh600795', 5, 0.25], ['sz000933', 10, 0.3]]);
  const url = a.buildShareUrl();

  // 乙本地存着自己的持仓，然后打开了这个链接
  const b = loadApp(undefined, { hash: url.slice(url.indexOf('#')) });
  b.__env.localStorage.setItem(b.APP.storeKey, JSON.stringify({
    watchlist: [
      { code: 'sh600795', zh: '国电电力', en: 'GD', dps: 0.25, shares: 10000, cost: 4 },
      { code: 'sh601318', zh: '中国平安', en: 'PA', dps: 2.7, shares: 500, cost: 45 },
    ],
  }));
  b.restore();

  const kept = b.State.watchlist.find((s) => s.code === 'sh600795');
  assert.equal(kept.shares, 10000, '同一只票的持仓必须保留——抹掉是永久性的');
  assert.equal(kept.cost, 4);

  const fromLink = b.State.watchlist.find((s) => s.code === 'sz000933');
  assert.equal(fromLink.shares ?? null, null, '链接里新增的票本来就没有持仓');
  assert.deepEqual(plain(b.State.watchlist.map((s) => s.code)), ['sh600795', 'sz000933'],
    '股票池本身以分享链接为准');

  // 平安不在链接里，整只被移出股票池，持仓也就没了——这个必须报出来。
  // 存的是原始条目（展示层再决定用哪种语言的名字），不是拼好的字符串。
  assert.deepEqual(plain(b.State.droppedPositions.map((s) => s.code)), ['sh601318']);
  assert.equal(b.State.droppedPositions[0].zh, '中国平安');
});

test('分享链接移除的标的没有持仓时不误报', () => {
  const a = setup([['sh600795', 5, 0.25]]);
  const url = a.buildShareUrl();

  const b = loadApp(undefined, { hash: url.slice(url.indexOf('#')) });
  b.__env.localStorage.setItem(b.APP.storeKey, JSON.stringify({
    watchlist: [
      { code: 'sh600795', zh: '国电电力', en: 'GD', dps: 0.25 },
      { code: 'sh601318', zh: '中国平安', en: 'PA', dps: 2.7 },  // 只观察，没持仓
    ],
  }));
  b.restore();
  assert.deepEqual(plain(b.State.droppedPositions), [], '没持仓的标的被移出不值得打扰用户');
});

test('没有分享链接时不产生丢失提示', () => {
  const app = load();
  app.__env.localStorage.setItem(app.APP.storeKey, JSON.stringify({
    watchlist: [{ code: 'sh600795', zh: '国电电力', en: 'GD', dps: 0.25, shares: 100, cost: 4 }],
  }));
  app.restore();
  assert.deepEqual(plain(app.State.droppedPositions), []);
});

test('persist → restore：股数与成本一起存下来', () => {
  const app = setup([['sh600795', 5, 0.25, 10000, 4.125]]);
  app.persist();

  const fresh = load();
  fresh.__env.localStorage.setItem(fresh.APP.storeKey, app.__env.localStorage.getItem(app.APP.storeKey));
  fresh.restore();

  const s = fresh.State.watchlist[0];
  assert.equal(s.shares, 10000);
  assert.equal(s.cost, 4.125);
});

/* ============================================================
   金额格式化
   ============================================================ */

test('fmtMoney：中文按万/亿分级，英文按 K/M/B', () => {
  const app = load();
  app.State.lang = 'zh';
  assert.equal(app.fmtMoney(8600), '8600');
  assert.equal(app.fmtMoney(58600), '5.86万');
  assert.equal(app.fmtMoney(123456789), '1.23亿');

  app.State.lang = 'en';
  assert.equal(app.fmtMoney(860), '860');
  assert.equal(app.fmtMoney(58600), '58.6K');
  assert.equal(app.fmtMoney(5860000), '5.86M');
  assert.equal(app.fmtMoney(5860000000), '5.86B');
});

test('fmtMoney：负号独立于 signed 生效——不带正号不等于不带负号', () => {
  const app = load();
  app.State.lang = 'zh';
  assert.equal(app.fmtMoney(-58600), '-5.86万');
  assert.equal(app.fmtMoney(-58600, { signed: true }), '-5.86万');
  assert.equal(app.fmtMoney(58600, { signed: true }), '+5.86万');
  assert.equal(app.fmtMoney(0, { signed: true }), '0', '0 不带符号');
});

test('fmtMoney：无效值给破折号，不给 NaN', () => {
  const app = load();
  for (const bad of [null, undefined, NaN, Infinity]) {
    assert.equal(app.fmtMoney(bad), app.dash);
  }
});
