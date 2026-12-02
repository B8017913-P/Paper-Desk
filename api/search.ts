import { MAX_SEARCH_PARAM_LENGTH, searchMarketSymbols } from '../server/quoteService.js';

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const query = url.searchParams.get('q') ?? '';
    if (query.length > MAX_SEARCH_PARAM_LENGTH) {
      return new Response(JSON.stringify({ error: '搜尋關鍵字過長。', results: [] }), {
        status: 400,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    const results = await searchMarketSymbols(query);

    return new Response(JSON.stringify({ results }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control':
          results.length > 0 ? 's-maxage=60, stale-while-revalidate=120' : 'no-store',
      },
    });
  } catch {
    return new Response(JSON.stringify({ results: [] }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}
