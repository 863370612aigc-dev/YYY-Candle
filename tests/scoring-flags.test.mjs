/**
 * 红旗判定 + annualizedRoe + scoreOf 聚合的回归测试（55-scoring.js）。
 *
 * 红旗是「会让高股息变成亏钱」的具体形态，7 条判定各自独立、互不依赖，
 * 但也正因为独立，最怕的是改一条时手滑影响到另一条，或者两条本该
 * 互斥的（trap / profitDrop）同时冒出来。这里每条各起一个干净的基线
 * 只改一个变量，外加一个「基线本身不该报任何红旗」的用例兜底。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

/** 一份不该触发任何红旗的健康基线：派息率50%、盈利正增长、连续5年分红、ROE 20% */
function healthyFixture(State, code, thisYear) {
  State.data.financials[code] = [
    { date: `${thisYear}-12-31`, eps: 2.0, bps: 10, roe: 20, profitYoY: 10, revYoY: 8, noticeDate: `${thisYear + 1}-03-01` },
  ];
  // hasDividendGap 检查的是 [thisYear-5, thisYear-1] 这五个完整财年，覆盖要精确对上，
  // 差一年基线本身就会先报 gap，把其余判定的用例全部带偏
  State.data.dividends[code] = [1, 2, 3, 4, 5].map((n) => ({
    reportDate: `${thisYear - n}-12-31`, dps: 1, exDate: `${thisYear - n}-12-31`, progress: '已实施',
  }));
  State.overrides[code] = { price: 20 }; // dps(fy)=1, price=20 → 股息率 5%
}

test('基线本身不该触发任何红旗（防止某条判定误伤健康标的）', () => {
  const { State, redFlags } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  // 空数组来自 vm 沙箱（跨 realm），deepEqual 对着宿主字面量 [] 比原型链会误报，直接看长度
  assert.equal(redFlags('x').length, 0);
});

test('派息率超过 100%（分红比赚的还多）→ critical dprOver', () => {
  const { State, redFlags } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  State.data.financials['x'][0].eps = 0.5; // active dps=1, eps=0.5 → 派息率 200%
  State.data.financials['x'][0].bps = 5;   // 保持 roe = 0.5/5*100=10%，不误触 lowRoe
  const flags = redFlags('x');
  assert.equal(flags.length, 1);
  assert.equal(flags[0].level, 'critical');
  assert.equal(flags[0].key, 'flag.dprOver');
});

test('净利大跌且股息率>5%（高股息陷阱）→ critical trap，而不是 warning profitDrop', () => {
  const { State, redFlags } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  State.data.financials['x'][0].profitYoY = -25;
  State.overrides['x'].price = 15; // dps=1/price=15 → 股息率 6.67% > 5%
  const flags = redFlags('x');
  const keys = flags.map((f) => f.key);
  assert.ok(keys.includes('flag.trap'));
  assert.ok(!keys.includes('flag.profitDrop'), 'trap 和 profitDrop 互斥，命中 trap 就不该再报 profitDrop');
});

test('净利大跌但股息率≤5%（不算陷阱，只是业绩差）→ warning profitDrop，而不是 trap', () => {
  const { State, redFlags } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  State.data.financials['x'][0].profitYoY = -25;
  State.overrides['x'].price = 25; // dps=1/price=25 → 股息率 4%，不超过 5%
  const flags = redFlags('x');
  const keys = flags.map((f) => f.key);
  assert.ok(keys.includes('flag.profitDrop'));
  assert.ok(!keys.includes('flag.trap'));
});

test('近5个完整财年分红有断档 → warning gap', () => {
  const { State, redFlags } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  State.data.dividends['x'] = State.data.dividends['x'].filter((r) => !r.reportDate.startsWith(String(thisYear - 2)));
  const flags = redFlags('x');
  assert.ok(flags.some((f) => f.key === 'flag.gap'));
});

