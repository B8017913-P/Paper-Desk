import { describe, expect, it } from 'vitest';
import { GET as getQuotesHandler } from '../api/quotes';
import { GET as getSearchHandler } from '../api/search';
import {
  MAX_BATCH_SYMBOLS,
  MAX_SYMBOLS_PARAM_LENGTH,
  fetchMarketQuotes,
  parseCnbcQuoteItem,
  parseSymbolsQueryParam,
  parseYahooChartResponse,
} from '../server/quoteService';

describe('quoteService validation & multi-source parsing', () => {
  it('caps raw query length and batch symbol count to prevent resource exhaustion', () => {
    const tooLong = 'AAPL,'.repeat(Math.ceil((MAX_SYMBOLS_PARAM_LENGTH + 10) / 5));
    const longRes = parseSymbolsQueryParam(tooLong);
    expect(longRes.ok).toBe(false);
    if (!longRes.ok) {
      expect(longRes.status).toBe(400);
    }

    const tooMany = Array.from({ length: MAX_BATCH_SYMBOLS + 1 }, (_, i) => `SYM${String.fromCharCode(65 + (i % 26))}`).join(',');
    const manyRes = parseSymbolsQueryParam(tooMany);
    expect(manyRes.ok).toBe(false);
    if (!manyRes.ok) {
      expect(manyRes.status).toBe(400);
    }

    const okRes = parseSymbolsQueryParam('aapl, brk-b, AAPL, INVALID$$$, MSFT');
    expect(okRes).toEqual({
      ok: true,
      symbols: ['AAPL', 'BRK.B', 'MSFT'],
    });
  });

  it('parses CNBC comma-formatted prices and negative changes accurately', () => {
    const cost = parseCnbcQuoteItem({
      symbol: 'COST',
      code: 0,
      name: 'Costco Wholesale Corp',
      exchange: 'NASDAQ',
      currencyCode: 'USD',
      last: '1,077.06',
      previous_day_closing: '1,079.73',
      open: '1,075.50',
      high: '1,082.00',
      low: '1,071.22',
      change: '-2.67',
      change_pct: '-0.25%',
      last_time: '2026-12-01T16:00:00.000-0500',
    });

    expect(cost).not.toBeNull();
    expect(cost?.price).toBe(1077.06);
    expect(cost?.previousClose).toBe(1079.73);
    expect(cost?.change).toBe(-2.67);
    expect(cost?.changePercent).toBe(-0.25);
    expect(cost?.source).toBe('cnbc-delayed');

    const bad = parseCnbcQuoteItem({ symbol: 'NOPE', code: 1 });
    expect(bad).toBeNull();
  });

  it('uses yesterday close instead of 5-day-old chartPreviousClose in Yahoo 5d chart responses', () => {
    const aapl = parseYahooChartResponse('AAPL', {
      chart: {
        result: [
          {
            meta: {
              symbol: 'AAPL',
              shortName: 'Apple Inc.',
              fullExchangeName: 'NasdaqGS',
              currency: 'USD',
              regularMarketPrice: 351.19,
              regularMarketChangePercent: -0.794,
              chartPreviousClose: 349.08,
              regularMarketDayHigh: 351.72,
              regularMarketDayLow: 348.45,
              regularMarketTime: 1796158801,
            },
            indicators: {
              quote: [
                {
                  close: [354.07, 355.58, 358.54, 354.0, 351.19],
                },
              ],
            },
          },
        ],
      },
    });

    expect(aapl).not.toBeNull();
    expect(aapl?.price).toBe(351.19);
    expect(aapl?.previousClose).toBe(354);
    expect(aapl?.change).toBe(-2.81);
    expect(aapl?.changePercent).toBe(-0.79);
    expect(aapl?.source).toBe('yahoo-delayed');
  });

  it('falls back from CNBC to Yahoo when CNBC fails, and reports unavailable (never fake prices) when all upstreams fail', async () => {
    const fallbackFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('quote.cnbc.com')) {
        return new Response('rate limited', { status: 503 });
      }
      if (url.includes('query1.finance.yahoo.com')) {
        return new Response(
          JSON.stringify({
            chart: {
              result: [
                {
                  meta: {
                    symbol: 'AAPL',
                    shortName: 'Apple Inc.',
                    fullExchangeName: 'NasdaqGS',
                    currency: 'USD',
                    regularMarketPrice: 351.19,
                    regularMarketDayHigh: 351.72,
                    regularMarketDayLow: 348.45,
                    regularMarketTime: 1796158801,
                  },
                  indicators: {
                    quote: [{ close: [354.0, 351.19] }],
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('unavailable', { status: 503 });
    };

    const recovered = await fetchMarketQuotes(['AAPL'], {
      fetchImpl: fallbackFetch,
      bypassCache: true,
    });
    expect(recovered.quotes.AAPL?.price).toBe(351.19);
    expect(recovered.quotes.AAPL?.source).toBe('yahoo-delayed');
    expect(recovered.unavailable).toEqual([]);

    const allFailFetch: typeof fetch = async () => new Response('down', { status: 503 });
    const failed = await fetchMarketQuotes(['AAPL'], {
      fetchImpl: allFailFetch,
      bypassCache: true,
    });
    expect(Object.keys(failed.quotes)).toHaveLength(0);
    expect(failed.unavailable).toEqual(['AAPL']);
    expect(failed.error).toContain('報價暫時不可用');
  });

  it('enforces batch size and query length limits directly in serverless API handlers', async () => {
    const twentyOne = Array.from({ length: 21 }, (_, i) => `S${String.fromCharCode(65 + i)}`).join(',');
    const resTooMany = await getQuotesHandler(
      new Request(`https://example.com/api/quotes?symbols=${encodeURIComponent(twentyOne)}`),
    );
    expect(resTooMany.status).toBe(400);
    expect(resTooMany.headers.get('Cache-Control')).toBe('no-store');

    const resTooLongSearch = await getSearchHandler(
      new Request(`https://example.com/api/search?q=${'A'.repeat(100)}`),
    );
    expect(resTooLongSearch.status).toBe(400);
    expect(resTooLongSearch.headers.get('Cache-Control')).toBe('no-store');
  });
});
