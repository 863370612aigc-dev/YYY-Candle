/**
 * 股息计算引擎回归测试。
 *
 * fiscalYearDividend / epsTTM 是全站股息率、评分、建仓阶梯的地基——
 * 算错一次就是所有下游数字一起错。这里锁的都是 commit 23165ee/7d6c2d4
 * 里写明、核对过真实数据的具体案例，不是泛泛的“能跑就行”。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

function div(reportDate, dps, { exDate = null, progress = '股东大会决议通过', noticeDate = null } = {}) {
  return { reportDate, dps, exDate, progress, noticeDate };
}

test('海尔智家 FY2025：年报(已过股东大会未除息) + 中期 = 1.1559，与客户名单精确一致', () => {
  const { State, fiscalYearDividend } = loadApp();
  State.data.dividends['sh600690'] = [
    div('2025-12-31', 0.8867, { exDate: null, progress: '股东大会决议通过' }),
    div('2025-06-30', 0.2692, { exDate: '2025-08-15' }),
  ];
  const g = fiscalYearDividend('sh600690');
  assert.equal(g.year, 2025);
  assert.ok(Math.abs(g.sum - 1.1559) < 1e-9);
  assert.equal(g.pendingSum, 0.8867, '年报尚未除息，应计入待实施金额');
});

test('格力电器 FY2025：年报(未除息) + 三季度 = 3.0000', () => {
  const { State, fiscalYearDividend } = loadApp();
  State.data.dividends['sz000651'] = [
    div('2025-12-31', 2.0, { exDate: null, progress: '董事会预案' }),
    div('2025-09-30', 1.0, { exDate: '2025-11-01' }),
  ];
  const g = fiscalYearDividend('sz000651');
  assert.equal(g.sum, 3.0);
});

test('不采用滚动12个月：格力 2024 年报不会和 2025 数据混进同一窗口', () => {
  // commit 里的反例——滚动窗口会把 2024 年报 2.0 + 2025 三季 1.0 + 2025 年报 2.0 = 5.0 算成一年的股息，
  // 股息率因此虚高到 10% 以上。按财年归集必须只取 2025 一整年。
  const { State, fiscalYearDividend } = loadApp();
  State.data.dividends['sz000651'] = [
    div('2024-12-31', 2.0, { exDate: '2025-05-01' }),
    div('2025-12-31', 2.0, { exDate: null }),
    div('2025-09-30', 1.0, { exDate: '2025-11-01' }),
  ];
  const g = fiscalYearDividend('sz000651');
  assert.equal(g.year, 2025);
  assert.equal(g.sum, 3.0, '不应把 2024 年报的 2.0 也累加进来');
});

test('只归集「已经出年报」的最近财年：2026 只有一季报时应回退到 2025', () => {
  const { State, fiscalYearDividend } = loadApp();
  State.data.dividends['sh600795'] = [
    div('2026-03-31', 0.05),                          // 2026 还没出年报
    div('2025-12-31', 0.141, { exDate: '2026-04-01' }),
    div('2025-06-30', 0.10, { exDate: '2025-08-20' }),
  ];
  const g = fiscalYearDividend('sh600795');
  assert.equal(g.year, 2025);
  assert.ok(Math.abs(g.sum - 0.241) < 1e-9);
});

test('无任何派息记录时返回 null，而不是抛异常', () => {
  const { State, fiscalYearDividend } = loadApp();
  State.data.dividends['sh999999'] = [];
  assert.equal(fiscalYearDividend('sh999999'), null);
});

test('epsTTM：最新一期本身就是年报，直接取用', () => {
  const { State, epsTTM } = loadApp();
  State.data.financials['x'] = [{ date: '2025-12-31', eps: 4.5 }];
  assert.equal(epsTTM('x'), 4.5);
});

test('epsTTM：季报要拼接——上年年报 + 本期累计 − 去年同期累计', () => {
  const { State, epsTTM } = loadApp();
  State.data.financials['x'] = [
    { date: '2025-03-31', eps: 1.20 },   // 最新一期（fin[0]）
    { date: '2024-12-31', eps: 4.00 },   // 上年年报
    { date: '2024-03-31', eps: 1.00 },   // 去年同期累计
  ];
  // 4.00 + 1.20 − 1.00 = 4.20，不是拿 1.20 直接 ×4 那种会高估季节性生意的算法
  assert.ok(Math.abs(epsTTM('x') - 4.20) < 1e-9);
});

test('epsTTM：拼不出同期数据时退回上年年报，而不是当期累计直接冒充全年', () => {
  const { State, epsTTM } = loadApp();
  State.data.financials['x'] = [
    { date: '2025-06-30', eps: 2.10 },
    { date: '2024-12-31', eps: 4.00 },
    // 没有 2024-06-30 这条同期记录
  ];
  assert.equal(epsTTM('x'), 4.00);
});

test('epsTTM：既没有上年年报也没有同期数据时，只能退回当期累计值', () => {
  const { State, epsTTM } = loadApp();
  State.data.financials['x'] = [{ date: '2025-06-30', eps: 2.10 }];
  assert.equal(epsTTM('x'), 2.10);
});

test('hasDividendGap：近 5 个完整财年有断档时返回 true', () => {
  const { State, hasDividendGap } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  State.data.dividends['x'] = [
    div(`${thisYear - 1}-12-31`, 1),
    // 缺 thisYear-2 这一年
    div(`${thisYear - 3}-12-31`, 1),
    div(`${thisYear - 4}-12-31`, 1),
    div(`${thisYear - 5}-12-31`, 1),
  ];
  assert.equal(hasDividendGap('x'), true);
});

test('consecutiveDividendYears：从最近一年往前数连续有分红的年数', () => {
  const { State, consecutiveDividendYears } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  State.data.dividends['x'] = [
    div(`${thisYear}-12-31`, 1),
    div(`${thisYear - 1}-12-31`, 1),
    div(`${thisYear - 2}-12-31`, 1),
    div(`${thisYear - 4}-12-31`, 1), // 断档前，不计入连续数
  ];
  assert.equal(consecutiveDividendYears('x'), 3);
});

/* ============================================================
   手输覆盖值与口径的优先级
   ------------------------------------------------------------
   卡片上「每股派息」和「实时价」是并排的两个输入框，写法一模一样。
   实时价手输即生效（priceOf 无条件优先），派息却曾经要另外把口径切成
   「手工」才算数 —— 用户看到的是：输了个数，框自己跳回原值，股息率不动，
   却又冒出「M」标说手工值已生效。两个框行为必须一致。
   ============================================================ */

