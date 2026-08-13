/**
 * 词条表与语言切换。
 *
 * 除了查词条表本身的完整性，这里还有一条源码级的护栏：
 * 界面文案一律走 t()，不许在视图里写 `State.lang === 'zh' ? '中文' : 'English'`。
 * 那种写法编译期没人管、切语言时也看不出问题，只会让词条表慢慢失去权威
 * ——最后出现「中文词条里混着英文单词」这类没人发现的错。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { loadApp } from './harness.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const JS_DIR = resolve(ROOT, 'src/js');

const load = (env) => loadApp(['00-config.js', '10-i18n.js', '20-store.js'], env);

/* ============================================================
   词条表完整性
   ============================================================ */

test('中英文词条 key 完全对齐，一边多一边少都算漏译', () => {
  const { I18N } = load();
  const zh = Object.keys(I18N.zh).sort();
  const en = Object.keys(I18N.en).sort();

  assert.deepEqual(zh.filter((k) => !en.includes(k)), [], '这些 key 只有中文，没有英文');
  assert.deepEqual(en.filter((k) => !zh.includes(k)), [], '这些 key 只有英文，没有中文');
});

test('同一 key 的占位符两边一致——英文漏掉 {n} 会直接吞掉一个数字', () => {
  const { I18N } = load();
  const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  for (const key of Object.keys(I18N.zh)) {
    assert.deepEqual(holes(I18N.en[key]), holes(I18N.zh[key]), `${key} 的占位符两边对不上`);
  }
});

test('没有空词条——占了位却没内容比缺 key 更难发现', () => {
  const { I18N } = load();
  for (const lang of ['zh', 'en']) {
    for (const [key, val] of Object.entries(I18N[lang])) {
      assert.equal(typeof val, 'string', `${lang}.${key} 不是字符串`);
      assert.notEqual(val.trim(), '', `${lang}.${key} 是空的`);
    }
  }
});

/* ============================================================
   t()
   ============================================================ */

test('t：按当前语言取词条', () => {
  const app = load();
  app.State.lang = 'zh';
  assert.equal(app.t('nav.dashboard'), '驾驶舱');
  app.State.lang = 'en';
  assert.equal(app.t('nav.dashboard'), 'Dashboard');
});

test('t：{name} 占位替换，同一占位出现多次要全替掉', () => {
  const app = load();
  app.State.lang = 'zh';
  assert.equal(app.t('dash.sigMet', { tier: 5 }), '已达 5% 股息率档位');
  assert.equal(app.t('div.divergeMsg', { manual: 1.5, auto: 1.2, pct: 25 }),
    '手工值 1.5 与接口实算 1.2 相差 25%。用偏高的派息算出的股息率会虚高，请确认依据。');
});

test('t：查不到的 key 原样回传，界面上直接暴露出来而不是显示空白', () => {
  const app = load();
  assert.equal(app.t('no.such.key'), 'no.such.key');
});

test('t：英文缺词条时回落到中文，绝不显示空白', () => {
  const app = load();
  app.I18N.zh['test.only.zh'] = '只有中文';
  app.State.lang = 'en';
  assert.equal(app.t('test.only.zh'), '只有中文');
});

test('stockName：英文界面下没有英文名就退回中文名，再没有就用代码', () => {
  const app = load();
  app.State.lang = 'en';
  assert.equal(app.stockName({ code: 'sh600795', zh: '国电电力', en: 'GD Power' }), 'GD Power');
  assert.equal(app.stockName({ code: 'sh600795', zh: '国电电力' }), '国电电力');
  assert.equal(app.stockName({ code: 'sh600795' }), 'sh600795');

  app.State.lang = 'zh';
  assert.equal(app.stockName({ code: 'sh600795', zh: '国电电力', en: 'GD Power' }), '国电电力');
});

test('语言切换后同一 key 立刻给出另一种语言——词条不许被缓存住', () => {
  const app = load();
  const key = 'dash.todayChg';
  app.State.lang = 'zh';
  const zh = app.t(key);
  app.State.lang = 'en';
  const en = app.t(key);
  assert.notEqual(zh, en);
  app.State.lang = 'zh';
  assert.equal(app.t(key), zh);
});

/* ============================================================
   源码护栏
   ============================================================ */

/** 语言切换按钮本身要读当前语言做判断，这是逻辑不是文案，放行 */
const ALLOWED_LANG_TERNARY = "State.lang = State.lang === 'zh' ? 'en' : 'zh';";

test('视图里不许再出现硬编码的中英文三元——界面文案一律走 t()', () => {
  const offenders = [];

  for (const file of readdirSync(JS_DIR).filter((f) => f.endsWith('.js'))) {
    const lines = readFileSync(join(JS_DIR, file), 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      if (!/State\.lang\s*===\s*'zh'\s*\?/.test(line)) return;
      if (line.includes(ALLOWED_LANG_TERNARY)) return;
      offenders.push(`${file}:${i + 1}  ${line.trim()}`);
    });
  }

  assert.deepEqual(offenders, [],
    `以下位置把界面文案写死在了视图里，请挪进 10-i18n.js：\n${offenders.join('\n')}`);
});

test('中文词条里不许残留 today / value 这类未翻译的英文单词', () => {
  const { I18N } = load();
  // 中文词条里出现英文是常态（MACD、PE、TTM、JSON…），但那些都是术语缩写。
  // 这里只盯几个曾经真的漏过、且绝不该出现在中文里的普通英文词。
  const LEAKED = /\b(today|value|name|close|median|watchlist|verdict)\b/i;
  const bad = Object.entries(I18N.zh)
    // {name} 之类是占位符，不是漏译，先剥掉再看
    .filter(([, v]) => LEAKED.test(v.replace(/\{\w+\}/g, '')))
    .map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, [], `中文词条里混进了未翻译的英文:\n${bad.join('\n')}`);
});

test('没有没人用的词条——死词条会攒着，攒到没人敢删', () => {
  // 上一轮盘点攒下 7 条：4 个单位词（英文分支用的是另一套量级体系 T/B/M，
  // 换个词根本表达不了，删）、1 个「待回落」（未到价那行本来就显示「↓12.3%」，
  // 再挂个词是纯噪音，删）、2 个是真缺功能（驾驶舱不报非致命红旗、
  // 添加按钮不显示校验中，补上了）。
  // 判断「删还是补」需要人来做，但「有没有攒」应该由这条断言来管。
  const { I18N } = load();
  const src = readdirSync(JS_DIR)
    .filter((f) => f.endsWith('.js') && f !== '10-i18n.js')
    .map((f) => readFileSync(join(JS_DIR, f), 'utf8'))
    .join('\n') + readFileSync(resolve(ROOT, 'src/index.template.html'), 'utf8');

  // 只要 key 的字面量在源码里出现过就算用到——三元、当参数传、
  // 拼进对象都算，不然误报会多到没人看
  const dead = Object.keys(I18N.zh).filter((k) => !src.includes(`'${k}'`) && !src.includes(`"${k}"`));
  assert.deepEqual(dead, [], `以下词条没有任何地方引用，请判断是删掉还是补上对应功能:\n${dead.join('\n')}`);
});
