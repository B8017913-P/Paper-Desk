import type { StockMeta, StockQuote } from '../types/trading';

export const US_STOCK_CATALOG: readonly StockMeta[] = [
  { symbol: 'AAPL', name: 'Apple Inc.', zhName: '蘋果', exchange: 'NASDAQ', sector: '科技硬件', basePrice: 234.8, baseChangePercent: 0.94 },
  { symbol: 'MSFT', name: 'Microsoft Corporation', zhName: '微軟', exchange: 'NASDAQ', sector: '雲端軟件', basePrice: 446.2, baseChangePercent: 1.18 },
  { symbol: 'NVDA', name: 'NVIDIA Corporation', zhName: '英偉達', exchange: 'NASDAQ', sector: '半導體 / AI', basePrice: 142.65, baseChangePercent: 2.34 },
  { symbol: 'TSLA', name: 'Tesla, Inc.', zhName: '特斯拉', exchange: 'NASDAQ', sector: '電動車 / 能源', basePrice: 348.5, baseChangePercent: -1.42 },
  { symbol: 'BRK.B', name: 'Berkshire Hathaway Inc.', zhName: '巴郡 B 類', exchange: 'NYSE', sector: '綜合金融', basePrice: 472.1, baseChangePercent: 0.46 },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', zhName: '谷歌母公司', exchange: 'NASDAQ', sector: '互聯網 / AI', basePrice: 184.3, baseChangePercent: 0.72 },
  { symbol: 'AMZN', name: 'Amazon.com, Inc.', zhName: '亞馬遜', exchange: 'NASDAQ', sector: '電商 / 雲端', basePrice: 214.9, baseChangePercent: 1.05 },
  { symbol: 'META', name: 'Meta Platforms, Inc.', zhName: 'Meta 平台', exchange: 'NASDAQ', sector: '社交媒體', basePrice: 608.4, baseChangePercent: 1.62 },
  { symbol: 'PLTR', name: 'Palantir Technologies', zhName: 'Palantir 數據', exchange: 'NASDAQ', sector: '企業 AI 軟件', basePrice: 68.4, baseChangePercent: 3.15 },
  { symbol: 'AVGO', name: 'Broadcom Inc.', zhName: '博通', exchange: 'NASDAQ', sector: '半導體', basePrice: 178.9, baseChangePercent: 1.54 },
  { symbol: 'AMD', name: 'Advanced Micro Devices', zhName: '超微半導體', exchange: 'NASDAQ', sector: '半導體', basePrice: 141.2, baseChangePercent: -0.68 },
  { symbol: 'TSM', name: 'Taiwan Semiconductor ADR', zhName: '台積電 ADR', exchange: 'NYSE', sector: '晶圓代工', basePrice: 196.75, baseChangePercent: 1.38 },
  { symbol: 'KO', name: 'The Coca-Cola Company', zhName: '可口可樂', exchange: 'NYSE', sector: '必需消費', basePrice: 64.25, baseChangePercent: 0.31 },
  { symbol: 'OXY', name: 'Occidental Petroleum', zhName: '西方石油', exchange: 'NYSE', sector: '能源', basePrice: 51.4, baseChangePercent: -0.54 },
  { symbol: 'AXP', name: 'American Express Co.', zhName: '美國運通', exchange: 'NYSE', sector: '金融支付', basePrice: 298.6, baseChangePercent: 0.88 },
  { symbol: 'BAC', name: 'Bank of America Corp.', zhName: '美國銀行', exchange: 'NYSE', sector: '商業銀行', basePrice: 46.85, baseChangePercent: 0.42 },
  { symbol: 'CVX', name: 'Chevron Corporation', zhName: '雪佛龍', exchange: 'NYSE', sector: '能源', basePrice: 158.7, baseChangePercent: -0.25 },
  { symbol: 'COST', name: 'Costco Wholesale Corp.', zhName: '好市多', exchange: 'NASDAQ', sector: '倉儲零售', basePrice: 958.4, baseChangePercent: 0.67 },
  { symbol: 'PANW', name: 'Palo Alto Networks', zhName: 'Palo Alto 網安', exchange: 'NASDAQ', sector: '網絡安全', basePrice: 386.2, baseChangePercent: 1.44 },
  { symbol: 'PDD', name: 'PDD Holdings Inc.', zhName: '拼多多 ADR', exchange: 'NASDAQ', sector: '跨境電商', basePrice: 108.9, baseChangePercent: -1.15 },
  { symbol: 'BABA', name: 'Alibaba Group ADR', zhName: '阿里巴巴 ADR', exchange: 'NYSE', sector: '電商 / 雲端', basePrice: 92.4, baseChangePercent: 0.84 },
  { symbol: 'NFLX', name: 'Netflix, Inc.', zhName: '網飛', exchange: 'NASDAQ', sector: '串流娛樂', basePrice: 889.5, baseChangePercent: 1.12 },
  { symbol: 'JPM', name: 'JPMorgan Chase & Co.', zhName: '摩根大通', exchange: 'NYSE', sector: '投資銀行', basePrice: 245.3, baseChangePercent: 0.61 },
  { symbol: 'V', name: 'Visa Inc.', zhName: 'Visa 支付', exchange: 'NYSE', sector: '金融支付', basePrice: 312.8, baseChangePercent: 0.49 },
  { symbol: 'MA', name: 'Mastercard Incorporated', zhName: '萬事達卡', exchange: 'NYSE', sector: '金融支付', basePrice: 526.4, baseChangePercent: 0.55 },
  { symbol: 'LLY', name: 'Eli Lilly and Company', zhName: '禮來製藥', exchange: 'NYSE', sector: '醫藥健康', basePrice: 814.6, baseChangePercent: 1.29 },
  { symbol: 'UNH', name: 'UnitedHealth Group', zhName: '聯合健康', exchange: 'NYSE', sector: '醫療保險', basePrice: 598.2, baseChangePercent: -0.36 },
  { symbol: 'CRM', name: 'Salesforce, Inc.', zhName: 'Salesforce', exchange: 'NYSE', sector: '企業雲軟件', basePrice: 334.7, baseChangePercent: 0.91 },
  { symbol: 'ORCL', name: 'Oracle Corporation', zhName: '甲骨文', exchange: 'NYSE', sector: '數據庫 / 雲', basePrice: 185.6, baseChangePercent: 1.74 },
  { symbol: 'UBER', name: 'Uber Technologies, Inc.', zhName: '優步', exchange: 'NYSE', sector: '出行平台', basePrice: 72.15, baseChangePercent: -0.78 },
  { symbol: 'DIS', name: 'The Walt Disney Company', zhName: '迪士尼', exchange: 'NYSE', sector: '媒體娛樂', basePrice: 115.4, baseChangePercent: 0.35 },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', zhName: '標普 500 ETF', exchange: 'NYSE ARCA', sector: '指數基金', basePrice: 602.5, baseChangePercent: 0.58 },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust', zhName: '納指 100 ETF', exchange: 'NASDAQ', sector: '指數基金', basePrice: 514.2, baseChangePercent: 0.89 },
  { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', zhName: '先鋒標普 500', exchange: 'NYSE ARCA', sector: '指數基金', basePrice: 553.1, baseChangePercent: 0.57 },
] as const;

