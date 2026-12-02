import { searchYahooSymbols } from '../server/quoteService';

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const query = url.searchParams.get('q') ?? '';
    const results = await searchYahooSymbols(query);

    return new Response(JSON.stringify({ results }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 's-maxage=60, stale-while-revalidate=120',
      },
    });
  } catch {
    return new Response(
      JSON.stringify({ results: [] }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
