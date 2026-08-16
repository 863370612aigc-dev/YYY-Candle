/**
 * 状态持久化、分享链接、手工覆盖、代码规范化。
 *
 * 这一层出问题的代价是「用户的数据没了」——自选股、手工派息、自定义档位
 * 全在这里进出。所以往返（persist→restore、build→read）都要闭环断言，
 * 而不是只测单向。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, plain } from './harness.mjs';

/* normalizeCode 住在数据层（30-api.js）：搜索、即时测算、导入 JSON 共用它 */
const FILES = ['00-config.js', '20-store.js', '30-api.js', '76-view-manage.js'];
const load = (env) => loadApp(FILES, env);

/* ============================================================
   持久化往返
   ============================================================ */

test('persist → restore：所有用户设置原样回来，一项不漏', () => {
  const app = load();
  app.restore();

  Object.assign(app.State, {
    lang: 'en',
    theme: 'light',
    view: 'scorecard',
    basis: 'ttm',
    bondYield: 2.35,
    taxTier: 'under1m',
    watchlist: [{ code: 'sh600795', zh: '国电电力', en: 'GD Power', dps: 0.241 }],
    overrides: { sh600795: { price: 4.5, dps: 0.3 } },
    tiers: { sh600795: [7, 6, 5] },
    ladder: [{ tier: 6, weight: 60 }, { tier: 5, weight: 40 }],
  });
  app.persist();

  // 换一份全新沙箱，只把存档搬过去——模拟真正的「关掉页面再打开」
  const fresh = load();
  fresh.__env.localStorage.setItem(app.APP.storeKey, app.__env.localStorage.getItem(app.APP.storeKey));
  fresh.restore();

  assert.equal(fresh.State.lang, 'en');
  assert.equal(fresh.State.theme, 'light');
  assert.equal(fresh.State.view, 'scorecard');
  assert.equal(fresh.State.basis, 'ttm');
  assert.equal(fresh.State.bondYield, 2.35);
  assert.equal(fresh.State.taxTier, 'under1m');
  assert.deepEqual(plain(fresh.State.watchlist), [{ code: 'sh600795', zh: '国电电力', en: 'GD Power', dps: 0.241 }]);
  assert.deepEqual(plain(fresh.State.overrides), { sh600795: { price: 4.5, dps: 0.3 } });
  assert.deepEqual(plain(fresh.State.tiers), { sh600795: [7, 6, 5] });
  assert.deepEqual(plain(fresh.State.ladder), [{ tier: 6, weight: 60 }, { tier: 5, weight: 40 }]);
});

test('restore：存档里 lang 是 en 时就得还原成 en', () => {
  // 这行历史上写成 `saved?.lang ?? cond ? 'zh' : 'en'`，?? 比 ?: 结合得紧，
  // 于是 saved.lang='en' 会先被求值成真值再落进 'zh' 分支。
  const app = load({ lang: 'zh-CN' });
  app.__env.localStorage.setItem(app.APP.storeKey, JSON.stringify({ lang: 'en' }));
  app.restore();
  assert.equal(app.State.lang, 'en');
});

test('restore：存档优先于浏览器偏好——用户手动选过就不许再被系统覆盖', () => {
  const app = load({ lang: 'en-US', prefersLight: true });
  app.__env.localStorage.setItem(app.APP.storeKey, JSON.stringify({ lang: 'zh', theme: 'dark' }));
  app.restore();
  assert.equal(app.State.lang, 'zh');
  assert.equal(app.State.theme, 'dark');
});

test('restore：没有存档时语言跟浏览器，但主题一律深色、不跟系统', () => {
  const zh = load({ lang: 'zh-CN', prefersLight: false });
  zh.restore();
  assert.equal(zh.State.lang, 'zh');
  assert.equal(zh.State.theme, 'dark');

  // 系统是浅色也照样给深色。黑绿是这个工作台的招牌面孔，跟随系统等于
  // 让多数人第一眼看到的是备选皮肤 —— 那套配色是为「能用」调的，
  // 不是为「好看」调的。语言仍然跟浏览器，那条没变。
  const en = load({ lang: 'en-US', prefersLight: true });
  en.restore();
  assert.equal(en.State.lang, 'en');
  assert.equal(en.State.theme, 'dark', '系统浅色时也必须给深色——这是产品决定');
});

