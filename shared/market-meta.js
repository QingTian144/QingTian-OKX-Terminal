// 行情标的元数据：股票代币中文名、默认自选与分类。
// 同时被 Node 服务端与浏览器端引用，保持纯函数、无依赖。

export const STOCK_TOKENS = [
  { base: 'XAAPL', ticker: 'AAPL', name: '苹果', en: 'Apple', sector: '消费电子' },
  { base: 'XNVDA', ticker: 'NVDA', name: '英伟达', en: 'NVIDIA', sector: 'AI 芯片' },
  { base: 'XMSFT', ticker: 'MSFT', name: '微软', en: 'Microsoft', sector: '软件云' },
  { base: 'XTSLA', ticker: 'TSLA', name: '特斯拉', en: 'Tesla', sector: '新能源汽车' },
  { base: 'XAMZN', ticker: 'AMZN', name: '亚马逊', en: 'Amazon', sector: '电商云' },
  { base: 'XGOOGL', ticker: 'GOOGL', name: '谷歌', en: 'Alphabet', sector: '互联网' },
  { base: 'XMETA', ticker: 'META', name: 'Meta', en: 'Meta Platforms', sector: '社交媒体' },
  { base: 'XPLTR', ticker: 'PLTR', name: 'Palantir', en: 'Palantir', sector: 'AI 软件' },
  { base: 'XAMD', ticker: 'AMD', name: 'AMD', en: 'Advanced Micro Devices', sector: '半导体' },
  { base: 'XCOIN', ticker: 'COIN', name: 'Coinbase', en: 'Coinbase', sector: '加密金融' },
  { base: 'XMSTR', ticker: 'MSTR', name: 'Strategy', en: 'Strategy (MicroStrategy)', sector: '比特币财库' },
  { base: 'XSPY', ticker: 'SPY', name: '标普500 ETF', en: 'SPDR S&P 500 ETF', sector: '指数 ETF' },
  { base: 'XQQQ', ticker: 'QQQ', name: '纳指100 ETF', en: 'Invesco QQQ Trust', sector: '指数 ETF' },
  { base: 'XAVGO', ticker: 'AVGO', name: '博通', en: 'Broadcom', sector: '半导体' },
  { base: 'XTSM', ticker: 'TSM', name: '台积电', en: 'TSMC', sector: '晶圆代工' },
  { base: 'XINTC', ticker: 'INTC', name: '英特尔', en: 'Intel', sector: '半导体' },
  { base: 'XQCOM', ticker: 'QCOM', name: '高通', en: 'Qualcomm', sector: '半导体' },
  { base: 'XARM', ticker: 'ARM', name: 'Arm', en: 'Arm Holdings', sector: '芯片架构' },
  { base: 'XASML', ticker: 'ASML', name: '阿斯麦', en: 'ASML', sector: '光刻设备' },
  { base: 'XSMCI', ticker: 'SMCI', name: '超微电脑', en: 'Super Micro', sector: 'AI 服务器' },
  { base: 'XDELL', ticker: 'DELL', name: '戴尔', en: 'Dell', sector: 'AI 服务器' },
  { base: 'XIBM', ticker: 'IBM', name: 'IBM', en: 'IBM', sector: '企业软件' },
  { base: 'XORCL', ticker: 'ORCL', name: '甲骨文', en: 'Oracle', sector: '数据库云' },
  { base: 'XCRM', ticker: 'CRM', name: 'Salesforce', en: 'Salesforce', sector: '企业软件' },
  { base: 'XADBE', ticker: 'ADBE', name: 'Adobe', en: 'Adobe', sector: '创意软件' },
  { base: 'XNOW', ticker: 'NOW', name: 'ServiceNow', en: 'ServiceNow', sector: '企业软件' },
  { base: 'XCRWD', ticker: 'CRWD', name: 'CrowdStrike', en: 'CrowdStrike', sector: '网络安全' },
  { base: 'XPANW', ticker: 'PANW', name: 'Palo Alto', en: 'Palo Alto Networks', sector: '网络安全' },
  { base: 'XNET', ticker: 'NET', name: 'Cloudflare', en: 'Cloudflare', sector: '边缘云' },
  { base: 'XDDOG', ticker: 'DDOG', name: 'Datadog', en: 'Datadog', sector: '云监控' },
  { base: 'XSNOW', ticker: 'SNOW', name: 'Snowflake', en: 'Snowflake', sector: '数据云' },
  { base: 'XNFLX', ticker: 'NFLX', name: '奈飞', en: 'Netflix', sector: '流媒体' },
  { base: 'XDIS', ticker: 'DIS', name: '迪士尼', en: 'Disney', sector: '传媒' },
  { base: 'XSHOP', ticker: 'SHOP', name: 'Shopify', en: 'Shopify', sector: '电商 SaaS' },
  { base: 'XUBER', ticker: 'UBER', name: '优步', en: 'Uber', sector: '出行' },
  { base: 'XCOST', ticker: 'COST', name: '好市多', en: 'Costco', sector: '零售' },
  { base: 'XWMT', ticker: 'WMT', name: '沃尔玛', en: 'Walmart', sector: '零售' },
  { base: 'XJPM', ticker: 'JPM', name: '摩根大通', en: 'JPMorgan', sector: '银行' },
  { base: 'XBRKB', ticker: 'BRK.B', name: '伯克希尔', en: 'Berkshire Hathaway', sector: '综合金融' },
  { base: 'XHOOD', ticker: 'HOOD', name: 'Robinhood', en: 'Robinhood', sector: '互联网券商' },
  { base: 'XPYPL', ticker: 'PYPL', name: 'PayPal', en: 'PayPal', sector: '支付' },
  { base: 'XCRCL', ticker: 'CRCL', name: 'Circle', en: 'Circle', sector: '稳定币' },
  { base: 'XCRWV', ticker: 'CRWV', name: 'CoreWeave', en: 'CoreWeave', sector: 'AI 云' },
  { base: 'XNBIS', ticker: 'NBIS', name: 'Nebius', en: 'Nebius', sector: 'AI 云' },
  { base: 'XIONQ', ticker: 'IONQ', name: 'IonQ', en: 'IonQ', sector: '量子计算' },
  { base: 'XOKLO', ticker: 'OKLO', name: 'Oklo', en: 'Oklo', sector: '先进核能' },
  { base: 'XNVO', ticker: 'NVO', name: '诺和诺德', en: 'Novo Nordisk', sector: '创新药' },
  { base: 'XLLY', ticker: 'LLY', name: '礼来', en: 'Eli Lilly', sector: '创新药' },
  { base: 'XJNJ', ticker: 'JNJ', name: '强生', en: 'Johnson & Johnson', sector: '医药' },
  { base: 'XMRK', ticker: 'MRK', name: '默沙东', en: 'Merck', sector: '医药' },
  { base: 'XPFE', ticker: 'PFE', name: '辉瑞', en: 'Pfizer', sector: '医药' },
  { base: 'XABBV', ticker: 'ABBV', name: '艾伯维', en: 'AbbVie', sector: '医药' },
  { base: 'XAMGN', ticker: 'AMGN', name: '安进', en: 'Amgen', sector: '生物科技' },
  { base: 'XGILD', ticker: 'GILD', name: '吉利德', en: 'Gilead', sector: '生物科技' },
  { base: 'XISRG', ticker: 'ISRG', name: '直觉外科', en: 'Intuitive Surgical', sector: '医疗机器人' },
  { base: 'XMRNA', ticker: 'MRNA', name: 'Moderna', en: 'Moderna', sector: '生物科技' },
  { base: 'XHIMS', ticker: 'HIMS', name: 'Hims & Hers', en: 'Hims & Hers', sector: '数字医疗' },
  { base: 'XSOFI', ticker: 'SOFI', name: 'SoFi', en: 'SoFi Technologies', sector: '金融科技' },
  { base: 'XPDD', ticker: 'PDD', name: '拼多多', en: 'PDD Holdings', sector: '电商' },
  { base: 'XBIDU', ticker: 'BIDU', name: '百度', en: 'Baidu', sector: 'AI 互联网' },
  { base: 'XBILI', ticker: 'BILI', name: '哔哩哔哩', en: 'Bilibili', sector: '内容社区' },
  { base: 'XTENCENT', ticker: 'TENCENT', name: '腾讯', en: 'Tencent', sector: '互联网' },
  { base: 'XMEITUAN', ticker: 'MEITUAN', name: '美团', en: 'Meituan', sector: '本地生活' },
  { base: 'XXIAOMI', ticker: 'XIAOMI', name: '小米', en: 'Xiaomi', sector: '消费电子' },
  { base: 'XPENG', ticker: 'XPENG', name: '小鹏汽车', en: 'XPeng', sector: '新能源汽车' },
  { base: 'XSONY', ticker: 'SONY', name: '索尼', en: 'Sony', sector: '消费电子' },
  { base: 'XMELI', ticker: 'MELI', name: 'MercadoLibre', en: 'MercadoLibre', sector: '拉美电商' },
  { base: 'XTQQQ', ticker: 'TQQQ', name: '3倍做多纳指', en: 'ProShares UltraPro QQQ', sector: '杠杆 ETF' },
  { base: 'XSQQQ', ticker: 'SQQQ', name: '3倍做空纳指', en: 'ProShares UltraPro Short QQQ', sector: '杠杆 ETF' },
  { base: 'XSOXL', ticker: 'SOXL', name: '3倍做多半导体', en: 'Direxion Semiconductor Bull 3X', sector: '杠杆 ETF' },
  { base: 'XSOXS', ticker: 'SOXS', name: '3倍做空半导体', en: 'Direxion Semiconductor Bear 3X', sector: '杠杆 ETF' },
  { base: 'XTLT', ticker: 'TLT', name: '20年期美债 ETF', en: 'iShares 20+ Year Treasury', sector: '债券 ETF' },
  { base: 'XUSO', ticker: 'USO', name: '美国原油基金', en: 'United States Oil Fund', sector: '商品 ETF' },
  { base: 'XGME', ticker: 'GME', name: '游戏驿站', en: 'GameStop', sector: '零售' },
  { base: 'XAMC', ticker: 'AMC', name: 'AMC 院线', en: 'AMC Entertainment', sector: '影视院线' },
  { base: 'XDJT', ticker: 'DJT', name: '特朗普媒体', en: 'Trump Media & Technology', sector: '社交媒体' },
  { base: 'XRDDT', ticker: 'RDDT', name: 'Reddit', en: 'Reddit', sector: '社交媒体' },
  { base: 'XAPP', ticker: 'APP', name: 'AppLovin', en: 'AppLovin', sector: '广告科技' },
  { base: 'XRIVN', ticker: 'RIVN', name: 'Rivian', en: 'Rivian', sector: '新能源汽车' },
  { base: 'XLCID', ticker: 'LCID', name: 'Lucid', en: 'Lucid Motors', sector: '新能源汽车' },
  { base: 'XZM', ticker: 'ZM', name: 'Zoom', en: 'Zoom Communications', sector: '视频会议' },
  { base: 'XTTWO', ticker: 'TTWO', name: 'Take-Two', en: 'Take-Two Interactive', sector: '游戏' },
  { base: 'XTTMI', ticker: 'TTMI', name: 'TTM Technologies', en: 'TTM Technologies', sector: 'PCB' },
  { base: 'XMCD', ticker: 'MCD', name: '麦当劳', en: "McDonald's", sector: '餐饮' },
  { base: 'XKO', ticker: 'KO', name: '可口可乐', en: 'Coca-Cola', sector: '饮料' },
  { base: 'XPEP', ticker: 'PEP', name: '百事', en: 'PepsiCo', sector: '饮料' },
  { base: 'XGE', ticker: 'GE', name: 'GE 航空航天', en: 'GE Aerospace', sector: '航空发动机' },
  { base: 'XGS', ticker: 'GS', name: '高盛', en: 'Goldman Sachs', sector: '投行' },
  { base: 'XMS', ticker: 'MS', name: '摩根士丹利', en: 'Morgan Stanley', sector: '投行' },
  { base: 'XBAC', ticker: 'BAC', name: '美国银行', en: 'Bank of America', sector: '银行' },
  { base: 'XUNH', ticker: 'UNH', name: '联合健康', en: 'UnitedHealth', sector: '医疗保险' },
  { base: 'XCVNA', ticker: 'CVNA', name: 'Carvana', en: 'Carvana', sector: '二手车电商' },
  { base: 'XFLNC', ticker: 'FLNC', name: 'Fluence', en: 'Fluence Energy', sector: '储能' },
  { base: 'XWDC', ticker: 'WDC', name: '西部数据', en: 'Western Digital', sector: '存储' },
  { base: 'XSNDK', ticker: 'SNDK', name: '闪迪', en: 'SanDisk', sector: '存储' },
  { base: 'XSTX', ticker: 'STX', name: '希捷', en: 'Seagate', sector: '存储' },
  { base: 'XMU', ticker: 'MU', name: '美光', en: 'Micron', sector: '存储' },
  { base: 'XLRCX', ticker: 'LRCX', name: '泛林集团', en: 'Lam Research', sector: '半导体设备' },
  { base: 'XKLAC', ticker: 'KLAC', name: '科磊', en: 'KLA', sector: '半导体设备' },
  { base: 'XAMAT', ticker: 'AMAT', name: '应用材料', en: 'Applied Materials', sector: '半导体设备' },
  { base: 'XMRVL', ticker: 'MRVL', name: '迈威尔', en: 'Marvell', sector: '半导体' },
];

