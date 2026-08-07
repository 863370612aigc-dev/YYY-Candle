/**
 * 构建：把 src/styles/*.css 与 src/js/*.js 按文件名前缀顺序内联进模板，
 * 产出零依赖单文件 docs/index.html。
 *
 * 用法: node build.mjs
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(ROOT, 'docs/index.html');

function collect(dir, ext) {
  const full = resolve(ROOT, dir);
  return readdirSync(full)
    .filter((f) => f.endsWith(ext))
    .sort()
    .map((f) => ({ name: f, body: readFileSync(join(full, f), 'utf8') }));
}

const css = collect('src/styles', '.css');
const js = collect('src/js', '.js');

const banner = (name) => `\n/* ${'='.repeat(66)}\n   ${name}\n   ${'='.repeat(66)} */\n`;

const cssBundle = css.map((f) => banner(f.name) + f.body).join('\n');
const jsBundle = js.map((f) => banner(f.name) + f.body).join('\n');

let html = readFileSync(resolve(ROOT, 'src/index.template.html'), 'utf8');

for (const [marker, payload] of [['<!--INJECT:CSS-->', cssBundle], ['<!--INJECT:JS-->', jsBundle]]) {
  if (!html.includes(marker)) throw new Error(`模板缺少注入标记 ${marker}`);
  html = html.replace(marker, () => payload);
}

html = html.replace('__BUILD_TIME__', new Date().toISOString().slice(0, 19).replace('T', ' '));

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html, 'utf8');

const kb = (statSync(OUT).size / 1024).toFixed(1);
console.log(`✓ docs/index.html  ${kb} KB`);
console.log(`  CSS ${css.length} 个文件: ${css.map((f) => f.name).join(', ')}`);
console.log(`  JS  ${js.length} 个文件: ${js.map((f) => f.name).join(', ')}`);

// 护栏：单文件产物不得引用任何外部资源
const external = [...html.matchAll(/(?:src|href)\s*=\s*["'](https?:)?\/\/[^"']+/gi)]
  .map((m) => m[0])
  .filter((s) => !s.includes('qt.gtimg.cn') && !s.includes('ifzq.gtimg.cn') && !s.includes('eastmoney.com'));
if (external.length) {
  console.error('✗ 检测到外部资源引用（单文件产物必须自包含）:');
  external.forEach((s) => console.error('   ' + s));
  process.exit(1);
}
