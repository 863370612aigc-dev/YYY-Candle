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
//
// 这是「所有可导出的名字」的全集。loadApp 允许只加载部分源文件，
// 因此导出前先逐个探测是否存在，只打包实际定义了的——
// 测试用到一个没加载的名字时会拿到 undefined，调用处自然报错，不会被吞掉。
const NAMES = [
  'APP', 'DEFAULT_WATCHLIST', 'INDICES', 'DEFAULT_TIERS', 'TAX_TIERS', 'DEFAULT_LADDER', 'SCORE_WEIGHTS', 'CFG',
  'I18N', 't', 'stockName',
  'State', 'setOverride', 'getOverride', 'hasOverride', 'priceOf', 'tiersOf', 'findStock', 'focusStock',
  'persist', 'restore', 'FOCUS_VIEWS', 'buildShareUrl', 'readShareHash', 'b64urlEncode', 'b64urlDecode',
  'sma', 'ema', 'macd', 'rsi', 'boll', 'atr', 'percentileOf', 'quantile', 'annualVol', 'maxDrawdown',
  'pctChange', 'streak', 'supportResistance', 'computeTechnicals',
  'clamp', 'esc', 'safeUrl', 'dash', 'fmt', 'fmtSigned', 'fmtPct', 'fmtPctSigned', 'fmtBig', 'fmtAmount', 'fmtMoney',
  'dirClass', 'dirArrow', 'fmtTime', 'fmtDate', 'daysFromToday',
  'DAY', 'isPending', 'fiscalYearDividend', 'ttmPaid', 'dividendBases', 'currentYield', 'targetPrice',
  'afterTaxYield', 'epsTTM', 'ttmOf', 'cashCoverage', 'profitQuality',
  'payoutRatio', 'consecutiveDividendYears', 'hasDividendGap', 'nextExDividend',
  'gapToNextTier', 'meetsAnyTier',
  'dividendSchedule', 'scheduleByMonth', 'scheduleIncomeTotal', 'exOffsetMonths',
  'historicalYieldSeries', 'yieldPercentile', 'yieldSpread',
  'fundamentalTimeline', 'valuationSeries', 'valuationSnapshot',
  'dividendSafety', 'scoreLinear', 'blend', 'scoreDividend', 'scoreValuation', 'scoreQuality', 'annualizedRoe',
  'scoreTechnical', 'scoreMomentum', 'techOf', 'scoreOf', 'scoreVerdict', 'redFlags', 'buildLadder',
  'posNum', 'positionOf', 'hasPositions', 'sumOf', 'portfolioStats',
  'parseQuote', 'parseQuoteTime', 'parseKline', 'marketStatus', 'beijingNow', 'quoteTimestamp',
  'cacheGet', 'cacheSet', 'memCache', 'withRetry', 'pruneCache',
  'parseSearchHit', 'parseSearchHits', 'searchStocks', 'parseEmSuggest', 'emSuggestCode',
  'parseQuoteHk', 'parseHkQuoteTime', 'marketOf', 'parseHkDividend', 'hkReportDate', 'fetchHkDividends',
  'fetchHkFinancials', 'fetchDividendsFor', 'fetchFinancialsFor',
  'normalizeCode', 'codeOf', 'fetchQuotes', 'fetchDividends', 'fetchFinancials',
  'fetchEmByCode', 'groupByCode', 'validateCode',
  'briefItem', 'briefAgeDays', 'renderLookup',
];

/**
 * 把沙箱里造出来的值搬回宿主 realm。
 *
 * vm 上下文有自己的一套 intrinsics，沙箱里的 [] 挂的是沙箱的 Array.prototype。
 * assert.deepStrictEqual 会比原型链，于是「结构一样但原型不同」被判不等，
 * 报出 "Values have same structure but are not reference-equal" 这种一眼看不懂的错。
 * 凡是要拿沙箱返回值跟宿主字面量对比的地方，先过一道 plain()。
 */
