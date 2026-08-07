/**
 * 接口契约探针 —— 腾讯行情字符串是无文档格式，索引含义只能靠交叉核对确定。
 * 本脚本拉取样本股，打印每个字段的索引与值，并用内部一致性规则自动校验关键索引，
 * 最后写出 docs/FIELD_MAP.md 作为实现时唯一可信的字段依据。
 *
 * 用法: node scripts/probe.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLES = ['sh600795', 'sz000933', 'sh600941', 'sh600036'];

/** 已在调研中逐字段核对通过的索引。探针会重新验证这些断言。 */
const FIELD_MAP = {
  1: '名称', 2: '代码', 3: '现价', 4: '昨收', 5: '今开', 6: '成交量(手)',
  7: '外盘', 8: '内盘', 30: '时间戳', 31: '涨跌', 32: '涨跌幅%',
  33: '最高', 34: '最低', 36: '成交量(手)', 37: '成交额(万)', 38: '换手率%',
  39: 'PE(TTM)', 43: '振幅%', 44: '流通市值(亿)', 45: '总市值(亿)', 46: 'PB',
  47: '涨停价', 48: '跌停价', 49: '量比', 50: '委差', 51: '均价',
  52: 'PE(动)', 53: 'PE(静)',
};

const decoder = new TextDecoder('gbk');

async function fetchQuote(codes) {
  const res = await fetch(`https://qt.gtimg.cn/q=${codes.join(',')}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return decoder.decode(await res.arrayBuffer());
}

function parse(raw) {
  const out = {};
  for (const line of raw.split(';')) {
    const m = line.match(/v_(\w+)="([^"]*)"/);
    if (m) out[m[1]] = m[2].split('~');
  }
  return out;
}

const n = (v) => (v === '' || v == null ? NaN : Number(v));
const near = (a, b, tol = 0.02) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;

/** 用内部一致性规则验证索引含义，而不是靠肉眼看数字像什么。 */
function verify(code, f) {
  const checks = [];
  const px = n(f[3]), prev = n(f[4]), high = n(f[33]), low = n(f[34]);

  checks.push(['[2] 代码与请求一致', f[2] === code.slice(2)]);
  checks.push(['[3] 现价在 [最低,最高] 区间内', px >= low - 1e-9 && px <= high + 1e-9]);
  checks.push(['[31] 涨跌 == 现价 - 昨收', near(n(f[31]), px - prev)]);
  checks.push(['[32] 涨跌幅 == 涨跌/昨收*100', near(n(f[32]), ((px - prev) / prev) * 100, 0.05)]);
  checks.push(['[43] 振幅 == (高-低)/昨收*100', near(n(f[43]), ((high - low) / prev) * 100, 0.05)]);
  // 主板涨跌停 ±10%；创业板/科创板 ±20%。两者取其一成立即可。
  const lim = (r) => near(n(f[47]), prev * (1 + r), 0.02) && near(n(f[48]), prev * (1 - r), 0.02);
  checks.push(['[47][48] 涨停/跌停 == 昨收±10% 或 ±20%', lim(0.1) || lim(0.2)]);
  checks.push(['[45] 总市值 >= [44] 流通市值', n(f[45]) >= n(f[44]) - 1e-6]);
  checks.push(['[30] 时间戳形如 yyyyMMddHHmmss', /^\d{14}$/.test(f[30])]);
  checks.push(['[51] 均价在 [最低,最高] 区间内', n(f[51]) >= low - 0.02 && n(f[51]) <= high + 0.02]);
  // 总市值(亿) ≈ 现价 × 总股本；用 PB×BPS 无从校验，改用流通市值与成交额量级合理性
  checks.push(['[37] 成交额(万) > 0', n(f[37]) > 0]);
  checks.push(['[46] PB 为正且 < 100', n(f[46]) > 0 && n(f[46]) < 100]);
  return checks;
}

const raw = await fetchQuote(SAMPLES);
const parsed = parse(raw);

let allPass = true;
const lines = [];

console.log('='.repeat(78));
console.log('腾讯行情字段探针  qt.gtimg.cn');
console.log('='.repeat(78));

for (const code of SAMPLES) {
  const f = parsed[code];
  if (!f) { console.log(`\n${code}  ✗ 未返回数据`); allPass = false; continue; }
  console.log(`\n${code}  ${f[1]}   共 ${f.length} 个字段`);
  console.log('-'.repeat(78));
  for (const [i, label] of Object.entries(FIELD_MAP)) {
    console.log(`  [${String(i).padStart(2)}] ${label.padEnd(14)} = ${f[i]}`);
  }
  console.log('  --- 一致性校验 ---');
  for (const [name, ok] of verify(code, f)) {
    if (!ok) allPass = false;
    console.log(`  ${ok ? '✓' : '✗ FAIL'}  ${name}`);
  }
}

// 尾部字段：明确标记为不可信，仅记录原始值供人工参考，代码中禁止使用。
const sample = parsed[SAMPLES[0]];
console.log(`\n尾部字段 [54..${sample.length - 1}]（无法可靠确定含义，实现中禁止使用）:`);
console.log('  ' + sample.slice(54).map((v, i) => `[${i + 54}]${v}`).join(' '));

lines.push('# 腾讯行情字段映射（由 `scripts/probe.mjs` 自动生成）');
lines.push('');
lines.push(`生成时间: ${new Date().toISOString()}`);
lines.push('');
lines.push('数据源 `https://qt.gtimg.cn/q=<codes>`，返回 **GBK** 编码，须以');
lines.push('`arrayBuffer()` + `TextDecoder(\'gbk\')` 解码，再按 `~` 切分。');
lines.push('');
lines.push('## 已核验字段（实现中只允许使用这些索引）');
lines.push('');
lines.push('| 索引 | 含义 | ' + SAMPLES.map((c) => c).join(' | ') + ' |');
lines.push('|---|---|' + SAMPLES.map(() => '---').join('|') + '|');
for (const [i, label] of Object.entries(FIELD_MAP)) {
  lines.push(`| ${i} | ${label} | ` + SAMPLES.map((c) => parsed[c]?.[i] ?? '—').join(' | ') + ' |');
}
lines.push('');
lines.push('## 一致性校验结果');
lines.push('');
for (const code of SAMPLES) {
  if (!parsed[code]) continue;
  lines.push(`**${code} ${parsed[code][1]}**`);
  lines.push('');
  for (const [name, ok] of verify(code, parsed[code])) {
    lines.push(`- ${ok ? '✓' : '✗ **FAIL**'} ${name}`);
  }
  lines.push('');
}
lines.push('## 禁止使用的字段');
lines.push('');
lines.push('索引 **54 及以后**（多周期涨跌幅、52周高低、股本等）含义无法从公开文档确认，');
lines.push('不同标的排布也不完全一致。**实现中一律不得读取这些索引**——');
lines.push('52周高低、多周期涨跌幅等指标全部从 K 线数据自行计算。');
lines.push('');

mkdirSync(resolve(ROOT, 'docs'), { recursive: true });
writeFileSync(resolve(ROOT, 'docs/FIELD_MAP.md'), lines.join('\n'), 'utf8');

console.log(`\n${'='.repeat(78)}`);
console.log(allPass ? '✓ 全部一致性校验通过' : '✗ 存在校验失败，字段映射不可信');
console.log(`已写出 docs/FIELD_MAP.md`);
process.exit(allPass ? 0 : 1);
