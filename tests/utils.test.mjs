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
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { loadApp } from './harness.mjs';

const JS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../src/js');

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

/**
 * fmtAmount（成交额，输入单位「万元」）踩了和 fmtBig 一样的坑，但更严重：
 * 旧实现英文分支是 (wan/10000).toFixed(2) + '00M'——分母已经除过一次 10000
 * 换算成「亿」，字符串末尾又拼 '00M' 假装再乘 100，单位对不上，量级大的
 * 直接错 100 倍（5 亿成交额被显示成约 5M，真实是 500M）。fmtAmount 不接受
 * lang 参数，要读 State.lang，测试里手动切换。
 */
test('fmtAmount 英文：5亿成交额应为 500M，不是旧实现算出的 5.0000M（错 100 倍）', () => {
  const { State, fmtAmount } = loadApp();
  State.lang = 'en';
  assert.equal(fmtAmount(50000), '500M');
});

test('fmtAmount 英文：1B 是 B/M 的分界', () => {
  const { State, fmtAmount } = loadApp();
  State.lang = 'en';
  assert.equal(fmtAmount(1e5), '1.00B');
});

test('fmtAmount 英文：万亿级成交额用 T', () => {
  const { State, fmtAmount } = loadApp();
  State.lang = 'en';
  assert.equal(fmtAmount(1e8), '1.00T');
});

test('fmtAmount 中文分支不受影响', () => {
  const { State, fmtAmount } = loadApp();
  State.lang = 'zh';
  assert.equal(fmtAmount(888), '888万');
  assert.equal(fmtAmount(50000), '5.00亿');
});

/* ============================================================
   safeUrl —— 外链协议白名单
   ------------------------------------------------------------
   晨报（78-view-brief.js）是全项目唯一一处把外部数据拼进 href 的地方，
   数据来自另一个项目对外部新闻的 AI 摘要。esc() 只转义 & < > " ' 五个字符，
   `javascript:` 里一个都不含，原样穿过去落进 href，点一下就在本页 origin 里
   执行 —— 而这个 origin 的 localStorage 里存着用户的股数与成本价。
   ============================================================ */

test('safeUrl 放行正常的 http/https 外链', () => {
  const { safeUrl } = loadApp();
  assert.equal(safeUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeUrl('http://example.com/b?x=1'), 'http://example.com/b?x=1');
});

test('safeUrl 挡掉 javascript: —— esc() 挡不住的就是这一类', () => {
  const { safeUrl } = loadApp();
  assert.equal(safeUrl('javascript:alert(1)'), null);
  // 前导空白、大小写混写、schema 里内嵌 \t \n 都是绕过正则的老手法，
  // 交给 URL 解析器统一归一化，不自己拼正则
  assert.equal(safeUrl('  JaVaScRiPt:alert(1)'), null);
  assert.equal(safeUrl('java\tscript:alert(1)'), null);
  assert.equal(safeUrl('java\nscript:alert(1)'), null);
});

test('safeUrl 挡掉 data: / vbscript: / file: 这些同样不该出现在新闻链接里的协议', () => {
  const { safeUrl } = loadApp();
  assert.equal(safeUrl('data:text/html,hi'), null);
  assert.equal(safeUrl('vbscript:msgbox'), null);
  assert.equal(safeUrl('file:///etc/passwd'), null);
});

test('safeUrl 对空值与畸形地址返回 null，不抛错', () => {
  const { safeUrl } = loadApp();
  for (const v of [null, undefined, '', '   ', 'not a url', '///', 42, {}]) {
    assert.equal(safeUrl(v), null, `${JSON.stringify(v)} 应被判为不可用`);
  }
});

test('safeUrl 不认相对路径——晨报给的本来就该是绝对外链', () => {
  const { safeUrl } = loadApp();
  // 猜一个 base 去拼，比不认更危险：指错地方却看起来正常
  assert.equal(safeUrl('/news/a'), null);
  assert.equal(safeUrl('./a.html'), null);
});

/**
 * 上面测的是闸门本身，这条测的是「闸门确实装在了管道上」——
 * briefItem 是真正把 url 拼进 href 的那个函数，回归要盯它。
 */
test('briefItem：javascript: 链接降级成纯文本，不产出 href', () => {
  const app = loadApp(['00-config.js', '10-i18n.js', '20-store.js', '45-utils.js', '78-view-brief.js']);
  const html = app.briefItem({ text: '点我看新闻', url: 'javascript:alert(1)' });
  assert.ok(!/href=/.test(html), `不该渲染出 href：${html}`);
  assert.ok(!/javascript:/i.test(html), `javascript: 不该出现在产物里：${html}`);
  // 链接没了，但文案还在——「有什么画什么」，不因为一个坏字段整条不见
  assert.ok(html.includes('点我看新闻'), `正文该原样保留：${html}`);
});

test('briefItem：正常外链照常可点', () => {
  const app = loadApp(['00-config.js', '10-i18n.js', '20-store.js', '45-utils.js', '78-view-brief.js']);
  const html = app.briefItem({ text: '英伟达财报', url: 'https://example.com/nvda' });
  assert.match(html, /href="https:\/\/example\.com\/nvda"/);
  assert.match(html, /rel="noopener noreferrer"/);
});