test('dividendBases：卡片上手输的派息压过口径选择，跟旁边的手工价一个规矩', () => {
  const app = loadApp();
  app.State.watchlist = [{ code: 'sh600795', zh: '国电电力', en: 'GD', dps: 0.241 }];
  app.State.data.dividends.sh600795 = [
    { dps: 0.1410, exDate: '2026-06-10', reportDate: '2025-12-31', noticeDate: '2026-04-01', progress: '实施方案' },
    { dps: 0.1000, exDate: '2025-09-10', reportDate: '2025-06-30', noticeDate: '2025-08-01', progress: '实施方案' },
  ];

  app.State.basis = 'fy';
  assert.equal(app.dividendBases('sh600795').active.toFixed(4), '0.2410', '没手输时照常用财年口径');

  app.setOverride('sh600795', 'dps', 0.5);
  const b = app.dividendBases('sh600795');
  assert.equal(b.active, 0.5, '手输值必须立刻生效，不必先去切口径');
  assert.equal(b.activeBasis, 'manual', '生效口径要如实报手工，否则卡片会拿财年构成去解释一个手工数');
  assert.equal(b.fy.toFixed(4), '0.2410', '财年口径本身不受影响，偏差告警还要用它');
});

test('dividendBases：管理页填的基准值不算「手输」，只在选中手工口径时生效', () => {
  const app = loadApp();
  // stock.dps 是管理页/默认名单里的基准值（客户朋友给的原始数字，含人为预估），
  // 它不该压过接口实算——那正是股息陷阱的入口
  app.State.watchlist = [{ code: 'sz000933', zh: '神火股份', en: 'Shenhuo', dps: 1.4 }];
  app.State.data.dividends.sz000933 = [
    { dps: 0.80, exDate: '2026-06-10', reportDate: '2025-12-31', noticeDate: '2026-04-01', progress: '实施方案' },
  ];

  app.State.basis = 'fy';
  assert.equal(app.dividendBases('sz000933').active, 0.8, '财年口径下用实算值，不是 1.4');
  app.State.basis = 'manual';
  assert.equal(app.dividendBases('sz000933').active, 1.4, '选中手工口径才用基准值');
});