// 同一 base 只保留一个条目
const seenBase = new Set();
export const STOCK_META = {};
for (const item of STOCK_TOKENS) {
  if (seenBase.has(item.base)) continue;
  seenBase.add(item.base);
  STOCK_META[item.base] = item;
}

export const CRYPTO_META = [
  { base: 'BTC', name: '比特币', en: 'Bitcoin', sector: '加密现货' },
  { base: 'ETH', name: '以太坊', en: 'Ethereum', sector: '加密现货' },
  { base: 'SOL', name: 'Solana', en: 'Solana', sector: '加密现货' },
  { base: 'XRP', name: '瑞波币', en: 'XRP', sector: '加密现货' },
  { base: 'DOGE', name: '狗狗币', en: 'Dogecoin', sector: '加密现货' },
  { base: 'BNB', name: 'BNB', en: 'BNB', sector: '加密现货' },
  { base: 'OKB', name: 'OKB', en: 'OKB', sector: '平台币' },
  { base: 'LINK', name: 'Chainlink', en: 'Chainlink', sector: '加密现货' },
  { base: 'AVAX', name: 'Avalanche', en: 'Avalanche', sector: '加密现货' },
  { base: 'ADA', name: '艾达币', en: 'Cardano', sector: '加密现货' },
  { base: 'XAUT', name: '黄金代币', en: 'Tether Gold', sector: '黄金代币' }
];