test('restore：手动切过主题后，存档永远优先于默认', () => {
  // 上一条把默认钉死成深色，这条守住「用户的选择不会被那个默认吃掉」
  const app = load({ prefersLight: false });
  app.State.theme = 'light';
  app.persist();
  app.restore();
  assert.equal(app.State.theme, 'light');
});

test('restore：没有存档时装上默认自选股，且是副本——改它不许污染常量', () => {
  const app = load();
  app.restore();

  assert.equal(app.State.watchlist.length, app.DEFAULT_WATCHLIST.length);
  app.State.watchlist[0].dps = 99;
  assert.notEqual(app.DEFAULT_WATCHLIST[0].dps, 99, 'DEFAULT_WATCHLIST 被就地改掉了');

  // ladder 同理
  const app2 = load();
  app2.restore();
  app2.State.ladder[0].weight = 99;
  assert.notEqual(app2.DEFAULT_LADDER[0].weight, 99, 'DEFAULT_LADDER 被就地改掉了');
});

test('restore：存档损坏时退回默认，不把整个应用带崩', () => {
  const app = load();
  app.__env.localStorage.setItem(app.APP.storeKey, '{"watchlist": 这不是 JSON');
  assert.doesNotThrow(() => app.restore());
  assert.equal(app.State.watchlist.length, app.DEFAULT_WATCHLIST.length);
});

test('restore：存档里自选股是空数组时退回默认，不留一个空工作台', () => {
  const app = load();
  app.__env.localStorage.setItem(app.APP.storeKey, JSON.stringify({ watchlist: [], ladder: [] }));
  app.restore();
  assert.equal(app.State.watchlist.length, app.DEFAULT_WATCHLIST.length);
  assert.equal(app.State.ladder.length, app.DEFAULT_LADDER.length);
});

test('persist：localStorage 写不进去（隐私模式/配额满）时静默降级，不抛错', () => {
  const app = load();
  app.restore();
  app.__env.localStorage.failWrites = true;
  assert.doesNotThrow(() => app.persist());
});

/* ============================================================
   分享链接
   ============================================================ */

test('buildShareUrl → readShareHash：自选股、覆盖值、档位闭环往返', () => {
  const app = load();
  app.State.watchlist = [
    { code: 'sh600795', zh: '国电电力', en: 'GD Power', dps: 0.241 },
    { code: 'sz000933', zh: '神火股份', en: 'Shenhuo', dps: 1.4 },
  ];
  app.State.overrides = { sh600795: { price: 4.5 } };
  app.State.tiers = { sz000933: [8, 7, 6] };

  const url = app.buildShareUrl();
  assert.ok(url.startsWith('https://example.test/index.html#s='));

  app.__env.location.hash = url.slice(url.indexOf('#'));
  const back = plain(app.readShareHash());

  assert.deepEqual(back.watchlist, plain(app.State.watchlist));
  assert.deepEqual(back.overrides, { sh600795: { price: 4.5 } });
  assert.deepEqual(back.tiers, { sz000933: [8, 7, 6] });
});

test('分享链接里的中文名不能变成乱码——UTF-8 先编码再 base64', () => {
  const app = load();
  const s = '国电电力·神火股份 A+B/C=D';
  assert.equal(app.b64urlDecode(app.b64urlEncode(s)), s);
});

test('分享链接用的是 base64url：不含 + / =，可以直接塞进 URL 的 hash', () => {
  const app = load();
  const encoded = app.b64urlEncode(JSON.stringify({ w: ['国电电力', '神火股份', '中国移动'] }));
  assert.ok(!/[+/=]/.test(encoded), `编码结果里混进了 URL 不安全字符: ${encoded}`);
  assert.match(encoded, /^[A-Za-z0-9\-_]+$/);
});

