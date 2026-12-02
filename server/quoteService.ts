export interface UpstreamQuote {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  dayHigh: number;
  dayLow: number;
  sparkline: number[];
  marketTime: number;
  source: 'yahoo-delayed';
}

export interface UpstreamSearchItem {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

const SYMBOL_REGEX = /^[A-Z]{1,5}([.-][A-Z]{1,2})?$/;
const SEARCH_REGEX = /^[A-Za-z0-9 .&-]{1,32}$/;
const MAX_BATCH_SYMBOLS = 20;
const CACHE_TTL_MS = 60_000;
const UPSTREAM_TIMEOUT_MS = 4_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const quoteCache = new Map<string, CacheEntry<UpstreamQuote>>();
const searchCache = new Map<string, CacheEntry<UpstreamSearchItem[]>>();

export function normalizeDisplaySymbol(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  if (!SYMBOL_REGEX.test(cleaned)) {
    return null;
  }
  return cleaned.replace('-', '.');
}

function toYahooSymbol(displaySymbol: string): string {
  return displaySymbol.replace('.', '-');
}

function fromYahooSymbol(yahooSymbol: string): string {
  return yahooSymbol.toUpperCase().replace('-', '.');
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        shortName?: string;
        longName?: string;
        exchangeName?: string;
        fullExchangeName?: string;
        currency?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketTime?: number;
      };
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
        }>;
      };
    }>;
  };
}

async function fetchSingleYahooQuote(displaySymbol: string): Promise<UpstreamQuote | null> {
  const now = Date.now();
  const cached = quoteCache.get(displaySymbol);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const yahooSymbol = toYahooSymbol(displaySymbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol,
  )}?interval=1d&range=5d`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; PaperDesk/1.0)',
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as YahooChartResponse;
    const result = data.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta || typeof meta.regularMarketPrice !== 'number' || !Number.isFinite(meta.regularMarketPrice)) {
      return null;
    }

    const closes = (result?.indicators?.quote?.[0]?.close ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0,
    );

    const price = Number(meta.regularMarketPrice.toFixed(2));
    const prevCloseRaw =
      typeof meta.previousClose === 'number' && meta.previousClose > 0
        ? meta.previousClose
        : typeof meta.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
          ? meta.chartPreviousClose
          : closes.length >= 2
            ? closes[closes.length - 2]
            : price;
    const previousClose = Number(prevCloseRaw.toFixed(2));
    const change = Number((price - previousClose).toFixed(2));
    const changePercent =
      previousClose > 0 ? Number(((change / previousClose) * 100).toFixed(2)) : 0;

    const dayHigh =
      typeof meta.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0
        ? Number(meta.regularMarketDayHigh.toFixed(2))
        : Math.max(price, ...closes);
    const dayLow =
      typeof meta.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0
        ? Number(meta.regularMarketDayLow.toFixed(2))
        : Math.min(price, ...closes);

    const sparkline = closes.length >= 2 ? closes.map((n) => Number(n.toFixed(2))) : [previousClose, price];

    const quote: UpstreamQuote = {
      symbol: displaySymbol,
      name: meta.shortName || meta.longName || displaySymbol,
      exchange: meta.fullExchangeName || meta.exchangeName || 'US',
      currency: meta.currency || 'USD',
      price,
      previousClose,
      change,
      changePercent,
      dayHigh,
      dayLow,
      sparkline,
      marketTime:
        typeof meta.regularMarketTime === 'number' ? meta.regularMarketTime * 1000 : Date.now(),
      source: 'yahoo-delayed',
    };

    quoteCache.set(displaySymbol, {
      value: quote,
      expiresAt: now + CACHE_TTL_MS,
    });
    return quote;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchYahooQuotes(
  rawSymbols: string[],
): Promise<{ quotes: Record<string, UpstreamQuote>; fetchedAt: number }> {
  const uniqueSymbols: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawSymbols) {
    const normalized = normalizeDisplaySymbol(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      uniqueSymbols.push(normalized);
      if (uniqueSymbols.length >= MAX_BATCH_SYMBOLS) {
        break;
      }
    }
  }

  const quotes: Record<string, UpstreamQuote> = {};
  const batchSize = 6;
  for (let i = 0; i < uniqueSymbols.length; i += batchSize) {
    const slice = uniqueSymbols.slice(i, i + batchSize);
    const settled = await Promise.all(slice.map((sym) => fetchSingleYahooQuote(sym)));
    for (const item of settled) {
      if (item) {
        quotes[item.symbol] = item;
      }
    }
  }

  return {
    quotes,
    fetchedAt: Date.now(),
  };
}

interface YahooSearchResponse {
  quotes?: Array<{
    symbol?: string;
    shortname?: string;
    longname?: string;
    exchDisp?: string;
    exchange?: string;
    quoteType?: string;
  }>;
}

const US_EXCHANGES = new Set([
  'NASDAQ',
  'NYSE',
  'NYSE ARCA',
  'NYSE AMERICAN',
  'BATS',
  'NMS',
  'NYQ',
  'NGM',
  'NCM',
  'PCX',
  'ASE',
  'BTS',
]);

export async function searchYahooSymbols(rawQuery: string): Promise<UpstreamSearchItem[]> {
  const query = rawQuery.trim();
  if (!query || !SEARCH_REGEX.test(query)) {
    return [];
  }

  const cacheKey = query.toUpperCase();
  const now = Date.now();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const params = new URLSearchParams({
    q: query,
    quotesCount: '10',
    newsCount: '0',
    listsCount: '0',
  });
  const url = `https://query1.finance.yahoo.com/v1/finance/search?${params.toString()}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; PaperDesk/1.0)',
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as YahooSearchResponse;
    const filtered: UpstreamSearchItem[] = [];
    const seen = new Set<string>();

    for (const item of data.quotes ?? []) {
      const rawSym = item.symbol ?? '';
      const exchange = (item.exchDisp || item.exchange || '').toUpperCase();
      const quoteType = (item.quoteType || '').toUpperCase();

      if (quoteType !== 'EQUITY' && quoteType !== 'ETF') {
        continue;
      }
      if (!US_EXCHANGES.has(exchange)) {
        continue;
      }

      const displaySym = fromYahooSymbol(rawSym);
      if (!SYMBOL_REGEX.test(displaySym) || seen.has(displaySym)) {
        continue;
      }
      seen.add(displaySym);

      filtered.push({
        symbol: displaySym,
        name: item.shortname || item.longname || displaySym,
        exchange: item.exchDisp || item.exchange || 'US',
        type: quoteType,
      });

      if (filtered.length >= 8) {
        break;
      }
    }

    searchCache.set(cacheKey, {
      value: filtered,
      expiresAt: now + CACHE_TTL_MS,
    });
    return filtered;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
