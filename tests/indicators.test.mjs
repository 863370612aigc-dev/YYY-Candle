/**
 * 技术指标回归测试。commit 7d6c2d4 提到这些指标已经和独立重算「对拍」过
 * （MA/RSI 差值为 0，MACD 自洽），但那是手工核对、没有留下能重跑的用例。
 * 这里把同样的不变量写成断言。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

test('sma：窗口不足处为 null，其余等于窗口内算术平均', () => {
  const { sma } = loadApp();
  // sma() 在 vm 沙箱里跑，返回的数组用的是沙箱那份 Array 原型；
  // Array.from 在宿主侧调用，产出宿主 Array，deepEqual 才不会被跨 realm 的原型链绊倒
  assert.deepEqual(Array.from(sma([1, 2, 3, 4, 5], 3)), [null, null, 2, 3, 4]);
});

test('ema：首值以第一个数据点起步，逐步按 k=2/(period+1) 递推', () => {
  const { ema } = loadApp();
  const out = ema([1, 2, 3], 2);
  const k = 2 / 3;
  assert.equal(out[0], 1);
  assert.ok(Math.abs(out[1] - (2 * k + 1 * (1 - k))) < 1e-9);
  assert.ok(Math.abs(out[2] - (3 * k + out[1] * (1 - k))) < 1e-9);
});

test('rsi：连续上涨（无下跌）应为 100，连续下跌（无上涨）应为 0', () => {
  const { rsi } = loadApp();
  const up = Array.from({ length: 15 }, (_, i) => i + 1);      // 1..15，单调递增
  const down = Array.from({ length: 15 }, (_, i) => 15 - i);   // 15..1，单调递减
  assert.equal(rsi(up, 14)[14], 100);
  assert.equal(rsi(down, 14)[14], 0);
});

test('macd：hist 自洽恒等于 2×(dif−dea)（国内软件口径）', () => {
  const { macd } = loadApp();
  // 用一段有涨有跌、非线性的序列，避免退化成常数掩盖公式错误
  const closes = [];
  let v = 10;
  for (let i = 0; i < 60; i++) { v += Math.sin(i / 3) * 0.7 + 0.05; closes.push(Number(v.toFixed(4))); }
  const { dif, dea, hist } = macd(closes);
  let checked = 0;
  for (let i = 0; i < closes.length; i++) {
    if (dif[i] == null || dea[i] == null || hist[i] == null) continue;
    assert.ok(Math.abs(hist[i] - 2 * (dif[i] - dea[i])) < 1e-9, `i=${i}`);
    checked++;
  }
  assert.ok(checked > 30, '应有足够多的点参与校验，避免测试因数据太短而空转');
});

test('percentileOf：当前值在样本中的百分位，等于样本中比它小的比例', () => {
  const { percentileOf } = loadApp();
  assert.equal(percentileOf([1, 2, 3, 4, 5], 3), 40); // 1,2 两个 < 3 → 2/5=40%
  assert.equal(percentileOf([1, 2, 3, 4, 5], 0), 0);
  assert.equal(percentileOf([1, 2, 3, 4, 5], 10), 100);
});

test('maxDrawdown：先创新高后回撤，应算出峰值到最低点的跌幅', () => {
  const { maxDrawdown } = loadApp();
  // 10 → 20（新峰）→ 15 → 12（谷底，相对 20 回撤 40%）→ 18
  assert.ok(Math.abs(maxDrawdown([10, 20, 15, 12, 18]) - -40) < 1e-9);
});