test('同一事件占一行，两家媒体各有原文链接', () => {
  const app = loadApp(['00-config.js', '10-i18n.js', '20-store.js', '45-utils.js', '78-view-brief.js']);
  const main = 'https://www.ithome.com/1/028/545.htm';
  const other = 'https://news.mydrivers.com/1/1166/1166538.htm';
  const html = app.briefItem({
    text: '英伟达董事会设立国家安全与出口管制监督委员会', source: 'IT之家', url: main,
    related_sources: [{source: '快科技', url: other}, {source: '重复链接', url: main},
                      {source: '无效地址', url: '/relative'}],
  });
  assert.equal((html.match(/<li /g) || []).length, 1);
  assert.equal((html.match(/<a /g) || []).length, 2);
  for (const link of [main, other]) assert.ok(html.includes(link));
  for (const source of ['快科技', 'IT之家']) assert.ok(html.includes(source));
  assert.ok(!html.includes('重复链接') && !html.includes('无效地址'));
});

/**
 * 源码护栏：拼进 href 的地址必须走白名单。
 *
 * 这条是给「下一处」准备的。今天全项目只有晨报一个动态 href，safeUrl 也确实
 * 装在了它上面；危险的是往后有人在别处再拼一个，顺手只写了 esc() ——
 * 那一处不会报错、界面看着也正常，跟修好之前一模一样。
 */
test('动态 href 只允许存在于已上白名单的那一处', () => {
  const files = readdirSync(JS_DIR).filter((f) => f.endsWith('.js'));
  const hits = [];
  for (const f of files) {
    const src = readFileSync(join(JS_DIR, f), 'utf8');
    // 只盯把表达式拼进 href 的写法；写死的 href="#" 之类不算
    for (const m of src.matchAll(/href="\$\{[^}]*\}/g)) {
      hits.push({ file: f, snippet: m[0], guarded: src.includes('safeUrl(') });
    }
  }

  const unguarded = hits.filter((h) => !h.guarded).map((h) => `${h.file}  ${h.snippet}`);
  assert.deepEqual(unguarded, [],
    `以下文件把地址拼进了 href 却没调用 safeUrl()——esc() 挡不住 javascript:：\n${unguarded.join('\n')}`);

  // 数量本身是个绊线：多出一处就得有人当场想清楚它的地址是哪来的、
  // 可不可信、要不要也过白名单，而不是让它悄悄混进来。
  assert.equal(hits.length, 1,
    `动态 href 的数量变了（现在 ${hits.length} 处）。新增的那处地址是哪来的？` +
    `可信吗？确认过就把这个数字改掉：\n${hits.map((h) => `${h.file}  ${h.snippet}`).join('\n')}`);
});

/**
 * 晨报「停在几天前」。
 *
 * 这一页的内容由另一个项目每天推过来，推送断了这边不会报错，只是日期不动。
 * 2026-08-13 到 08-27 就这么停了十四天没人发现 —— 邮件照发、CI 全绿，
 * 只有这一页悄悄停住。所以天数必须算得出来、并且写在界面上。
 */
// 带上 50-dividend.js 不是为了分红逻辑：daysFromToday 用的常量 DAY 定义在那里，
// 浏览器里所有脚本都加载完才会有人调用它，沙箱里得把这条依赖补齐
const BRIEF_JS = ['00-config.js', '10-i18n.js', '20-store.js', '45-utils.js', '50-dividend.js', '78-view-brief.js'];

/** 相对今天偏移 n 天的 `YYYY-MM-DD`，按 UTC 取——与 daysFromToday 同一口径 */
function isoOffsetDays(n) {
  return new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
}

test('briefAgeDays：今天的晨报是 0 天，不是 null', () => {
  const { briefAgeDays } = loadApp(BRIEF_JS);
  assert.equal(briefAgeDays(isoOffsetDays(0)), 0);
});

test('briefAgeDays：停更十四天要算得出十四天', () => {
  const { briefAgeDays } = loadApp(BRIEF_JS);
  assert.equal(briefAgeDays(isoOffsetDays(-14)), 14);
});

test('briefAgeDays：退到 generatedAt 时带着时分秒时区，仍要算出天数而不是 NaN', () => {
  const { briefAgeDays } = loadApp(BRIEF_JS);
  // date 缺失时代码会退用 generatedAt，它长这样：2026-08-13T12:15:01+08:00
  assert.equal(briefAgeDays(`${isoOffsetDays(-3)}T12:15:01+08:00`), 3);
});

test('briefAgeDays：日期落在未来说明上游有问题，返回 null 而不是负数', () => {
  const { briefAgeDays } = loadApp(BRIEF_JS);
  assert.equal(briefAgeDays(isoOffsetDays(5)), null);
});

test('briefAgeDays：认不出来的日期一律 null——宁可不显示，也不显示一个错天数', () => {
  const { briefAgeDays } = loadApp(BRIEF_JS);
  for (const bad of ['', null, undefined, '昨天', '2026/08/13', '20260813']) {
    assert.equal(briefAgeDays(bad), null, `不该认这个：${String(bad)}`);
  }
});
