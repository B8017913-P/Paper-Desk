import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import * as accountsRoute from './api/accounts';
import * as portfolioRoute from './api/portfolio';
import * as quotesRoute from './api/quotes';
import * as resetRoute from './api/reset';
import * as searchRoute from './api/search';
import * as tradeRoute from './api/trade';
import * as watchlistRoute from './api/watchlist';

type RouteModule = {
  GET?: (request: Request) => Promise<Response>;
  POST?: (request: Request) => Promise<Response>;
};

const API_ROUTES: Record<string, RouteModule> = {
  '/api/accounts': accountsRoute,
  '/api/quotes': quotesRoute,
  '/api/search': searchRoute,
  '/api/portfolio': portfolioRoute,
  '/api/trade': tradeRoute,
  '/api/watchlist': watchlistRoute,
  '/api/reset': resetRoute,
};

const MAX_DEV_BODY_BYTES = 1_048_576;

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readNodeBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buf.byteLength;
      if (total > MAX_DEV_BODY_BYTES) {
        reject(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function toWebRequest(req: IncomingMessage, pathnameAndQuery: string): Promise<Request> {
  const host = req.headers.host || '127.0.0.1:5173';
  const url = new URL(pathnameAndQuery, `http://${host}`);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      headers.set(key, value.join(', '));
    } else {
      headers.set(key, value);
    }
  }

  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return new Request(url, { method, headers });
  }

  const bodyBuf = await readNodeBody(req);
  return new Request(url, {
    method,
    headers,
    body: new Uint8Array(bodyBuf),
  });
}

async function sendWebResponse(res: ServerResponse, webRes: Response): Promise<void> {
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const body = Buffer.from(await webRes.arrayBuffer());
  res.end(body);
}

function createPaperDeskApiMiddleware() {
  return async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> => {
    const rawUrl = req.url ?? '';
    if (!rawUrl.startsWith('/api/')) {
      next();
      return;
    }

    const parsed = new URL(rawUrl, 'http://127.0.0.1');
    const route = API_ROUTES[parsed.pathname];
    if (!route) {
      next();
      return;
    }

    const method = (req.method || 'GET').toUpperCase();
    const handler = method === 'GET' ? route.GET : method === 'POST' ? route.POST : undefined;
    if (!handler) {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    try {
      const webReq = await toWebRequest(req, rawUrl);
      const webRes = await handler(webReq);
      await sendWebResponse(res, webRes);
    } catch (error) {
      if (error instanceof Error && error.message === 'BODY_TOO_LARGE') {
        writeJson(res, 413, { error: '請求內容過大。' });
        return;
      }
      writeJson(res, 500, { error: '伺服器內部錯誤。' });
    }
  };
}

function paperDeskApiPlugin(): Plugin {
  return {
    name: 'paperdesk-api',
    configureServer(server) {
      server.middlewares.use(createPaperDeskApiMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createPaperDeskApiMiddleware());
    },
  };
}

export default defineConfig({
  plugins: [react(), paperDeskApiPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
