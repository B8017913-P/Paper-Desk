export type UpstreamQuoteSource = 'cnbc-delayed' | 'yahoo-delayed' | 'nasdaq-delayed';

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
  source: UpstreamQuoteSource;
}

export interface UpstreamSearchItem {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

export interface ParsedSymbolsResult {
  ok: true;
  symbols: string[];
}

export interface ParsedSymbolsError {
  ok: false;
  status: 400;
  error: string;
}

export type ParseSymbolsOutcome = ParsedSymbolsResult | ParsedSymbolsError;

export interface QuoteBatchResponse {
  quotes: Record<string, UpstreamQuote>;
  unavailable: string[];
  providers: UpstreamQuoteSource[];
  fetchedAt: number;
  error?: string;
}

export const MAX_BATCH_SYMBOLS = 20;
export const MAX_SYMBOLS_PARAM_LENGTH = 256;
export const MAX_SEARCH_PARAM_LENGTH = 64;

const SYMBOL_REGEX = /^[A-Z]{1,5}([.-][A-Z]{1,2})?$/;
const SEARCH_REGEX = /^[A-Za-z0-9 .&-]{1,32}$/;
const CACHE_TTL_MS = 60_000;
const UPSTREAM_TIMEOUT_MS = 4_500;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const YAHOO_USER_AGENT = 'Mozilla/5.0 (compatible; PaperDesk/1.0)';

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

export function parseSymbolsQueryParam(rawParam: string): ParseSymbolsOutcome {
  if (rawParam.length > MAX_SYMBOLS_PARAM_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: `請求參數過長，每次最多查詢 ${MAX_BATCH_SYMBOLS} 隻美股代號。`,
    };
  }

  const trimmed = rawParam.trim();
  if (!trimmed) {
    return { ok: true, symbols: [] };
  }

  const parts = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (parts.length > MAX_BATCH_SYMBOLS) {
    return {
      ok: false,
      status: 400,
      error: `單次請求超過上限，每次最多查詢 ${MAX_BATCH_SYMBOLS} 隻美股代號。`,
    };
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const normalized = normalizeDisplaySymbol(part);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      unique.push(normalized);
    }
  }

  return { ok: true, symbols: unique };
}

function toYahooSymbol(displaySymbol: string): string {
  return displaySymbol.replace('.', '-');
}

function fromYahooSymbol(yahooSymbol: string): string {
  return yahooSymbol.toUpperCase().replace('-', '.');
}

