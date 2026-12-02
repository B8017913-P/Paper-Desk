import { fetchYahooQuotes } from '../server/quoteService';

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const symbolsParam = url.searchParams.get('symbols') ?? '';
    const symbols = symbolsParam
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    const payload = await fetchYahooQuotes(symbols);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 's-maxage=30, stale-while-revalidate=60',
      },
    });
  } catch {
    return new Response(
      JSON.stringify({ error: 'Upstream market quote service unavailable' }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