test('手工值比财年实算值虚高超过阈值 → warning overEstimate', () => {
  const { State, redFlags } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  State.overrides['x'].dps = 1.10; // fy 实算是 1，手工填 1.10，偏差 10% ≥ CFG.dpsDivergePct(5%)
  const flags = redFlags('x');
  const flag = flags.find((f) => f.key === 'flag.overEstimate');
  assert.ok(flag);
});

test('ROE(TTM) < 5% → serious lowRoe', () => {
  const { State, redFlags } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  State.data.financials['x'][0].bps = 100; // eps=2.0/bps=100 → roe=2%
  const flags = redFlags('x');
  assert.ok(flags.some((f) => f.key === 'flag.lowRoe' && f.level === 'serious'));
});

test('近一年跌幅超过 30%（趋势破坏）→ serious passive', () => {
  const { State, redFlags } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  // pctChange 要求 closes.length > 250 才算 d250；造一段从 100 跌到 60（-40%）的日K
  const bars = [];
  const n = 260;
  for (let i = 0; i < n; i++) {
    const close = 100 - (40 * i) / (n - 1);
    bars.push({ date: `2020-01-01`, close, high: close, low: close, volume: 1000 });
  }
  State.data.klines['x'] = { day: bars };
  const flags = redFlags('x');
  assert.ok(flags.some((f) => f.key === 'flag.passive' && f.level === 'serious'));
});

test('annualizedRoe：有 BPS 时用 EPS(TTM)/BPS，即便存了旧的 roe 字段也不采用', () => {
  // 这是 commit 里提到的伊利修复的核心：不能拿季报累计 ROE 直接当年化用。
  // 这里验证反过来的一半——只要能算出 TTM 口径，就该优先于任何存量 roe 字段。
  const { State, annualizedRoe } = loadApp();
  State.data.financials['x'] = [
    { date: '2025-03-31', eps: 1.2, noticeDate: '2025-04-25' },
    { date: '2024-12-31', eps: 4.0, bps: 20, roe: 999 },
    { date: '2024-03-31', eps: 1.0 },
  ];
  // epsTTM = 4.0 + 1.2 − 1.0 = 4.2；bps 取第一条「有 bps」的记录 = 20；roe = 4.2/20*100 = 21
  assert.ok(Math.abs(annualizedRoe('x') - 21) < 1e-9);
});

test('annualizedRoe：找不到任何 BPS 时，退回年报自带的 roe 字段', () => {
  const { State, annualizedRoe } = loadApp();
  State.data.financials['x'] = [
    { date: '2025-06-30', eps: 1.0 },
    { date: '2024-12-31', eps: 3.5, roe: 18.4 },
  ];
  assert.equal(annualizedRoe('x'), 18.4);
});

test('scoreOf：只有股息面和质量面有数据时，total 只按这两维重新按权重归一', () => {
  const { State, scoreOf, SCORE_WEIGHTS } = loadApp();
  const thisYear = new Date().getUTCFullYear();
  healthyFixture(State, 'x', thisYear);
  // 没有 klines/quotes，估值/技术/动量三维应该拿不到数据
  const sc = scoreOf('x');
  const byId = Object.fromEntries(sc.dims.map((d) => [d.id, d]));
  assert.equal(byId.valuation.score, null);
  assert.equal(byId.technical.score, null);
  assert.equal(byId.momentum.score, null);
  assert.ok(Number.isFinite(byId.dividend.score));
  assert.ok(Number.isFinite(byId.quality.score));
  assert.equal(sc.covered, 2);
  // total 应该等于两个有效维度按各自权重的加权平均，和 blend() 的定义完全一致
  const expected = (byId.dividend.score * SCORE_WEIGHTS.dividend + byId.quality.score * SCORE_WEIGHTS.quality)
    / (SCORE_WEIGHTS.dividend + SCORE_WEIGHTS.quality);
  assert.ok(Math.abs(sc.total - expected) < 1e-9);
});
