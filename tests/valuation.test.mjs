/**
 * 估值分位回归测试（52-valuation.js）。
 * 核心设计约束——用「公告日」而不是「报告期」做时点对齐，否则会把
 * 尚未披露的财报用在更早的股价上（前视偏差）——目前只有代码注释里
 * 写着，没有可重跑的用例，这里补上。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

test('fundamentalTimeline：最新一期是年报时，EPS TTM 直接取用', () => {
  const { State, fundamentalTimeline } = loadApp();
  State.data.financials['x'] = [{ date: '2024-12-31', eps: 4.0, bps: 10, noticeDate: '2025-03-20' }];
  const tl = fundamentalTimeline('x');
  assert.equal(tl.length, 1);
  assert.equal(tl[0].epsTtm, 4.0);
  assert.equal(tl[0].bps, 10);
});

test('fundamentalTimeline：季报能拼出同期数据时，EPS TTM = 上年年报 + 本期 − 去年同期', () => {
  const { State, fundamentalTimeline } = loadApp();
  State.data.financials['x'] = [
    { date: '2024-12-31', eps: 4.00 },
    { date: '2024-03-31', eps: 1.00 },
    { date: '2025-03-31', eps: 1.20, noticeDate: '2025-04-25' },
  ];
  const tl = fundamentalTimeline('x');
  const q1 = tl.find((f) => f.date === '2025-03-31');
  assert.ok(Math.abs(q1.epsTtm - 4.20) < 1e-9);
});

test('fundamentalTimeline：拼不出同期数据时 epsTtm 为 null——不像 epsTTM() 那样退回年报冒充全年', () => {
  // 这是和 50-dividend.js 的 epsTTM() 故意不同的地方：那边为了「页面总要有个数」会退回上年年报，
  // 但历史分位序列每一个点都要求是「当时能算出的真实 TTM」，宁可这一点没有 PE，也不能用近似值画进图里。
  const { State, fundamentalTimeline } = loadApp();
  State.data.financials['x'] = [
    { date: '2024-12-31', eps: 4.00 },
    { date: '2025-06-30', eps: 2.10 },
  ];
  const tl = fundamentalTimeline('x');
  const mid = tl.find((f) => f.date === '2025-06-30');
  assert.equal(mid.epsTtm, null);
});

test('fundamentalTimeline：没有公告日时，退化为「报告期 + 60 天」的保守估计', () => {
  const { State, fundamentalTimeline, DAY } = loadApp();
  State.data.financials['x'] = [{ date: '2024-12-31', eps: 4.0 }];
  const tl = fundamentalTimeline('x');
  assert.equal(tl[0].knownMs, Date.parse('2024-12-31T00:00:00Z') + 60 * DAY);
});

test('fundamentalTimeline：按「可知时点」排序，不是按报告期排序——报告期早的可能公告得晚', () => {
  const { State, fundamentalTimeline } = loadApp();
  State.data.financials['x'] = [
    { date: '2025-06-30', eps: 1, noticeDate: '2025-07-01' },  // 报告期晚，但公告早
    { date: '2025-03-31', eps: 0.5, noticeDate: '2025-08-01' }, // 报告期早，但公告晚
  ];
  const tl = fundamentalTimeline('x');
  assert.deepEqual(Array.from(tl, (f) => f.date), ['2025-06-30', '2025-03-31']);
});

function weekBars(n, { startDate = '2024-01-05', close = () => 10 } = {}) {
  const bars = [];
  const start = Date.parse(startDate + 'T00:00:00Z');
  for (let i = 0; i < n; i++) {
    bars.push({ date: new Date(start + i * 7 * 86400000).toISOString().slice(0, 10), close: close(i) });
  }
  return bars;
}

test('valuationSeries：没有已公告的基本面数据时，早期 K 线直接跳过——不能用未来的 EPS 套过去的股价', () => {
  const { State, valuationSeries } = loadApp();
  // 100 根周K，基本面公告日精确取在第 20 根那天：前 20 根应该被跳过，剩 80 根（仍 ≥60）参与
  const bars = weekBars(100, { close: () => 20 });
  const noticeDate = bars[20].date;
  State.data.klines['x'] = { week: bars };
  // 用年报（12-31）而不是季报，避免 epsTtm 因为拼不出同期数据而变成 null——
  // 那是另一条用例要测的事，这里只想孤立验证「公告日之前的K线被跳过」这一件事
  State.data.financials['x'] = [{ date: '2023-12-31', eps: 2, bps: 10, noticeDate }];
  const s = valuationSeries('x');
  assert.equal(s.pe.length, 80, '公告日之前的 20 根周K不应计入');
  assert.ok(s.pe.every((p) => Date.parse(p.date + 'T00:00:00Z') >= Date.parse(noticeDate + 'T00:00:00Z')));
});

test('valuationSeries：样本不足 60 个点时返回 null，不是拿一小段数据硬画分位带', () => {
  const { State, valuationSeries } = loadApp();
  // 90 根周K，但公告日排在很后面，导致可用点数 < 60
  State.data.klines['x'] = { week: weekBars(90, { close: () => 20 }) };
  State.data.financials['x'] = [{ date: '2024-01-01', eps: 2, bps: 10, noticeDate: '2025-06-01' }];
  const s = valuationSeries('x');
  assert.equal(s.pe, null);
  assert.equal(s.pb, null);
});

test('valuationSeries：亏损期（EPS ≤ 0）直接跳过，不画成负数 PE', () => {
  const { State, valuationSeries } = loadApp();
  State.data.klines['x'] = { week: weekBars(65, { close: () => 20 }) };
  State.data.financials['x'] = [
    { date: '2024-01-01', eps: -1, bps: 10, noticeDate: '2024-01-01' }, // 亏损：不该有 PE，但 PB 正常
  ];
  const s = valuationSeries('x');
  assert.equal(s.pe, null, '全程亏损应该一个 PE 点都没有');
  assert.equal(s.pb.length, 65, 'PB 不受 EPS 亏损影响');
});

test('valuationSnapshot：手工改价后，行情给的 PE/PB 按价格比例同步缩放', () => {
  const { State, valuationSnapshot } = loadApp();
  State.data.quotes['x'] = { price: 10, pe: 20, pb: 3 };
  State.overrides['x'] = { price: 12 }; // 手工价比行情价高 20%
  const snap = valuationSnapshot('x');
  assert.ok(Math.abs(snap.pe - 24) < 1e-9);
  assert.ok(Math.abs(snap.pb - 3.6) < 1e-9);
});

test('valuationSnapshot：没有手工改价时，行情 PE/PB 原样透传（scale=1）', () => {
  const { State, valuationSnapshot } = loadApp();
  State.data.quotes['x'] = { price: 10, pe: 20, pb: 3 };
  const snap = valuationSnapshot('x');
  assert.equal(snap.pe, 20);
  assert.equal(snap.pb, 3);
});

test('valuationSnapshot：行情 PE ≤ 0（亏损股）时应为 null，而不是负数', () => {
  const { State, valuationSnapshot } = loadApp();
  State.data.quotes['x'] = { price: 10, pe: -5, pb: 3 };
  const snap = valuationSnapshot('x');
  assert.equal(snap.pe, null);
});