const CRYPTO_MAP = Object.fromEntries(CRYPTO_META.map((m) => [m.base, m]));

// 这些 X 开头的 base 属于加密资产 / 贵金属，不是股票代币
const NON_STOCK_X = new Set([
  'XRP', 'XLM', 'XTZ', 'XCH', 'XAUT', 'XPL', 'XV', 'XDC', 'XEC', 'XMR', 'XNO', 'XVS', 'XEM'
]);

export const DEFAULT_STOCK_WATCH = [
  'XAAPL-USDT', 'XNVDA-USDT', 'XMSFT-USDT', 'XTSLA-USDT', 'XAMZN-USDT',
  'XGOOGL-USDT', 'XMETA-USDT', 'XPLTR-USDT', 'XAMD-USDT', 'XCOIN-USDT',
  'XMSTR-USDT', 'XSPY-USDT'
];

export const DEFAULT_CRYPTO_WATCH = [
  'BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'XRP-USDT', 'DOGE-USDT', 'BNB-USDT', 'OKB-USDT', 'XAUT-USDT'
];

export const DEFAULT_SWAP_WATCH = [
  'BTC-USDT-SWAP', 'ETH-USDT-SWAP', 'SOL-USDT-SWAP', 'XRP-USDT-SWAP', 'DOGE-USDT-SWAP',
  'BNB-USDT-SWAP', 'LINK-USDT-SWAP', 'AVAX-USDT-SWAP', 'LTC-USDT-SWAP', 'SUI-USDT-SWAP'
];

