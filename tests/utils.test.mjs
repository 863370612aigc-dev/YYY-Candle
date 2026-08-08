/**
 * fmtBig 回归测试（45-utils.js）。
 *
 * 英文分支原来是 v.toFixed(0) + '00M' 硬拼字符串模拟 ×100：
 * 拼接前就先把小数丢了（13.98 亿被舍到 14 再拼成 1400M，真实是 1398M），
 * 量级大的又读不动（888 亿显示成 88800M，不是 88.80B），v<1 的分支
 * （v.toFixed(2)+'00M'）更是直接拼出 "0.0500M" 这种没法看的字符串。
 * 这里既测精度、也测量级分档。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './harness.mjs';

test('fmtBig 英文：万亿量级用 T', () => {
  const { fmtBig } = loadApp();
  assert.equal(fmtBig(12345, 'en'), '1.23T');
});

test('fmtBig 英文：≥10亿（1B）用 B，不再拼成一长串 M', () => {
  const { fmtBig } = loadApp();
  assert.equal(fmtBig(888, 'en'), '88.80B'); // 旧实现会输出 "88800M"
});

test('fmtBig 英文：9.98亿 应精确等于 998M，不能先四舍五入到10再拼00M', () => {
  const { fmtBig } = loadApp();
  // 旧实现：Math.round(9.98)=10 → "10"+"00M"="1000M"，凭空多算出 2M
  assert.equal(fmtBig(9.98, 'en'), '998M');
});

test('fmtBig 英文：<1亿（<100M）的小数值，不能拼出 "0.0500M" 这种字符串', () => {
  const { fmtBig } = loadApp();
  assert.equal(fmtBig(0.05, 'en'), '5M'); // 旧实现是 "0.0500M"
});

test('fmtBig 英文：10亿整好是 B/M 的分界，不多不少', () => {
  const { fmtBig } = loadApp();
  assert.equal(fmtBig(10, 'en'), '1.00B');
  assert.equal(fmtBig(9.99, 'en'), '999M');
});

test('fmtBig 中文分支不受影响', () => {
  const { fmtBig } = loadApp();
  assert.equal(fmtBig(888, 'zh'), '888亿');
  assert.equal(fmtBig(12345, 'zh'), '1.23万亿');
});