export const STOCK_CATALOG_MAP: Record<string, StockMeta> = Object.fromEntries(
  US_STOCK_CATALOG.map((item) => [item.symbol, item]),
);

function hashSymbol(symbol: string): number {
  let hash = 2166136261;
  for (let i = 0; i < symbol.length; i += 1) {
    hash ^= symbol.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

/**
 * Deterministic fallback quote generator so the app always has coherent prices,
 * day change, and a 5-point sparkline even completely offline or for arbitrary tickers.
 */
export function buildDeterministicMockQuote(
  rawSymbol: string,
  customName?: string,
  customExchange?: string,
): StockQuote {
  const symbol = rawSymbol.trim().toUpperCase().replace('-', '.');
  const meta = STOCK_CATALOG_MAP[symbol];
  const seed = hashSymbol(symbol);

  const basePrice = meta
    ? meta.basePrice
    : Number((24 + (seed % 420) + ((seed % 97) / 100)).toFixed(2));
  const changePercent = meta
    ? meta.baseChangePercent
    : Number((((seed % 560) - 260) / 100).toFixed(2));

  const previousClose = Number((basePrice / (1 + changePercent / 100)).toFixed(2));
  const change = Number((basePrice - previousClose).toFixed(2));

  const sparkline: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const progress = i / 4;
    const wave = Math.sin((seed % 17) + i * 1.35) * 0.011;
    const point =
      i === 4
        ? basePrice
        : Number((previousClose * (1 + (changePercent / 100) * progress + wave)).toFixed(2));
    sparkline.push(Math.max(0.5, point));
  }

  const dayHigh = Number((Math.max(basePrice, ...sparkline) * 1.008).toFixed(2));
  const dayLow = Number((Math.min(basePrice, ...sparkline) * 0.992).toFixed(2));

  return {
    symbol,
    name: customName || meta?.name || `${symbol} Corp.`,
    zhName: meta?.zhName,
    exchange: customExchange || meta?.exchange || 'NASDAQ',
    currency: 'USD',
    price: basePrice,
    previousClose,
    change,
    changePercent,
    dayHigh,
    dayLow,
    sparkline,
    marketTime: Date.now(),
    source: 'mock-deterministic',
  };
}