export function plain(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/* ------------------------------ 浏览器环境替身 ------------------------------ */

/** 内存版 localStorage。setItem 抛错可用 failWrites 模拟配额满。 */
function makeStorage() {
  const map = new Map();
  const api = {
    failWrites: false,
    getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem(k, v) {
      if (api.failWrites) throw new Error('QuotaExceededError');
      map.set(String(k), String(v));
    },
    removeItem: (k) => void map.delete(String(k)),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  return api;
}

/**
 * 源码假定自己跑在浏览器里。这里只提供它真正用到的那几样，
 * 其余一律不给——用不到的东西造出来只会掩盖真实依赖。
 */
function makeBrowserEnv({ hash = '', lang = 'zh-CN', prefersLight = false } = {}) {
  const localStorage = makeStorage();
  const location = {
    origin: 'https://example.test',
    pathname: '/index.html',
    hash,
  };
  const env = {
    localStorage,
    location,
    navigator: { language: lang },
    matchMedia: (q) => ({
      media: q,
      matches: /prefers-color-scheme:\s*light/.test(q) ? prefersLight : false,
      addEventListener() {},
      removeEventListener() {},
    }),
    // URL 是 safeUrl() 判定链接协议时用的解析器 —— 挡 javascript: 那条闸
    btoa, atob, TextEncoder, TextDecoder, URL, URLSearchParams, AbortController,
    setTimeout, clearTimeout, setInterval, clearInterval,

    /**
     * 单元测试不许出网。真发起请求就当场炸，而不是静默挂起到超时。
     * 要桩掉某次请求，改 fetchImpl 而不是 fetch —— 沙箱在创建时就把
     * env 的属性浅拷贝进去了，替换 fetch 本身影响不到沙箱里的那份引用，
     * 这里留一层固定的转发壳子，让替换点始终生效。
     */
    fetchImpl: () => { throw new Error('单元测试中不应发起网络请求'); },
    fetch: (...args) => env.fetchImpl(...args),

    /** 让接下来的 httpGet 拿到一段 GBK 文本（腾讯几个接口都是 GBK） */
    stubGbk(body) {
      env.fetchImpl = () => ({
        ok: true,
        arrayBuffer: async () => new TextEncoder().encode(body).buffer,
      });
    },

    /**
     * 让接下来的 httpGet 拿到 JSON（东财数据中心）。
     * reply 收到请求 URL，返回要序列化的对象；同时把每次调用记进 calls，
     * 用来断言「发了几次请求、每次带了哪些代码」——分批逻辑全靠这个验。
     */
    stubJson(reply) {
      env.calls = [];
      env.fetchImpl = (url) => {
        env.calls.push(String(url));
        const body = reply(String(url), env.calls.length);
        if (body instanceof Error) throw body;
        return { ok: true, text: async () => JSON.stringify(body) };
      };
    },
    calls: [],
  };
  return env;
}

export const DEFAULT_FILES = [
  '00-config.js',
  '20-store.js',
  '40-indicators.js',
  '45-utils.js',
  '50-dividend.js',
  '51-schedule.js',
  '52-valuation.js',
  '55-scoring.js',
  '56-portfolio.js',
];

/**
 * @param files    要加载的源文件，顺序须与 build.mjs 一致
 * @param env      浏览器替身的初始状态 { hash, lang, prefersLight }
 * @returns        源码里的具名导出，外加 __env（替身对象）与 setNow（冻结时钟）
 */
export function loadApp(files = DEFAULT_FILES, env = {}) {
  const browser = makeBrowserEnv(env);
  const sandbox = { console, t: STUB_T, ...browser };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  // 冻结时钟：vm 上下文有自己的一套 intrinsics，改这里的 Date.now 不会影响宿主。
  // 源码全程只用 Date.now() 取当前时刻，替掉它就能把“现在”钉死在任意时点。
  vm.runInContext(
    'globalThis.__now = null;' +
    'const __realNow = Date.now;' +
    'Date.now = () => (globalThis.__now === null ? __realNow() : globalThis.__now);',
    sandbox, { filename: '(harness clock)' },
  );

  for (const f of files) {
    const code = readFileSync(resolve(ROOT, 'src/js', f), 'utf8');
    vm.runInContext(code, sandbox, { filename: f });
  }

  const defined = vm.runInContext(
    `[${NAMES.map((n) => `typeof ${n} !== 'undefined'`).join(', ')}]`,
    sandbox, { filename: '(harness probe)' },
  );
  const present = NAMES.filter((_, i) => defined[i]);
  const exported = vm.runInContext(
    `({${present.join(', ')}})`,
    sandbox, { filename: '(harness export)' },
  );

  return Object.assign(exported, {
    __env: browser,
    /** 把 Date.now() 钉在给定毫秒；传 null 恢复真实时钟 */
    setNow: (ms) => { sandbox.__now = ms; },
  });
}
