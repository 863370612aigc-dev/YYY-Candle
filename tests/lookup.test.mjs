/**
 * 即时测算卡的「股息率为什么是空的」四态（71-view-dividend.js / renderLookup）。
 *
 * 客户点名的头号功能就是「输代码即算股息率」，这张卡是它的落点。卡上那句
 * 解释性文案说错了，比慢几秒严重得多 —— 它不是提示，是结论。
 *
 * 曾经踩过：查贵州茅台，头几秒界面说「查不到任何分红记录…不分红的票不适合
 * 用本工具评估」，六秒后才换成真实的 3.87%、连续分红 25 年。原因是「还没取到」
 * 和「取到了确实没有」共用一个分支，undefined 被当成了「没有」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

const FILES = [
  '00-config.js', '10-i18n.js', '20-store.js', '40-indicators.js', '45-utils.js',
  '50-dividend.js', '52-valuation.js', '55-scoring.js', '56-portfolio.js',
  '60-charts.js', '71-view-dividend.js', '77-search.js',
];

/** 立一张已经拿到行情、但分红状态由用例自己摆布的即时测算卡 */
function withLookup({ phase, error = null, dividends }) {
  const app = loadApp(FILES);
  app.State.lookup = { code: 'sh600519', name: '贵州茅台', phase, error };
  app.State.data.quotes['sh600519'] = { name: '贵州茅台', price: 1341.99, changePct: -0.98 };
  if (dividends !== undefined) app.State.data.dividends['sh600519'] = dividends;
  return { app, html: app.renderLookup() };
}

const NO_DIV = /查不到任何分红记录/;
const LOADING = /正在取分红数据/;
const FAILED = /分红数据没取到/;

test('分红还在路上时，说的是「马上就出」，不是「这票不分红」', () => {
  // 这条就是茅台那个 bug 的回归。phase 还是 dividend，分红字段压根不存在
  const { html } = withLookup({ phase: 'dividend' });
  assert.ok(LOADING.test(html), '该提示正在取分红数据');
  assert.ok(!NO_DIV.test(html),
    '「还没取到」绝不能说成「不分红」—— 结论正好相反，而且这只票可能是茅台');
});

test('取完了、确实一条派息都没有，才下「不分红」的结论', () => {
  const { html } = withLookup({ phase: 'ready', dividends: [] });
  assert.ok(NO_DIV.test(html), '取完且为空时该给出结论');
  assert.ok(!LOADING.test(html), '已经取完了就别再说正在取');
});

test('只有金额为 0 的记录，等同于没有派息', () => {
  // 东财会回一些 dps 为 0 的行（不分配、只送转），它们不算派息
  const { html } = withLookup({ phase: 'ready', dividends: [{ exDate: '2025-06-01', dps: 0 }] });
  assert.ok(NO_DIV.test(html), 'dps 全为 0 时仍应判为不分红');
});

test('取数失败说的是「重试」，跟「不分红」和「加载中」都不是一回事', () => {
  const { html } = withLookup({ phase: 'ready', error: 'sr.divFail' });
  assert.ok(FAILED.test(html), '该给出失败与重试的说法');
  assert.ok(!NO_DIV.test(html), '失败不等于不分红');
  assert.ok(!LOADING.test(html), '失败不等于还在加载');
});

test('真有派息时，四句解释一句都不出现', () => {
  const { html } = withLookup({
    phase: 'ready',
    dividends: [{ exDate: '2026-06-26', dps: 28.02423 }, { exDate: '2025-12-19', dps: 23.957 }],
  });
  for (const re of [NO_DIV, LOADING, FAILED]) {
    assert.ok(!re.test(html), `有派息时不该出现解释性提示：${re}`);
  }
});

test('分红已经缓存过时，不因为阶段没走完就多余地提示加载', () => {
  // 自选股里的票分红早就取好了。这时 phase 仍是 dividend，但没有任何理由提示
  const { html } = withLookup({
    phase: 'dividend',
    dividends: [{ exDate: '2026-06-26', dps: 28.02423 }],
  });
  assert.ok(!LOADING.test(html), '已经有数据了就别提示加载');
  assert.ok(!NO_DIV.test(html), '更不该说不分红');
});
