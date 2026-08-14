/**
 * 应用外壳（90-app.js）的源码级护栏。
 *
 * 这一层加载不进 vm 沙箱 —— 它顶层就在 document 上挂监听，而 harness 刻意
 * 不提供 document（造一个用不到的替身只会掩盖真实依赖）。所以这里退一步，
 * 只钉那些「读源码就能判定、且一旦走样就会静默变成死界面」的约束。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { loadApp, plain } from './harness.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP_SRC = readFileSync(join(ROOT, 'src/js/90-app.js'), 'utf8');

/** VIEWS 数组里按顺序声明的 view id */
function viewIds() {
  const block = APP_SRC.match(/const VIEWS = \[([\s\S]*?)\n\];/);
  assert.ok(block, 'VIEWS 数组的字面量形状变了，这组护栏认不出来了，请同步更新');
  return [...block[1].matchAll(/\{\s*id:\s*'([^']+)'/g)].map((m) => m[1]);
}

test('VIEWS：模块不超过 9 个 —— 第 10 个的角标按不出来', () => {
  const ids = viewIds();
  assert.ok(ids.length >= 1, '一个模块都没解析出来，正则失配了');
  // 导航角标印的是 1~9，数字键也只接 1~9。加到第 10 个模块时，界面上会出现
  // 一个写着「10」的角标，而键盘上没有任何一个键能按出它 —— 又一个
  // 「界面许诺了、代码没接」。真要加第 10 个模块，得先决定角标怎么办
  // （0 代表第 10 个？换成字母？干脆不印？），而不是让它默默地假装可按。
  assert.ok(ids.length <= 9,
    `模块数已到 ${ids.length}，超出数字键 1~9 能覆盖的范围：${ids.join(', ')}`);
});

test('数字键 1~9 的处理分支还在，且没漏掉输入框那道闸', () => {
  // 角标是纯静态 HTML，删掉键盘分支界面看不出任何变化 —— 只有按下去才发现
  // 没反应。这条断言就是替用户按那一下。
  assert.match(APP_SRC, /\/\^\[1-9\]\$\/\.test\(e\.key\)/,
    '90-app.js 里找不到数字键分支：导航角标印着 1~9，按下去必须真的跳模块');
  assert.match(APP_SRC, /VIEWS\[\+e\.key - 1\]/,
    '数字键必须按 VIEWS 的下标取模块，才能和角标的序号同出一源、永不错位');

  // 三道闸都得在「真的跳模块」那一句之前拦下来，所以按位置断言，不只是断言存在。
  const at = (re) => { const m = APP_SRC.match(re); return m ? m.index : -1; };
  const jump = at(/go\(view\.id\)/);
  assert.ok(jump > 0, '找不到数字键分支里跳模块的那一句');

  // 手工派息、实时价、股数、成本价、档位全是输入框，在里面敲数字必须落进框里。
  // 这道闸一旦被删，用户在「实时价」里输 3 就会被弹到估值页，输入丢失。
  const guardInput = at(/if \(tag === 'input' \|\| tag === 'textarea'/);
  assert.ok(guardInput > 0 && guardInput < jump,
    '数字键分支必须先放过输入框再跳——框里的数字是数据，不是快捷键');

  // Ctrl/Cmd+数字是浏览器切标签页；输入法组字期间的数字是在选候选词。
  const guardMod = at(/if \(e\.metaKey \|\| e\.ctrlKey \|\| e\.altKey \|\| e\.isComposing\) return;/);
  assert.ok(guardMod > 0 && guardMod < jump,
    '数字键分支必须先放过修饰键与输入法组字再跳');
});

test('FOCUS_VIEWS 里的每一项都得是真实存在的 view id', () => {
  // 两个清单分居两个文件：view id 定义在 90-app.js 的 VIEWS，
  // FOCUS_VIEWS 在 20-store.js。改了一边忘了另一边，症状是隐性的——
  // 页面照常渲染，只是从别处点标的名又变回「点了等于没点」。
  const app = loadApp();
  const ids = viewIds();
  for (const v of plain(app.FOCUS_VIEWS)) {
    assert.ok(ids.includes(v),
      `FOCUS_VIEWS 里的 '${v}' 不是任何一个 view 的 id（现有：${ids.join(', ')}）`);
  }
});

test('每个模块都有对应的 nav 词条，中英各一条', () => {
  const { I18N } = loadApp(['00-config.js', '10-i18n.js', '20-store.js']);
  for (const id of viewIds()) {
    assert.ok(I18N.zh[`nav.${id}`], `缺中文词条 nav.${id}`);
    assert.ok(I18N.en[`nav.${id}`], `缺英文词条 nav.${id}`);
  }
});
