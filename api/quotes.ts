import { fetchMarketQuotes, parseSymbolsQueryParam } from '../server/quoteService.js';

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const symbolsParam = url.searchParams.get('symbols') ?? '';
    const parsed = parseSymbolsQueryParam(symbolsParam);

    if (!parsed.ok) {
      return new Response(JSON.stringify({ error: parsed.error }), {
        status: parsed.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (parsed.symbols.length === 0) {
      return new Response(
        JSON.stringify({
          quotes: {},
          unavailable: [],
          providers: [],
          fetchedAt: Date.now(),
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        },
      );
    }

    const payload = await fetchMarketQuotes(parsed.symbols);
    const hasLiveQuotes = Object.keys(payload.quotes).length > 0;

    return new Response(JSON.stringify(payload), {
      status: hasLiveQuotes ? 200 : 503,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': hasLiveQuotes
          ? 's-maxage=30, stale-while-revalidate=60'
          : 'no-store',
      },
    });
  } catch {
    return new Response(
      JSON.stringify({
        quotes: {},
        unavailable: [],
        providers: [],
        fetchedAt: Date.now(),
        error: '報價暫時不可用，上游市場數據源暫無回應。',
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
