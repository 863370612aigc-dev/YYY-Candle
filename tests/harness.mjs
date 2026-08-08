/**
 * 把 src/js 下的全局脚本按 build.mjs 同样的顺序塞进一个 vm 沙箱，
 * 不改一行源码（源码就是要给 <script> 标签直接跑的，不是 ES module）。
 * 每个测试文件调用 loadApp() 拿一份全新沙箱，用例之间不共享 State。
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 评分/文案相关代码会调用 t()，测试不断言文案，原样回传 key 即可
const STUB_T = (key) => key;

// 源文件里顶层用的是 const/let（不是 var），vm 的全局对象只会挂 var/function，
// const/let 停留在上下文的全局词法环境里、从宿主侧当属性读不到。
// 所以最后再跑一段表达式，把要用到的名字打包成一个对象“导出”出来
// ——对象字面量里的标识符引用照样会走同一份全局词法环境解析，值不受影响。
const NAMES = [
  'APP', 'DEFAULT_WATCHLIST', 'INDICES', 'DEFAULT_TIERS', 'TAX_TIERS', 'DEFAULT_LADDER', 'SCORE_WEIGHTS', 'CFG',
  'State', 'setOverride', 'getOverride', 'hasOverride', 'priceOf', 'tiersOf', 'findStock', 'focusStock',
  'sma', 'ema', 'macd', 'rsi', 'boll', 'atr', 'percentileOf', 'quantile', 'annualVol', 'maxDrawdown',
  'pctChange', 'streak', 'supportResistance', 'computeTechnicals',
  'clamp', 'esc', 'dash', 'fmt', 'fmtSigned', 'fmtPct', 'fmtPctSigned', 'fmtBig', 'fmtAmount',
  'dirClass', 'dirArrow', 'fmtTime', 'fmtDate', 'daysFromToday',
  'DAY', 'isPending', 'fiscalYearDividend', 'ttmPaid', 'dividendBases', 'currentYield', 'targetPrice',
  'afterTaxYield', 'epsTTM', 'payoutRatio', 'consecutiveDividendYears', 'hasDividendGap', 'nextExDividend',
  'historicalYieldSeries', 'yieldPercentile', 'yieldSpread',
  'fundamentalTimeline', 'valuationSeries', 'valuationSnapshot',
  'scoreLinear', 'blend', 'scoreDividend', 'scoreValuation', 'scoreQuality', 'annualizedRoe',
  'scoreTechnical', 'scoreMomentum', 'techOf', 'scoreOf', 'scoreVerdict', 'redFlags', 'buildLadder',
];

export function loadApp(files = [
  '00-config.js',
  '20-store.js',
  '40-indicators.js',
  '45-utils.js',
  '50-dividend.js',
  '52-valuation.js',
  '55-scoring.js',
]) {
  const sandbox = { console, t: STUB_T };
  vm.createContext(sandbox);
  for (const f of files) {
    const code = readFileSync(resolve(ROOT, 'src/js', f), 'utf8');
    vm.runInContext(code, sandbox, { filename: f });
  }
  return vm.runInContext(`({${NAMES.join(', ')}})`, sandbox, { filename: '(harness export)' });
}