export function parseNumericString(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = raw.replace(/[$,%\s,]/g, '');
  if (!cleaned) {
    return null;
  }
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function buildIntradaySparkline(
  previousClose: number,
  open: number | null,
  dayLow: number,
  dayHigh: number,
  price: number,
): number[] {
  const openVal = open && open > 0 ? open : previousClose;
  const pts =
    price >= openVal
      ? [previousClose, openVal, dayLow, dayHigh, price]
      : [previousClose, openVal, dayHigh, dayLow, price];
  return pts.map((p) => round2(p));
}

interface CnbcQuoteItem {
  symbol?: string;
  code?: number | string;
  name?: string;
  shortName?: string;
  exchange?: string;
  currencyCode?: string;
  last?: string;
  previous_day_closing?: string;
  open?: string;
  high?: string;
  low?: string;
  change?: string;
  change_pct?: string;
  last_time?: string;
}

interface CnbcBatchResponse {
  FormattedQuoteResult?: {
    FormattedQuote?: CnbcQuoteItem | CnbcQuoteItem[];
  };
}

export function parseCnbcQuoteItem(item: CnbcQuoteItem): UpstreamQuote | null {
  if (String(item.code) !== '0') {
    return null;
  }
  const symbol = normalizeDisplaySymbol(item.symbol ?? '');
  const priceRaw = parseNumericString(item.last);
  if (!symbol || priceRaw === null || priceRaw <= 0) {
    return null;
  }

  const price = round2(priceRaw);
  const prevRaw = parseNumericString(item.previous_day_closing);
  const changeRaw = parseNumericString(item.change);
  const changePctRaw = parseNumericString(item.change_pct);

  const previousClose =
    prevRaw !== null && prevRaw > 0
      ? round2(prevRaw)
      : changeRaw !== null && price - changeRaw > 0
        ? round2(price - changeRaw)
        : price;
  const change = changeRaw !== null ? round2(changeRaw) : round2(price - previousClose);
  const changePercent =
    changePctRaw !== null
      ? round2(changePctRaw)
      : previousClose > 0
        ? round2((change / previousClose) * 100)
        : 0;

  const openRaw = parseNumericString(item.open);
  const highRaw = parseNumericString(item.high);
  const lowRaw = parseNumericString(item.low);
  const dayHigh = highRaw !== null && highRaw > 0 ? round2(highRaw) : Math.max(price, previousClose);
  const dayLow = lowRaw !== null && lowRaw > 0 ? round2(lowRaw) : Math.min(price, previousClose);

  const parsedTime = item.last_time ? Date.parse(item.last_time) : Number.NaN;
  const marketTime = Number.isFinite(parsedTime) ? parsedTime : Date.now();

  return {
    symbol,
    name: item.name || item.shortName || symbol,
    exchange: item.exchange || 'US',
    currency: item.currencyCode || 'USD',
    price,
    previousClose,
    change,
    changePercent,
    dayHigh,
    dayLow,
    sparkline: buildIntradaySparkline(previousClose, openRaw, dayLow, dayHigh, price),
    marketTime,
    source: 'cnbc-delayed',
  };
}

async function fetchCnbcBatchQuotes(
  symbols: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, UpstreamQuote>> {
  if (symbols.length === 0) {
    return {};
  }

  const url = `https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(
    symbols.join('|'),
  )}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      return {};
    }

    const data = (await response.json()) as CnbcBatchResponse;
    const rawList = data.FormattedQuoteResult?.FormattedQuote;
    const items = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
    const results: Record<string, UpstreamQuote> = {};

    for (const item of items) {
      const parsed = parseCnbcQuoteItem(item);
      if (parsed) {
        results[parsed.symbol] = parsed;
      }
    }
    return results;
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export interface YahooChartResponse {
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
        regularMarketChangePercent?: number;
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

export function parseYahooChartResponse(
  displaySymbol: string,
  data: YahooChartResponse,
): UpstreamQuote | null {
  const result = data.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number' || !Number.isFinite(meta.regularMarketPrice) || meta.regularMarketPrice <= 0) {
    return null;
  }

  const closes = (result?.indicators?.quote?.[0]?.close ?? []).filter(
    (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0,
  );

  const price = round2(meta.regularMarketPrice);

  // For range=5d, meta.chartPreviousClose is 5 trading days ago, not yesterday's close.
  // Prefer meta.previousClose when present, otherwise closes[closes.length - 2],
  // otherwise derive from regularMarketChangePercent, and only then fall back to chartPreviousClose.
  let prevCloseRaw: number;
  if (typeof meta.previousClose === 'number' && meta.previousClose > 0) {
    prevCloseRaw = meta.previousClose;
  } else if (closes.length >= 2) {
    prevCloseRaw = closes[closes.length - 2];
  } else if (
    typeof meta.regularMarketChangePercent === 'number' &&
    Number.isFinite(meta.regularMarketChangePercent) &&
    meta.regularMarketChangePercent > -99
  ) {
    prevCloseRaw = price / (1 + meta.regularMarketChangePercent / 100);
  } else if (typeof meta.chartPreviousClose === 'number' && meta.chartPreviousClose > 0) {
    prevCloseRaw = meta.chartPreviousClose;
  } else {
    prevCloseRaw = price;
  }

  const previousClose = round2(prevCloseRaw);
  const change = round2(price - previousClose);
  const changePercent =
    previousClose > 0 ? round2((change / previousClose) * 100) : 0;

  const dayHigh =
    typeof meta.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0
      ? round2(meta.regularMarketDayHigh)
      : Math.max(price, ...closes);
  const dayLow =
    typeof meta.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0
      ? round2(meta.regularMarketDayLow)
      : Math.min(price, ...closes);

  const sparkline = closes.length >= 2 ? closes.map((n) => round2(n)) : [previousClose, price];

  return {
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
}

async function fetchSingleYahooQuote(
  displaySymbol: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamQuote | null> {
  const yahooSymbol = toYahooSymbol(displaySymbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol,
  )}?interval=1d&range=5d`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': YAHOO_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as YahooChartResponse;
    return parseYahooChartResponse(displaySymbol, data);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface NasdaqQuoteResponse {
  data?: {
    symbol?: string;
    companyName?: string;
    exchange?: string;
    primaryData?: {
      lastSalePrice?: string;
      netChange?: string;
      percentageChange?: string;
    };
  };
  status?: {
    rCode?: number;
  };
}

async function fetchSingleNasdaqQuote(
  displaySymbol: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamQuote | null> {
  for (const assetClass of ['stocks', 'etf'] as const) {
    const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(
      displaySymbol,
    )}/info?assetclass=${assetClass}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
        },
      });
      if (!response.ok) {
        continue;
      }

      const payload = (await response.json()) as NasdaqQuoteResponse;
      if (payload.status?.rCode !== 200 || !payload.data?.primaryData) {
        continue;
      }

      const priceRaw = parseNumericString(payload.data.primaryData.lastSalePrice);
      if (priceRaw === null || priceRaw <= 0) {
        continue;
      }

      const price = round2(priceRaw);
      const changeRaw = parseNumericString(payload.data.primaryData.netChange) ?? 0;
      const change = round2(changeRaw);
      const previousClose = price - change > 0 ? round2(price - change) : price;
      const changePctRaw = parseNumericString(payload.data.primaryData.percentageChange);
      const changePercent =
        changePctRaw !== null
          ? round2(changePctRaw)
          : previousClose > 0
            ? round2((change / previousClose) * 100)
            : 0;

      return {
        symbol: displaySymbol,
        name: payload.data.companyName || displaySymbol,
        exchange: payload.data.exchange || 'US',
        currency: 'USD',
        price,
        previousClose,
        change,
        changePercent,
        dayHigh: Math.max(price, previousClose),
        dayLow: Math.min(price, previousClose),
        sparkline: [previousClose, price],
        marketTime: Date.now(),
        source: 'nasdaq-delayed',
      };
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function fetchMarketQuotes(
  rawSymbols: string[],
  options?: { fetchImpl?: typeof fetch; bypassCache?: boolean },
): Promise<QuoteBatchResponse> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const bypassCache = options?.bypassCache ?? false;
  const now = Date.now();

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
  const missing: string[] = [];

  for (const sym of uniqueSymbols) {
    if (!bypassCache) {
      const cached = quoteCache.get(sym);
      if (cached && cached.expiresAt > now) {
        quotes[sym] = cached.value;
        continue;
      }
    }
    missing.push(sym);
  }

  // 1. Primary: CNBC single-request batch quote (fast, accurate, resilient on hosted cloud egress)
  if (missing.length > 0) {
    const cnbcQuotes = await fetchCnbcBatchQuotes(missing, fetchImpl);
    for (const [sym, quote] of Object.entries(cnbcQuotes)) {
      quotes[sym] = quote;
      if (!bypassCache) {
        quoteCache.set(sym, { value: quote, expiresAt: now + CACHE_TTL_MS });
      }
    }
  }

  // 2. Fallback: Yahoo Finance v8 chart for any symbols CNBC did not return
  const stillMissingAfterCnbc = missing.filter((sym) => !quotes[sym]);
  if (stillMissingAfterCnbc.length > 0) {
    const batchSize = 5;
    for (let i = 0; i < stillMissingAfterCnbc.length; i += batchSize) {
      const slice = stillMissingAfterCnbc.slice(i, i + batchSize);
      const settled = await Promise.all(
        slice.map((sym) => fetchSingleYahooQuote(sym, fetchImpl)),
      );
      for (const item of settled) {
        if (item) {
          quotes[item.symbol] = item;
          if (!bypassCache) {
            quoteCache.set(item.symbol, { value: item, expiresAt: now + CACHE_TTL_MS });
          }
        }
      }
    }
  }

  // 3. Secondary fallback: Nasdaq public quote API for any remaining symbols
  const stillMissingAfterYahoo = missing.filter((sym) => !quotes[sym]);
  if (stillMissingAfterYahoo.length > 0) {
    const batchSize = 4;
    for (let i = 0; i < stillMissingAfterYahoo.length; i += batchSize) {
      const slice = stillMissingAfterYahoo.slice(i, i + batchSize);
      const settled = await Promise.all(
        slice.map((sym) => fetchSingleNasdaqQuote(sym, fetchImpl)),
      );
      for (const item of settled) {
        if (item) {
          quotes[item.symbol] = item;
          if (!bypassCache) {
            quoteCache.set(item.symbol, { value: item, expiresAt: now + CACHE_TTL_MS });
          }
        }
      }
    }
  }

  const unavailable = uniqueSymbols.filter((sym) => !quotes[sym]);
  const providerSet = new Set<UpstreamQuoteSource>();
  for (const q of Object.values(quotes)) {
    providerSet.add(q.source);
  }

  return {
    quotes,
    unavailable,
    providers: Array.from(providerSet),
    fetchedAt: Date.now(),
    ...(uniqueSymbols.length > 0 && Object.keys(quotes).length === 0
      ? { error: '報價暫時不可用，上游市場數據源暫無回應。' }
      : {}),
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

interface CnbcLookupItem {
  symbolName?: string;
  companyName?: string;
  exchangeName?: string;
  countryCode?: string;
  issueType?: string;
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

async function searchCnbcSymbols(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamSearchItem[]> {
  const params = new URLSearchParams({
    prefix: query,
    output: 'json',
  });
  const url = `https://symlookup.cnbc.com/symlookup.do?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as CnbcLookupItem[];
    if (!Array.isArray(data)) {
      return [];
    }

    const filtered: UpstreamSearchItem[] = [];
    const seen = new Set<string>();
    for (const item of data) {
      if (item.countryCode !== 'US') {
        continue;
      }
      const displaySym = normalizeDisplaySymbol(item.symbolName ?? '');
      if (!displaySym || seen.has(displaySym)) {
        continue;
      }
      seen.add(displaySym);
      filtered.push({
        symbol: displaySym,
        name: item.companyName || displaySym,
        exchange: item.exchangeName || 'US',
        type: item.issueType || 'EQUITY',
      });
      if (filtered.length >= 8) {
        break;
      }
    }
    return filtered;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchMarketSymbols(
  rawQuery: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamSearchItem[]> {
  if (rawQuery.length > MAX_SEARCH_PARAM_LENGTH) {
    return [];
  }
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

  // Try CNBC symbol lookup first (fast & not rate-limited on cloud IPs), fallback to Yahoo search
  const cnbcResults = await searchCnbcSymbols(query, fetchImpl);
  if (cnbcResults.length > 0) {
    searchCache.set(cacheKey, { value: cnbcResults, expiresAt: now + CACHE_TTL_MS });
    return cnbcResults;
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
    const response = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': YAHOO_USER_AGENT,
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
