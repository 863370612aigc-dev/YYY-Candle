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
