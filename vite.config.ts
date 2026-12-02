import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import {
  MAX_SEARCH_PARAM_LENGTH,
  fetchMarketQuotes,
  parseSymbolsQueryParam,
  searchMarketSymbols,
} from './server/quoteService';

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
        const checked = parseSymbolsQueryParam(symbolsParam);
        if (!checked.ok) {
          writeJson(res, checked.status, { error: checked.error });
          return;
        }
        if (checked.symbols.length === 0) {
          writeJson(res, 200, {
            quotes: {},
            unavailable: [],
            providers: [],
            fetchedAt: Date.now(),
          });
          return;
        }

        const result = await fetchMarketQuotes(checked.symbols);
        const hasLiveQuotes = Object.keys(result.quotes).length > 0;
        writeJson(res, hasLiveQuotes ? 200 : 503, result);
        return;
      }

      if (parsed.pathname === '/api/search') {
        const query = parsed.searchParams.get('q') ?? '';
        if (query.length > MAX_SEARCH_PARAM_LENGTH) {
          writeJson(res, 400, { error: '搜尋關鍵字過長。', results: [] });
          return;
        }
        const results = await searchMarketSymbols(query);
        writeJson(res, 200, { results });
        return;
      }
    } catch {
      writeJson(res, 503, {
        quotes: {},
        unavailable: [],
        providers: [],
        fetchedAt: Date.now(),
        error: '報價暫時不可用，上游市場數據源暫無回應。',
      });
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
