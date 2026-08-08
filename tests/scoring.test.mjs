/**
 * 评分/建仓阶梯回归测试。
 * buildLadder 用例直接取自国电电力(sh600795)在真实行情下的实测结果
 * （2026-08-07 快照：dps=0.241、价格 4.98 → 已触发 20%、摊平成本 4.71、
 * 摊平后股息率 5.12%），而不是拍脑袋编的数字——回归的是「和当时页面
 * 上看到的一致」，不是「函数不报错」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

test('scoreLinear：线性映射到 0–100 并在边界截断', () => {
  const { scoreLinear } = loadApp();
  assert.equal(scoreLinear(3, 3, 7), 0);
  assert.equal(scoreLinear(7, 3, 7), 100);
  assert.equal(scoreLinear(5, 3, 7), 50);
  assert.equal(scoreLinear(100, 3, 7), 100, '超出上限应截断到 100，不是外推');
  assert.equal(scoreLinear(null, 3, 7), null);
});

test('blend：按权重加权平均，忽略无效分值并按剩余权重重新归一', () => {
  const { blend } = loadApp();
  assert.equal(blend([[100, 50], [0, 50]]), 50);
  assert.equal(blend([[80, 30], [null, 70]]), 80, '无效分值不应拖累总分，也不应按 0 分计入权重');
  assert.equal(blend([[null, 100]]), null, '全部无效时返回 null 而不是 0');
});

test('buildLadder：档位越高权重越重，且按目标股息率算出对应买入价', () => {
  const { State, buildLadder } = loadApp();
  State.basis = 'manual';
  State.overrides['sh600795'] = { dps: 0.241, price: 4.98 };

  const ladder = buildLadder('sh600795');

  // 三档目标买入价 = dps / 目标股息率，与实测页面（5.5%→4.38，5%→4.82，4.5%→5.36）一致
  const byTier = Object.fromEntries(ladder.steps.map((s) => [s.tier, s]));
  assert.ok(Math.abs(byTier[5.5].price - 4.3818) < 1e-3);
  assert.ok(Math.abs(byTier[5].price - 4.82) < 1e-3);
  assert.ok(Math.abs(byTier[4.5].price - 5.3556) < 1e-3);

  // 价格 4.98 只跌破了 4.5% 档（价 5.36）的门槛，5%/5.5% 档还没到
  assert.equal(byTier[4.5].reached, true);
  assert.equal(byTier[5].reached, false);
  assert.equal(byTier[5.5].reached, false);
  assert.equal(ladder.filledPct, 20);

  assert.ok(Math.abs(ladder.avgCost - 4.71) < 5e-3);
  assert.ok(Math.abs(ladder.avgYield - 5.12) < 5e-2);

  // 展示顺序：从高档位（低价）到低档位（跨 vm realm 的数组，先转成宿主 Array 再比较）
  assert.deepEqual(Array.from(ladder.steps, (s) => s.tier), [5.5, 5, 4.5]);
});

test('buildLadder：拿不到股息或价格时返回 null，而不是算出 NaN', () => {
  const { State, buildLadder } = loadApp();
  State.basis = 'manual';
  State.overrides['sh000000'] = { price: 10 }; // 没有 dps
  assert.equal(buildLadder('sh000000'), null);
});