test('restore：分享链接里的自选股压过本地存档', () => {
  const app = load();
  app.State.watchlist = [{ code: 'sh601318', zh: '中国平安', en: 'Ping An', dps: 2.7 }];
  app.State.tiers = { sh601318: [9, 8] };
  const url = app.buildShareUrl();

  const target = load({ hash: url.slice(url.indexOf('#')) });
  target.__env.localStorage.setItem(target.APP.storeKey, JSON.stringify({
    watchlist: [{ code: 'sh600036', zh: '招商银行', en: 'CMB', dps: 2.016 }],
  }));
  target.restore();

  assert.deepEqual(plain(target.State.watchlist.map((s) => s.code)), ['sh601318']);
  assert.deepEqual(plain(target.State.tiers), { sh601318: [9, 8] });
});

test('restore：hash 里没有分享数据时，照常读本地存档', () => {
  const app = load({ hash: '#view=dashboard' });
  app.__env.localStorage.setItem(app.APP.storeKey, JSON.stringify({
    watchlist: [{ code: 'sh600036', zh: '招商银行', en: 'CMB', dps: 2.016 }],
  }));
  app.restore();
  assert.deepEqual(plain(app.State.watchlist.map((s) => s.code)), ['sh600036']);
});

test('readShareHash：hash 里夹着别的参数也能取到 s=', () => {
  const app = load();
  const payload = app.b64urlEncode(JSON.stringify({ w: [['sh600795', '国电电力', 'GD Power', 0.241]] }));
  app.__env.location.hash = `#tab=1&s=${payload}`;
  assert.deepEqual(plain(app.readShareHash().watchlist), [
    { code: 'sh600795', zh: '国电电力', en: 'GD Power', dps: 0.241 },
  ]);
});

test('readShareHash：链接被截断或篡改时给 null，不抛错', () => {
  const app = load();
  for (const bad of ['', '#', '#s=', '#s=!!!!', '#s=bm90LWpzb24', '#s=eyJ4IjoxfQ']) {
    app.__env.location.hash = bad;
    assert.doesNotThrow(() => app.readShareHash(), `hash=${bad} 不该抛错`);
    assert.equal(app.readShareHash(), null, `hash=${bad} 应当给 null`);
  }
});

test('restore：分享链接坏掉时退回本地存档，而不是空工作台', () => {
  const app = load({ hash: '#s=!!!broken!!!' });
  app.__env.localStorage.setItem(app.APP.storeKey, JSON.stringify({
    watchlist: [{ code: 'sh600036', zh: '招商银行', en: 'CMB', dps: 2.016 }],
  }));
  app.restore();
  assert.deepEqual(plain(app.State.watchlist.map((s) => s.code)), ['sh600036']);
});

/* ============================================================
   手工覆盖
   ============================================================ */

test('setOverride：写入后 getOverride 能读到，priceOf 优先用手工值', () => {
  const app = load();
  app.State.data.quotes = { sh600795: { price: 4.97 } };
  assert.equal(app.priceOf('sh600795'), 4.97);

  app.setOverride('sh600795', 'price', 4.5);
  assert.equal(app.getOverride('sh600795', 'price'), 4.5);
  assert.equal(app.hasOverride('sh600795', 'price'), true);
  assert.equal(app.priceOf('sh600795'), 4.5, '手工值必须压过行情');
});

test('setOverride：清除最后一个字段后连空壳一起删掉，存档里不留垃圾', () => {
  const app = load();
  app.setOverride('sh600795', 'price', 4.5);
  app.setOverride('sh600795', 'dps', 0.3);
  app.setOverride('sh600795', 'price', null);
  assert.deepEqual(plain(app.State.overrides), { sh600795: { dps: 0.3 } });

  app.setOverride('sh600795', 'dps', null);
  assert.deepEqual(plain(app.State.overrides), {}, '字段清空后整个条目就该消失');
});

test('setOverride：NaN / Infinity / 空值一律当作清除，不写进存档', () => {
  const app = load();
  for (const bad of [NaN, Infinity, -Infinity, null, undefined]) {
    app.setOverride('sh600795', 'price', 4.5);
    app.setOverride('sh600795', 'price', bad);
    assert.equal(app.getOverride('sh600795', 'price'), null, `${bad} 应当清除覆盖值`);
  }
});

