/**
 * 分红日程推算。
 *
 * 这一层的产物是「预测」，错了不会有任何报错——只会让用户按一个不存在的
 * 现金流去安排钱。所以每条断言都钉在一个具体的现实约束上，夹具用的是
 * 真实的除息节奏（招行年年 7 月、平安中期年年 10 月、格力中期毫无规律）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './harness.mjs';

/** 北京时间某月 15 号中午，转成 Date.now() 该返回的毫秒 */
const at = (y, m) => Date.UTC(y, m - 1, 15, 12) - 8 * 3600000;

/** 造一只票的分红记录：years 里每一年都在 exMonth 月除息 */
function annual(app, code, { years, dps = 1, exMonths, pendingLatest = false }) {
  app.State.watchlist.push({ code, zh: code, en: code, dps: null });
  app.State.data.dividends[code] = years.map((y, i) => ({
    dps,
    reportDate: `${y}-12-31`,
    // 年报的除息发生在次年
    exDate: pendingLatest && i === years.length - 1
      ? null
      : `${y + 1}-${String(exMonths[i]).padStart(2, '0')}-15`,
    noticeDate: `${y + 1}-04-01`,
    progress: '实施方案',
  }));
}

test('按历史节奏推下一次：招行年年 7 月除息，就该排在 7 月', () => {
  const app = loadApp();
  app.State.watchlist = [];
  // 2020~2025 财年，每年次年 7 月除息；最近一期（2025 财年）已在 2026-07 除完
  annual(app, 'sh600036', { years: [2020, 2021, 2022, 2023, 2024, 2025], exMonths: [7, 7, 7, 7, 7, 7], dps: 2 });
  app.setNow(at(2026, 8));

  const s = plain(app.dividendSchedule('sh600036'));
  assert.equal(s.length, 1, '窗口内只该有下一次');
  assert.equal(s[0].month, '2027-07', '2026 财年的年报应当排在 2027 年 7 月');
  assert.equal(s[0].status, 'projected');
  assert.equal(s[0].confidence, 'high', '跨度为 0，属于稳');
  assert.equal(s[0].dps, 2, '金额沿用最近一期');
});

test('已公告待除息的那笔单独标出——钱是确定的，只有日期要推', () => {
  const app = loadApp();
  app.State.watchlist = [];
  // 最近一期（2025 财年）已公告但还没除息，正是格力/海尔那两条的形态
  annual(app, 'sz000651', {
    years: [2021, 2022, 2023, 2024, 2025],
    exMonths: [8, 8, 8, 8, 8], dps: 2, pendingLatest: true,
  });
  app.setNow(at(2026, 6));

  const s = plain(app.dividendSchedule('sz000651'));
  const pending = s.find((e) => e.status === 'pending');
  assert.ok(pending, '待除息那笔必须出现');
  assert.equal(pending.month, '2026-08', '按历史节奏落在 8 月');
  assert.equal(pending.fiscalYear, 2025);
});

test('中期与年报各推各的——两个报告期是两次独立的派息场合', () => {
  const app = loadApp();
  app.State.watchlist = [{ code: 'sh601318', zh: '平安', en: 'PA', dps: null }];
  const recs = [];
  for (const y of [2022, 2023, 2024, 2025]) {
    recs.push({ dps: 1.5, reportDate: `${y}-12-31`, exDate: `${y + 1}-06-15`, noticeDate: `${y + 1}-03-20`, progress: '实施方案' });
    // 中期：当年 10 月除息，不跨年
    recs.push({ dps: 0.9, reportDate: `${y}-06-30`, exDate: `${y}-10-15`, noticeDate: `${y}-08-20`, progress: '实施方案' });
  }
  app.State.data.dividends.sh601318 = recs;
  app.setNow(at(2026, 7));

  const s = plain(app.dividendSchedule('sh601318'));
  const months = s.map((e) => e.month).sort();
  assert.ok(months.includes('2026-10'), '中期该排在当年 10 月（不跨年）');
  assert.ok(months.includes('2027-06'), '年报该排在次年 6 月（跨年）');
  const interim = s.find((e) => e.period === '06-30');
  assert.equal(interim.dps, 0.9, '中期用中期的金额，不能跟年报混');
});

