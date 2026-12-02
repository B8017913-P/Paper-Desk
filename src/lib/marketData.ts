import { STOCK_CATALOG_MAP, US_STOCK_CATALOG } from '../data/symbols';
import type { QuoteSource, SearchSuggestion, StockQuote } from '../types/trading';

interface QuotesApiResponse {
  quotes?: Record<string, StockQuote>;
  unavailable?: string[];
  providers?: QuoteSource[];
  fetchedAt?: number;
  error?: string;
}

interface SearchApiResponse {
  results?: SearchSuggestion[];
}

export interface QuoteBatchResult {
  quotes: Record<string, StockQuote>;
  unavailable: string[];
  status: 'live' | 'partial' | 'unavailable';
  fetchedAt: number;
  error?: string;
}

const CLIENT_BATCH_SIZE = 20;
const CLIENT_TIMEOUT_MS = 10_000;

function isValidQuoteSource(value: unknown): value is QuoteSource {
  return (
    value === 'cnbc-delayed' ||
    value === 'yahoo-delayed' ||
    value === 'nasdaq-delayed'
  );
}

export function formatQuoteSourceLabel(source: string): string {
  if (source === 'cnbc-delayed') return '延遲報價 · CNBC';
  if (source === 'yahoo-delayed') return '延遲報價 · Yahoo';
  if (source === 'nasdaq-delayed') return '延遲報價 · Nasdaq';
  if (source === 'mock-deterministic') return '舊版模擬報價';
  return '延遲報價';
}

export async function fetchLiveQuotes(rawSymbols: string[]): Promise<QuoteBatchResult> {
  const uniqueSymbols = Array.from(
    new Set(
      rawSymbols
        .map((s) => s.trim().toUpperCase().replace('-', '.'))
        .filter((s) => /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/.test(s)),
    ),
  );

  if (uniqueSymbols.length === 0) {
    return {
      quotes: {},
      unavailable: [],
      status: 'live',
      fetchedAt: Date.now(),
    };
  }

  const chunks: string[][] = [];
  for (let i = 0; i < uniqueSymbols.length; i += CLIENT_BATCH_SIZE) {
    chunks.push(uniqueSymbols.slice(i, i + CLIENT_BATCH_SIZE));
  }

  const liveQuotes: Record<string, StockQuote> = {};
  let lastError: string | undefined;

  await Promise.all(
    chunks.map(async (chunk) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);
      try {
        const params = new URLSearchParams({ symbols: chunk.join(',') });
        const response = await fetch(`/api/quotes?${params.toString()}`, {
          method: 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });

        let data: QuotesApiResponse | null = null;
        try {
          data = (await response.json()) as QuotesApiResponse;
        } catch {
          data = null;
        }

        if (!response.ok) {
          lastError = data?.error || `報價服務回應異常（HTTP ${response.status}）`;
          return;
        }
        if (!data?.quotes || typeof data.quotes !== 'object') {
          lastError = data?.error || '報價暫時不可用，伺服器回傳格式異常。';
          return;
        }

        for (const [sym, quote] of Object.entries(data.quotes)) {
          if (
            quote &&
            typeof quote.price === 'number' &&
            Number.isFinite(quote.price) &&
            quote.price > 0
          ) {
            const meta = STOCK_CATALOG_MAP[sym];
            liveQuotes[sym] = {
              ...quote,
              zhName: meta?.zhName,
              source: isValidQuoteSource(quote.source) ? quote.source : 'yahoo-delayed',
            };
          }
        }

        if (data.error) {
          lastError = data.error;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          lastError = '報價請求逾時，請稍後重試。';
        } else {
          lastError = '無法連線至報價服務，報價暫時不可用。';
        }
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  const unavailable = uniqueSymbols.filter((sym) => !liveQuotes[sym]);
  const liveCount = Object.keys(liveQuotes).length;

  let status: QuoteBatchResult['status'];
  if (liveCount === 0) {
    status = 'unavailable';
  } else if (unavailable.length > 0) {
    status = 'partial';
  } else {
    status = 'live';
  }

  return {
    quotes: liveQuotes,
    unavailable,
    status,
    fetchedAt: Date.now(),
    error:
      status === 'unavailable'
        ? lastError ?? '報價暫時不可用，上游市場數據源暫無回應。'
        : status === 'partial'
          ? `部分代號報價暫時不可用：${unavailable.slice(0, 5).join(', ')}${unavailable.length > 5 ? '…' : ''}`
          : undefined,
  };
}

export function searchLocalCatalog(rawQuery: string): SearchSuggestion[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return US_STOCK_CATALOG.slice(0, 8).map((item) => ({
      symbol: item.symbol,
      name: item.name,
      zhName: item.zhName,
      exchange: item.exchange,
      type: 'EQUITY',
    }));
  }

  const scored: Array<{ item: SearchSuggestion; rank: number }> = [];
  for (const stock of US_STOCK_CATALOG) {
    const symLower = stock.symbol.toLowerCase();
    const nameLower = stock.name.toLowerCase();
    const zhLower = stock.zhName.toLowerCase();
    const sectorLower = stock.sector.toLowerCase();

    let rank = 99;
    if (symLower === q) rank = 0;
    else if (symLower.startsWith(q)) rank = 1;
    else if (zhLower.includes(q)) rank = 2;
    else if (nameLower.includes(q)) rank = 3;
    else if (sectorLower.includes(q)) rank = 4;

    if (rank < 99) {
      scored.push({
        rank,
        item: {
          symbol: stock.symbol,
          name: stock.name,
          zhName: stock.zhName,
          exchange: stock.exchange,
          type: 'EQUITY',
        },
      });
    }
  }

  return scored
    .sort((a, b) => a.rank - b.rank || a.item.symbol.localeCompare(b.item.symbol))
    .slice(0, 8)
    .map((entry) => entry.item);
}

export async function searchSymbolsHybrid(rawQuery: string): Promise<SearchSuggestion[]> {
  const local = searchLocalCatalog(rawQuery);
  const query = rawQuery.trim();
  if (query.length < 1) {
    return local;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const params = new URLSearchParams({ q: query });
    const response = await fetch(`/api/search?${params.toString()}`, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return local;
    }
    const data = (await response.json()) as SearchApiResponse;
    const remote = Array.isArray(data.results) ? data.results : [];

    const seen = new Set(local.map((item) => item.symbol));
    const combined = [...local];
    for (const item of remote) {
      if (!seen.has(item.symbol)) {
        seen.add(item.symbol);
        const catalog = STOCK_CATALOG_MAP[item.symbol];
        combined.push({
          ...item,
          zhName: catalog?.zhName,
        });
      }
      if (combined.length >= 10) {
        break;
      }
    }
    return combined;
  } catch {
    return local;
  } finally {
    clearTimeout(timer);
  }
}
