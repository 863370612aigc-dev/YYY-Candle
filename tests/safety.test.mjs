/**
 * 分红可持续性体检（55-scoring.js 的 dividendSafety）。
 *
 * 这是解读层：它把一堆数字压成一句结论，所以最容易出的错不是算错，
 * 而是**说得太满**。这里锁的主要是它什么时候必须闭嘴、什么时候不许
 * 被投票平均掉。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './harness.mjs';

/** 造一只票：财报一期 + 分红若干年，各项检查的输入都由参数给定 */
function stock(app, { eps = 10, deductEps = 9, ocfps = 20, profitYoY = 5, dps = 4, years = 6 } = {}) {
  const code = 'sh600000';
  app.State.watchlist = [{ code, zh: '测试', dps }];
  app.State.data.financials[code] = [
    { date: '2025-12-31', q: '2025年报', eps, deductEps, ocfps, profitYoY, bps: 20, roe: 12 },
  ];
  // 连续 years 年、每年都有派息，且不断档
  app.State.data.dividends[code] = Array.from({ length: years }, (_, i) => ({
    reportDate: `${2025 - i}-12-31`, dps, exDate: `${2026 - i}-06-01`, progress: '实施方案',
  }));
  return code;
}

test('五项全过 → 目前站得住', () => {
  const app = loadApp();
  const code = stock(app);
  const s = plain(app.dividendSafety(code));
  assert.equal(s.level, 'solid');
  assert.equal(s.ran, 5);
  assert.equal(s.passed, 5);
});

test('现金覆盖不足时一票否决——不许被另外四项投票盖过去', () => {
  const app = loadApp();
  // 每股派息 4，经营现金流只有 2 → 覆盖 0.5 倍。其余四项刻意全部健康
  const code = stock(app, { ocfps: 2, dps: 4 });
  const s = plain(app.dividendSafety(code));
  assert.equal(s.passed, 4, '前提：其余四项确实都通过了');
  assert.equal(s.level, 'fragile',
    '四项通过也不能救 —— 分红的钱不是本期挣出来的，这条必须一票否决');
});

test('扣非为负时一票否决，同样不参与投票', () => {
  const app = loadApp();
  const code = stock(app, { eps: 10, deductEps: -1 });
  const s = plain(app.dividendSafety(code));
  assert.equal(s.level, 'fragile', '主业在亏、分红全靠非经常性损益');
});

test('只差一项 → 有需要盯的地方，不直接判死', () => {
  const app = loadApp();
  // 派息率 4/10 = 40% 通过；把净利同比打到 -30 让趋势那项不过
  const code = stock(app, { profitYoY: -30 });
  const s = plain(app.dividendSafety(code));
  assert.equal(s.level, 'watch');
  assert.equal(s.passed, 4);
});

test('能跑的检查不到三项时闭嘴，不拿两项硬凑结论', () => {
  const app = loadApp();
  const code = 'sh600000';
  app.State.watchlist = [{ code, zh: '次新股', dps: 1 }];
  // 只有派息率一项能跑：没有现金流、没有扣非、没有同比、没有分红历史
  app.State.data.financials[code] = [{ date: '2025-12-31', q: '2025年报', eps: 5 }];
  app.State.data.dividends[code] = [];
  const s = plain(app.dividendSafety(code));
  assert.equal(s.level, 'unknown');
  assert.ok(s.ran < 3, `实际能跑 ${s.ran} 项`);
});

test('跑不了的检查记成 ok:null，与「跑了但没通过」严格区分', () => {
  const app = loadApp();
  const code = stock(app);
  // 解构默认值对 undefined 生效，传 ocfps: undefined 会被填回默认值，
  // 必须真的把字段删掉才能模拟「旧缓存里没有这一列」
  delete app.State.data.financials[code][0].ocfps;
  const s = plain(app.dividendSafety(code));
  const cash = s.checks.find((c) => c.id === 'cash');
  assert.equal(cash.ok, null, '没有现金流数据时是 null，不是 false');
  // null 不该被算进任何一边
  assert.equal(s.ran, 4);
});

test('五项的 id 与顺序钉死——界面按这个顺序逐条列出，改了要同步改文案', () => {
  const app = loadApp();
  const code = stock(app);
  const s = plain(app.dividendSafety(code));
  assert.deepEqual(s.checks.map((c) => c.id), ['cash', 'payout', 'quality', 'streak', 'trend']);
});

test('断档导致判否时，文案必须说断档，不能配一句「未断档」的肯定句', () => {
  const app = loadApp();
  const code = stock(app, { years: 6 });
  // 挖掉中间一年，制造断档
  app.State.data.dividends[code] = app.State.data.dividends[code].filter((r) => !r.reportDate.startsWith('2022'));
  app.State.data.dividends[code].push({ reportDate: '2019-12-31', dps: 4, exDate: '2020-06-01', progress: '实施方案' });
  const s = plain(app.dividendSafety(code));
  const streak = s.checks.find((c) => c.id === 'streak');
  if (streak.ok === false) {
    assert.equal(streak.key, 'safe.streakGap',
      '判否时必须换成说断档的那条文案——✗ 配一句肯定句是自相矛盾');
  }
});

test('非否决情形下过半即 watch，不轻易说「靠不住」', () => {
  const app = loadApp();
  // 现金/派息率/含金量三项健康，连续性与趋势两项不过 → 3/5
  const code = stock(app, { profitYoY: -30, years: 1 });
  const s = plain(app.dividendSafety(code));
  assert.equal(s.passed, 3);
  assert.equal(s.level, 'watch',
    '硬伤已由一票否决兜住；剩下三项失手说明「要盯」，不等于「发不出来」');
});

test('过半以下才判 fragile', () => {
  const app = loadApp();
  // 派息率 9/10=90% 不过、趋势不过、连续性不过 → 2/5
  const code = stock(app, { dps: 9, eps: 10, ocfps: 30, profitYoY: -40, years: 1 });
  const s = plain(app.dividendSafety(code));
  assert.equal(s.passed, 2);
  assert.equal(s.level, 'fragile');
});