test('除息月份年年乱跳时降级成「仅参考」——不能让用户拿它当准数', () => {
  const app = loadApp();
  app.State.watchlist = [];
  // 格力中期的真实形态：5、2、4、11 月都出现过
  annual(app, 'sz000651', { years: [2021, 2022, 2023, 2024], exMonths: [5, 2, 4, 11], dps: 1 });
  app.setNow(at(2026, 1));

  const s = plain(app.dividendSchedule('sz000651'));
  assert.ok(s.length, '仍然要给出推算');
  assert.equal(s[0].confidence, 'low', '跨度 9 个月，只能标成仅参考');
  assert.ok(s[0].spread >= 4);
});

test('从没除过息的记录推不出节奏，直接不排——不猜', () => {
  const app = loadApp();
  app.State.watchlist = [{ code: 'sh600000', zh: 'x', en: 'x', dps: null }];
  app.State.data.dividends.sh600000 = [
    { dps: 1, reportDate: '2025-12-31', exDate: null, noticeDate: '2026-04-01', progress: '股东大会决议通过' },
  ];
  app.setNow(at(2026, 8));
  assert.deepEqual(plain(app.dividendSchedule('sh600000')), []);
});

test('窗口之外的不排：只问未来 3 个月时，7 个月后那笔不该出现', () => {
  const app = loadApp();
  app.State.watchlist = [];
  annual(app, 'sh600036', { years: [2023, 2024, 2025], exMonths: [7, 7, 7], dps: 2 });
  app.setNow(at(2026, 8));
  assert.equal(plain(app.dividendSchedule('sh600036', { months: 3 })).length, 0);
  assert.equal(plain(app.dividendSchedule('sh600036', { months: 12 })).length, 1);
});

test('scheduleByMonth：按月归集，金额 = 股数 × 每股派息', () => {
  const app = loadApp();
  app.State.watchlist = [];
  annual(app, 'sh600036', { years: [2023, 2024, 2025], exMonths: [7, 7, 7], dps: 2 });
  app.State.watchlist[0].shares = 1000;
  app.setNow(at(2026, 8));

  const buckets = plain(app.scheduleByMonth({ months: 12 }));
  assert.equal(buckets.length, 13, '当月 + 未来 12 个月');
  const july = buckets.find((b) => b.month === '2027-07');
  assert.equal(july.income, 2000);
  assert.equal(app.scheduleIncomeTotal(buckets), 2000);
});

test('scheduleByMonth：港币仓位不并进人民币金额，单独计数', () => {
  const app = loadApp();
  app.State.watchlist = [];
  annual(app, 'sh600036', { years: [2023, 2024, 2025], exMonths: [7, 7, 7], dps: 2 });
  app.State.watchlist[0].shares = 1000;
  annual(app, 'hk00939', { years: [2023, 2024, 2025], exMonths: [7, 7, 7], dps: 0.4 });
  app.State.watchlist[1].shares = 1000;
  app.setNow(at(2026, 8));

  const july = plain(app.scheduleByMonth({ months: 12 })).find((b) => b.month === '2027-07');
  assert.equal(july.income, 2000, '只算 A 股那笔，港币的 400 不能加进来');
  assert.equal(july.foreign, 1, '但要计数，界面上才说得出「少算了一只」');
  assert.equal(july.events.length, 2, '事件本身两笔都要在，除息日历要显示');
});

test('没录股数时只排日程不算钱——观察名单不该凭空长出现金流', () => {
  const app = loadApp();
  app.State.watchlist = [];
  annual(app, 'sh600036', { years: [2023, 2024, 2025], exMonths: [7, 7, 7], dps: 2 });
  app.setNow(at(2026, 8));

  const july = plain(app.scheduleByMonth({ months: 12 })).find((b) => b.month === '2027-07');
  assert.equal(july.income, 0);
  assert.equal(july.events.length, 1);
  assert.equal(july.events[0].money, null, '金额是 null 而不是 0——「没录」不等于「零」');
});

test('月份按北京时间算：月末最后一天的晚上不能整体错一格', () => {
  const app = loadApp();
  app.State.watchlist = [];
  annual(app, 'sh600036', { years: [2023, 2024, 2025], exMonths: [7, 7, 7], dps: 2 });
  // 北京时间 2026-09-01 00:30（UTC 还停在 8 月 31 日 16:30）
  app.setNow(Date.UTC(2026, 7, 31, 16, 30));
  const buckets = plain(app.scheduleByMonth({ months: 1 }));
  assert.equal(buckets[0].month, '2026-09', 'UTC 会给出 2026-08，那样整张日历错一格');
});