test('dividendBases：手输 0 或负数不算数，退回口径值——否则股息率会变成 0 或负', () => {
  const app = loadApp();
  app.State.watchlist = [{ code: 'sh600795', zh: '国电电力', en: 'GD', dps: null }];
  app.State.data.dividends.sh600795 = [
    { dps: 0.241, exDate: '2026-06-10', reportDate: '2025-12-31', noticeDate: '2026-04-01', progress: '实施方案' },
  ];
  app.State.basis = 'fy';
  app.setOverride('sh600795', 'dps', 0);
  assert.equal(app.dividendBases('sh600795').active, 0.241);
});

/* ============================================================
   距下一档 / 是否达标
   ------------------------------------------------------------
   股息页的排序与筛选都建在这两个函数上，它们错了就是「排出来的顺序
   看着像那么回事，其实是错的」——比接口报错难发现得多。
   ============================================================ */

/** 造一只票：给定价格与财年派息，档位用默认的 6/5.5/5/4.5/4 */
function stub(app, code, price, dps) {
  app.State.watchlist.push({ code, zh: code, en: code, dps: null });
  app.State.data.quotes[code] = { code, price };
  app.State.data.dividends[code] = [
    { dps, exDate: '2026-06-10', reportDate: '2025-12-31', noticeDate: '2026-04-01', progress: '实施方案' },
  ];
}

test('gapToNextTier：下一档是「比当前股息率高的那些档里最低的一个」', () => {
  const app = loadApp();
  app.State.watchlist = [];
  app.State.basis = 'fy';
  // 派息 0.5、价格 10 → 股息率 5%。比 5% 高的档位有 5.5 和 6，下一档是 5.5
  stub(app, 'sh600001', 10, 0.5);
  const gap = app.gapToNextTier('sh600001');
  // 5.5% 对应目标价 0.5/0.055 = 9.0909，从 10 跌到它要 -9.09%
  assert.equal(gap.toFixed(2), '9.09');
});

test('gapToNextTier：已经超过最高档给 0，算不出来给 null——两者不能混', () => {
  const app = loadApp();
  app.State.watchlist = [];
  app.State.basis = 'fy';
  stub(app, 'sh600002', 5, 0.5);            // 股息率 10%，高过最高档 6%
  assert.equal(app.gapToNextTier('sh600002'), 0, '0 = 没有更高的档可等了');

  app.State.watchlist.push({ code: 'sh600003', zh: 'x', en: 'x', dps: null });
  assert.equal(app.gapToNextTier('sh600003'), null, 'null = 不知道');
});

test('meetsAnyTier：踩到最低一档就算达标，差一点点不算', () => {
  const app = loadApp();
  app.State.watchlist = [];
  app.State.basis = 'fy';
  stub(app, 'sh600004', 10, 0.4);      // 正好 4.0%，等于最低档
  stub(app, 'sh600005', 10, 0.399);    // 3.99%
  stub(app, 'sh600006', 10, 0.6);      // 6%
  assert.equal(app.meetsAnyTier('sh600004'), true, '等于最低档算达标');
  assert.equal(app.meetsAnyTier('sh600005'), false);
  assert.equal(app.meetsAnyTier('sh600006'), true);
  assert.equal(app.meetsAnyTier('sh999999'), false, '没有数据的不算达标');
});

