import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import {
  CANONICAL_APP_ORIGIN,
  LEDGER_SCHEMA_VERSION,
  MAX_ACCOUNT_PARAM_LENGTH,
  STORAGE_KEY,
  VALID_ACCOUNT_IDS,
  getAccountBindingDescriptor,
  getAccountsRegistryPayload,
  resolveAccountId,
} from './server/accountRegistry';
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
    if (
      !rawUrl.startsWith('/api/quotes') &&
      !rawUrl.startsWith('/api/search') &&
      !rawUrl.startsWith('/api/accounts')
    ) {
      next();
      return;
    }

    if (req.method !== 'GET') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    try {
      const parsed = new URL(rawUrl, 'http://127.0.0.1');
      if (parsed.pathname === '/api/accounts') {
        const rawAccount = parsed.searchParams.get('account');
        if (rawAccount !== null && rawAccount.trim() !== '') {
          if (rawAccount.length > MAX_ACCOUNT_PARAM_LENGTH) {
            writeJson(res, 400, {
              error: '帳戶參數過長。',
              validAccountIds: VALID_ACCOUNT_IDS,
            });
            return;
          }
          const resolved = resolveAccountId(rawAccount);
          if (!resolved) {
            writeJson(res, 404, {
              error: `找不到帳戶代碼「${rawAccount.trim()}」。`,
              validAccountIds: VALID_ACCOUNT_IDS,
            });
            return;
          }
          writeJson(res, 200, {
            app: 'PaperDesk',
            schemaVersion: LEDGER_SCHEMA_VERSION,
            storageKey: STORAGE_KEY,
            exportFormat: 'paperdesk-account-snapshot',
            resolvedFrom: rawAccount.trim(),
            account: getAccountBindingDescriptor(resolved, CANONICAL_APP_ORIGIN),
          });
          return;
        }
        writeJson(res, 200, getAccountsRegistryPayload(CANONICAL_APP_ORIGIN));
        return;
      }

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
