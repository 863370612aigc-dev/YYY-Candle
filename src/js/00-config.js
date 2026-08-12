/* ============================================================
   全局配置与常量
   ============================================================ */
'use strict';

const APP = {
  version: '1.0.0',
  storeKey: 'stock-workbench.v1',
};

/** 默认自选股。dps 为「每股派息」的初始手工值（客户朋友提供的原始数字）。 */
const DEFAULT_WATCHLIST = [
  { code: 'sh600795', zh: '国电电力', en: 'GD Power Development',      dps: 0.241  },
  { code: 'sz000933', zh: '神火股份', en: 'Henan Shenhuo Coal & Power', dps: 1.4    },
  { code: 'sh600011', zh: '华能国际', en: 'Huaneng Power Intl',        dps: 0.4    },
  { code: 'sh600036', zh: '招商银行', en: 'China Merchants Bank',      dps: 2.016  },
  { code: 'sh601318', zh: '中国平安', en: 'Ping An Insurance',         dps: 2.7    },
  { code: 'sh600690', zh: '海尔智家', en: 'Haier Smart Home',          dps: 1.1559 },
  { code: 'sz000423', zh: '东阿阿胶', en: 'Dong-E-E-Jiao',             dps: 2.7056 },
  { code: 'sz000538', zh: '云南白药', en: 'Yunnan Baiyao',             dps: 2.602  },
  { code: 'sh600887', zh: '伊利股份', en: 'Inner Mongolia Yili',       dps: 1.38   },
  { code: 'sz000333', zh: '美的集团', en: 'Midea Group',               dps: 4.3    },
  { code: 'sz000651', zh: '格力电器', en: 'Gree Electric',             dps: 3      },
  { code: 'sh600941', zh: '中国移动', en: 'China Mobile',              dps: 4.7037 },
];

/** 驾驶舱指数条 */
const INDICES = [
  { code: 'sh000001', zh: '上证指数', en: 'SSE Composite' },
  { code: 'sz399001', zh: '深证成指', en: 'SZSE Component' },
  { code: 'sh000300', zh: '沪深300',  en: 'CSI 300' },
  { code: 'sh000905', zh: '中证500',  en: 'CSI 500' },
  { code: 'sz399006', zh: '创业板指', en: 'ChiNext' },
  { code: 'sh000688', zh: '科创50',   en: 'STAR 50' },
];

/** 股息率地块档位：最左 6%、最右 4%，每格 0.5%（原始需求指定） */
const DEFAULT_TIERS = [6, 5.5, 5, 4.5, 4];

/** A股股息红利差别化个人所得税 */
const TAX_TIERS = [
  { id: 'over1y',  rate: 0    },  // 持股 > 1 年，免征
  { id: '1m_1y',   rate: 0.10 },  // 1 个月 ~ 1 年
  { id: 'under1m', rate: 0.20 },  // < 1 个月
];

/** 分批建仓默认阶梯：档位越高（股价越低）投入越重 */
const DEFAULT_LADDER = [
  { tier: 4.5, weight: 20 },
  { tier: 5.0, weight: 30 },
  { tier: 5.5, weight: 50 },
];

/** 五维评分权重，合计 100 */
const SCORE_WEIGHTS = { dividend: 30, valuation: 20, quality: 20, technical: 20, momentum: 10 };

const CFG = {
  /** 自动刷新间隔（毫秒），仅在交易时段生效 */
  refreshMs: 15000,
  /** 各类数据缓存有效期 */
  ttl: {
    quote: 10 * 1000,
    kline: 30 * 60 * 1000,
    dividend: 12 * 60 * 60 * 1000,
    financial: 12 * 60 * 60 * 1000,
  },
  /** 行情主机降级链 */
  quoteHosts: ['https://qt.gtimg.cn', 'https://web.sqt.gtimg.cn', 'https://sqt.gtimg.cn'],
  klineHost: 'https://web.ifzq.gtimg.cn',
  /** 标的搜索（按名称/拼音/代码联想） */
  searchHost: 'https://smartbox.gtimg.cn',
  emHost: 'https://datacenter-web.eastmoney.com',
  fetchTimeoutMs: 12000,
  /** 手工派息与接口实算偏差超过该比例即告警 */
  dpsDivergePct: 5,
  /** 十年期国债收益率默认值（可在界面修改），用于股息-债息利差 */
  bondYield: 1.8,
  /** K 线请求根数 */
  klineDays: 660,
  klineWeeks: 300,
};