test('meetsAnyTier：跟着这只票自己的档位走，不是写死的 4%', () => {
  const app = loadApp();
  app.State.watchlist = [];
  app.State.basis = 'fy';
  stub(app, 'sh600007', 10, 0.45);            // 4.5%
  app.State.tiers['sh600007'] = [9, 8, 7];    // 自定义档位，最低 7%
  assert.equal(app.meetsAnyTier('sh600007'), false, '4.5% 够不着自定义的最低档 7%');
});

/* ============================================================
   现金覆盖 / 利润含金量
   ------------------------------------------------------------
   派息率只回答「赚的够不够分」。这两个补上另外两问：
   现金够不够分（分红是拿现金发的），以及赚的是不是真的（一次性收益不复现）。
   两者都吃「年初至今累计」口径，必须走 ttmOf 那套换算 —— 直接拿半年报的
   累计值当全年，覆盖倍数会腰斩，红旗就会误报。
   ============================================================ */

test('ttmOf：季报场景下按「上年年报 + 本期 − 去年同期」折算，任意字段通用', () => {
  const app = loadApp();
  app.State.data.financials.sh600519 = [
    { date: '2026-06-30', q: '2026中报', eps: 20, ocfps: 30 },
    { date: '2025-12-31', q: '2025年报', eps: 60, ocfps: 90 },
    { date: '2025-06-30', q: '2025中报', eps: 18, ocfps: 25 },
  ];
  // 60 + 20 − 18 = 62；现金流同理 90 + 30 − 25 = 95
  assert.equal(app.ttmOf('sh600519', 'eps'), 62);
  assert.equal(app.ttmOf('sh600519', 'ocfps'), 95);
});

test('cashCoverage：覆盖倍数 = 每股经营现金流TTM ÷ 每股派息', () => {
  const app = loadApp();
  app.State.watchlist = [{ code: 'sh600519', zh: '贵州茅台', dps: 20 }];
  app.State.data.financials.sh600519 = [{ date: '2025-12-31', q: '2025年报', eps: 60, ocfps: 50 }];
  // 50 / 20 = 2.5 倍
  assert.equal(app.cashCoverage('sh600519'), 2.5);
});

test('cashCoverage：没有现金流字段时返回 null，不拿 0 冒充', () => {
  const app = loadApp();
  app.State.watchlist = [{ code: 'sh600519', zh: '贵州茅台', dps: 20 }];
  // 旧缓存里的记录就长这样——没有 ocfps。返回 0 会让红旗误报「现金不足」
  app.State.data.financials.sh600519 = [{ date: '2025-12-31', q: '2025年报', eps: 60 }];
  assert.equal(app.cashCoverage('sh600519'), null);
});

test('profitQuality：扣非占比 = 扣非EPS ÷ EPS', () => {
  const app = loadApp();
  app.State.data.financials.sh600519 = [
    { date: '2025-12-31', q: '2025年报', eps: 10, deductEps: 8 },
  ];
  assert.equal(app.profitQuality('sh600519'), 80);
});

test('profitQuality：扣非为负时返回负数，不吞成 null——那种情况最该被看见', () => {
  const app = loadApp();
  app.State.data.financials.sh600519 = [
    { date: '2025-12-31', q: '2025年报', eps: 10, deductEps: -2 },
  ];
  // 主业在亏，账面利润全靠补贴和卖资产撑着
  assert.equal(app.profitQuality('sh600519'), -20);
});

test('profitQuality：EPS ≤ 0 时返回 null——分母无意义，比例算出来是噪音', () => {
  const app = loadApp();
  app.State.data.financials.sh600519 = [
    { date: '2025-12-31', q: '2025年报', eps: -5, deductEps: -8 },
  ];
  assert.equal(app.profitQuality('sh600519'), null);
});