test('setOverride：0 是合法的手工值，不能被当成「没填」', () => {
  const app = load();
  app.setOverride('sh600795', 'dps', 0);
  assert.equal(app.getOverride('sh600795', 'dps'), 0);
  assert.equal(app.hasOverride('sh600795', 'dps'), true);
});

test('自动刷新只写 State.data，绝不冲掉手工值', () => {
  const app = load();
  app.setOverride('sh600795', 'price', 4.5);
  // 模拟一轮自动刷新
  app.State.data.quotes.sh600795 = { price: 5.2 };
  assert.equal(app.priceOf('sh600795'), 4.5);
  assert.equal(app.State.data.quotes.sh600795.price, 5.2, '行情本身照常更新');
});

test('tiersOf：没配自定义档位时用默认，配了空数组也退回默认', () => {
  const app = load();
  assert.deepEqual(plain(app.tiersOf('sh600795')), plain(app.DEFAULT_TIERS));

  app.State.tiers.sh600795 = [];
  assert.deepEqual(plain(app.tiersOf('sh600795')), plain(app.DEFAULT_TIERS));

  app.State.tiers.sh600795 = [8, 7];
  assert.deepEqual(plain(app.tiersOf('sh600795')), [8, 7]);
});

test('focusStock：没指定聚焦标的时退到第一只，自选股为空时给 null', () => {
  const app = load();
  app.State.watchlist = [{ code: 'sh600795' }, { code: 'sz000933' }];
  app.State.focus = null;
  assert.equal(app.focusStock().code, 'sh600795');

  app.State.focus = 'sz000933';
  assert.equal(app.focusStock().code, 'sz000933');

  app.State.focus = 'sh999999';  // 已经被删掉的标的
  assert.equal(app.focusStock().code, 'sh600795', '聚焦的标的没了应当退回第一只');

  app.State.watchlist = [];
  assert.equal(app.focusStock(), null);
});

/* ============================================================
   股票代码规范化
   ============================================================ */

test('normalizeCode：按首位数字判交易所——6/9 沪、0/2/3 深、4/8 北', () => {
  const { normalizeCode } = load();
  assert.equal(normalizeCode('600795'), 'sh600795');
  assert.equal(normalizeCode('900901'), 'sh900901', '沪市 B 股');
  assert.equal(normalizeCode('000933'), 'sz000933');
  assert.equal(normalizeCode('200011'), 'sz200011', '深市 B 股');
  assert.equal(normalizeCode('300750'), 'sz300750', '创业板');
  assert.equal(normalizeCode('430047'), 'bj430047', '北交所');
  assert.equal(normalizeCode('831010'), 'bj831010', '北交所');
});

test('normalizeCode：已经带前缀的原样保留，大小写和空格都能吃', () => {
  const { normalizeCode } = load();
  assert.equal(normalizeCode('sh600795'), 'sh600795');
  assert.equal(normalizeCode('SH600795'), 'sh600795');
  assert.equal(normalizeCode('  sz000933  '), 'sz000933');
  assert.equal(normalizeCode('BJ430047'), 'bj430047');
  assert.equal(normalizeCode('6 0 0 7 9 5'), 'sh600795', '粘贴时夹带的空格要能容忍');
});

test('normalizeCode：认不出来的一律给 null，绝不猜', () => {
  const { normalizeCode } = load();
  // 注意 '12345' 不在这里：接入港股后 3~5 位数字一律当港股代码（见 hk.test.mjs）。
  // 这条边界是有意让出去的 —— 港股 5 位、A 股 6 位，位数本身就是市场标识。
  for (const bad of ['', '  ', null, undefined, '12', '1234567', 'AAPL', 'sh12345', 'us600795', '600795.SH', '100000']) {
    assert.equal(normalizeCode(bad), null, `${JSON.stringify(bad)} 应当给 null`);
  }
});

/* ============================================================
   最近查过的标的
   ------------------------------------------------------------
   即时测算是「问完就走」的动作，标的不会进自选股。所以这份记录是
   用户回看上一只票的唯一入口，必须跟着存档走。
   ============================================================ */