const PALETTE = [
  ['#ffb020', '#ff6b35'],
  ['#3b82f6', '#22d3ee'],
  ['#a855f7', '#ec4899'],
  ['#10b981', '#84cc16'],
  ['#f43f5e', '#fb923c'],
  ['#6366f1', '#38bdf8'],
  ['#eab308', '#f97316'],
  ['#14b8a6', '#06b6d4']
];

function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
}

export function getMeta(instId) {
  const parts = String(instId || '').toUpperCase().split('-');
  const [base = '', quote = 'USDT'] = parts;
  const isSwap = parts.length >= 3 && parts[2] === 'SWAP';
  const stock = STOCK_META[base] || (isSwap ? STOCK_META[`X${base}`] : null);
  const crypto = CRYPTO_MAP[base];
  let info;
  if (isSwap) {
    if (stock) {
      info = { ticker: stock.ticker, name: stock.name, en: stock.en, sector: stock.sector, kind: 'swap', label: '永续合约' };
    } else if (crypto || base === 'XAUT') {
      const c = crypto || { name: '黄金代币', en: 'Tether Gold', sector: '黄金代币' };
      info = { ticker: base, name: c.name, en: c.en, sector: '加密永续', kind: 'swap', label: '永续合约' };
    } else {
      info = { ticker: base, name: base, en: base, sector: '永续合约', kind: 'swap', label: '永续合约' };
    }
  } else if (stock) {
    info = { ticker: stock.ticker, name: stock.name, en: stock.en, sector: stock.sector, kind: 'stock', label: '股票代币' };
  } else if (base === 'XAUT') {
    info = { ticker: 'XAUT', name: '黄金代币', en: 'Tether Gold', sector: '黄金代币', kind: 'commodity', label: '黄金代币' };
  } else if (CRYPTO_MAP[base]) {
    const c = CRYPTO_MAP[base];
    info = { ticker: base, name: c.name, en: c.en, sector: c.sector, kind: 'crypto', label: c.sector === '平台币' ? '平台币' : '加密现货' };
  } else if (base.startsWith('X') && base.length > 2 && !NON_STOCK_X.has(base)) {
    info = { ticker: base.slice(1), name: base.slice(1), en: base.slice(1), sector: '代币化资产', kind: 'tokenized', label: '代币化资产' };
  } else {
    info = { ticker: base, name: base, en: base, sector: '加密现货', kind: 'crypto', label: '加密现货' };
  }
  const palette = PALETTE[hashString(base) % PALETTE.length];
  const iconKey = (stock ? stock.ticker : base).toLowerCase().replace(/[^a-z0-9]/g, '');
  return {
    instId: isSwap ? `${base}-${quote}-SWAP` : `${base}-${quote}`,
    base,
    quote,
    ...info,
    swap: isSwap,
    icon: `/icons/${iconKey}.png`,
    colorA: palette[0],
    colorB: palette[1]
  };
}

export function isStockToken(instId) {
  return getMeta(instId).kind === 'stock';
}

export function metaForSearch(inst) {
  const meta = getMeta(inst.instId);
  return {
    instId: inst.instId,
    base: meta.base,
    quote: meta.quote,
    ticker: meta.ticker,
    name: meta.name,
    en: meta.en,
    sector: meta.sector,
    kind: meta.kind,
    label: meta.label
  };
}

export function buildSearchText(instId) {
  const meta = getMeta(instId);
  return `${meta.instId} ${meta.base} ${meta.ticker} ${meta.name} ${meta.en} ${meta.sector}`.toLowerCase();
}
