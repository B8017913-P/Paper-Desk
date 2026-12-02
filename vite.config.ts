import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fetchYahooQuotes, searchYahooSymbols } from './server/quoteService';

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function createMarketApiMiddleware() {
  return async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> => {
    const rawUrl = req.url ?? '';
    if (!rawUrl.startsWith('/api/quotes') && !rawUrl.startsWith('/api/search')) {
      next();
      return;
    }

    if (req.method !== 'GET') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    try {
      const parsed = new URL(rawUrl, 'http://127.0.0.1');
      if (parsed.pathname === '/api/quotes') {
        const symbolsParam = parsed.searchParams.get('symbols') ?? '';
        const symbols = symbolsParam
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
        const result = await fetchYahooQuotes(symbols);
        writeJson(res, 200, result);
        return;
      }

      if (parsed.pathname === '/api/search') {
        const query = parsed.searchParams.get('q') ?? '';
        const results = await searchYahooSymbols(query);
        writeJson(res, 200, { results });
        return;
      }
    } catch {
      writeJson(res, 502, { error: 'Upstream market quote service unavailable' });
      return;
    }

    next();
  };
}

function marketApiPlugin(): Plugin {
  return {
    name: 'paperdesk-market-api',
    configureServer(server) {
      server.middlewares.use(createMarketApiMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createMarketApiMiddleware());
    },
  };
}

export default defineConfig({
  plugins: [react(), marketApiPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
