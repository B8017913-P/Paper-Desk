import {
  STOCK_CATALOG_MAP,
  US_STOCK_CATALOG,
  buildDeterministicMockQuote,
} from '../data/symbols';
import type { QuoteSource, SearchSuggestion, StockQuote } from '../types/trading';

interface QuotesApiResponse {
  quotes?: Record<string, StockQuote>;
  fetchedAt?: number;
}

interface SearchApiResponse {
  results?: SearchSuggestion[];
}

export interface QuoteBatchResult {
  quotes: Record<string, StockQuote>;
  source: QuoteSource;
  fetchedAt: number;
}

export function getInitialMockQuotes(symbols: string[]): Record<string, StockQuote> {
  const result: Record<string, StockQuote> = {};
  for (const sym of symbols) {
    const clean = sym.trim().toUpperCase().replace('-', '.');
    if (clean) {
      result[clean] = buildDeterministicMockQuote(clean);
    }
  }
  return result;
}

export async function fetchQuotesWithFallback(rawSymbols: string[]): Promise<QuoteBatchResult> {
  const uniqueSymbols = Array.from(
    new Set(
      rawSymbols
        .map((s) => s.trim().toUpperCase().replace('-', '.'))
        .filter((s) => /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/.test(s)),
    ),
  );

  const fallbackQuotes = getInitialMockQuotes(uniqueSymbols);
  if (uniqueSymbols.length === 0) {
    return { quotes: {}, source: 'mock-deterministic', fetchedAt: Date.now() };
  }

  const chunks: string[][] = [];
  for (let i = 0; i < uniqueSymbols.length; i += 18) {
    chunks.push(uniqueSymbols.slice(i, i + 18));
  }

  let liveCount = 0;
  const merged: Record<string, StockQuote> = { ...fallbackQuotes };

  await Promise.all(
    chunks.map(async (chunk) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const params = new URLSearchParams({ symbols: chunk.join(',') });
        const response = await fetch(`/api/quotes?${params.toString()}`, {
          method: 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) {
          return;
        }
        const data = (await response.json()) as QuotesApiResponse;
        if (!data.quotes) {
          return;
        }

        for (const [sym, quote] of Object.entries(data.quotes)) {
          if (quote && typeof quote.price === 'number' && quote.price > 0) {
            const meta = STOCK_CATALOG_MAP[sym];
            merged[sym] = {
              ...quote,
              zhName: meta?.zhName,
              source: 'yahoo-delayed',
            };
            liveCount += 1;
          }
        }
      } catch {
        // Offline or static-only host; deterministic mock quotes remain active.
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  return {
    quotes: merged,
    source: liveCount > 0 ? 'yahoo-delayed' : 'mock-deterministic',
    fetchedAt: Date.now(),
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