test('recent：跟着存档往返，形状不对的条目在 restore 时被剔掉', () => {
  const app = load();
  app.restore();
  app.State.recent = [{ code: 'sh600519', name: '贵州茅台' }, { code: 'sz000651', name: '格力电器' }];
  app.persist();

  const b = load();
  b.__env.localStorage.setItem(b.APP.storeKey, app.__env.localStorage.getItem(app.APP.storeKey));
  b.restore();
  assert.deepEqual(plain(b.State.recent), [
    { code: 'sh600519', name: '贵州茅台' },
    { code: 'sz000651', name: '格力电器' },
  ]);

  // 手改过的存档：缺 code 的条目直接丢，缺 name 的用代码兜底
  const c = load();
  c.__env.localStorage.setItem(c.APP.storeKey, JSON.stringify({
    recent: [{ name: '没有代码' }, { code: 'sh600036' }, null, 'garbage'],
  }));
  c.restore();
  assert.deepEqual(plain(c.State.recent), [{ code: 'sh600036', name: 'sh600036' }]);
});

test('recent：旧存档没有这个字段时给空数组，不是 undefined', () => {
  const app = load();
  app.__env.localStorage.setItem(app.APP.storeKey, JSON.stringify({ watchlist: [] }));
  app.restore();
  assert.deepEqual(plain(app.State.recent), []);
});

test('recent：restore 时截到上限，手改的存档塞不进一份无限长的历史', () => {
  const app = load();
  const many = Array.from({ length: 50 }, (_, i) => ({ code: 'sh6000' + String(i).padStart(2, '0'), name: 'x' }));
  app.__env.localStorage.setItem(app.APP.storeKey, JSON.stringify({ recent: many }));
  app.restore();
  assert.equal(app.State.recent.length, app.CFG.recentMax);
});

/* ============================================================
   编辑提交的时机
   ------------------------------------------------------------
   界面上所有手工输入框都是「离开时才写入」，不边打字边重算。
   而交易时段每 15 秒的行情刷新会整块重建 #main —— 拆掉一个正在编辑的
   输入框时，浏览器会派发 change 和 focusout，跟用户主动离开长得一模一样。
   实测代价：在「实时价」里打到一半的 45.03（本想输 4.5）被当成提交，
   这只票从此按 45.03 计价。

   事件时序没法在这一层重放（沙箱没有 DOM），这里钉住的是它依赖的另一半：
   写入函数本身必须是幂等的，重复提交同一个值不产生副作用。
   ============================================================ */

test('setOverride：重复写同一个值不产生副作用——提交路径允许被触发多次', () => {
  const app = load();
  app.restore();
  app.setOverride('sh600795', 'price', 4.5);
  const first = JSON.stringify(plain(app.State.overrides));
  app.setOverride('sh600795', 'price', 4.5);
  assert.equal(JSON.stringify(plain(app.State.overrides)), first);
});

test('setOverride：空值/NaN 清掉这一项，清空后连壳都不留', () => {
  const app = load();
  app.restore();
  app.setOverride('sh600795', 'price', 4.5);
  app.setOverride('sh600795', 'dps', 0.3);
  app.setOverride('sh600795', 'price', null);
  assert.deepEqual(plain(app.State.overrides.sh600795), { dps: 0.3 });
  app.setOverride('sh600795', 'dps', NaN);
  assert.equal(app.State.overrides.sh600795, undefined, '最后一项被清掉后不该留一个空对象');
});

test('FOCUS_VIEWS：只有带标的选择器的那几个视图会读 State.focus', () => {
  const app = load();
  // 这个清单决定了「在别处点标的名要不要跳页」。漏掉一个的后果是
  // 用户点了一下什么也没发生 —— 实测踩过：日历里点标的名，focus 改了，
  // 页面纹丝不动，因为日历根本不看这个字段。
  assert.deepEqual(plain(app.FOCUS_VIEWS), ['valuation', 'technical', 'quality', 'scorecard']);
  for (const v of ['dashboard', 'dividend', 'calendar', 'brief', 'manage']) {
    assert.ok(!app.FOCUS_VIEWS.includes(v), `${v} 不读 focus，从它点标的名必须跳走`);
  }
});
