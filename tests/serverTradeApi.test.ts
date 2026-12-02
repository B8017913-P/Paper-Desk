import { beforeEach, describe, expect, it } from 'vitest';
import { handlePortfolioGet, handlePortfolioPost } from '../api/portfolio';
import { handleResetPost } from '../api/reset';
import { handleTradePost } from '../api/trade';
import { handleWatchlistPost } from '../api/watchlist';
import { resetLocalDbForTests } from '../server/db';
import type { QuoteBatchResponse, UpstreamQuote } from '../server/quoteService';

const TEST_ENV: Record<string, string> = {
  PAPERDESK_TOKEN_DUAN: 'tok-duan-test-secret-01',
  PAPERDESK_TOKEN_THIEL: 'tok-thiel-test-secret-02',
  PAPERDESK_TOKEN_BUFFETT: 'tok-buffett-test-secret-03',
  PAPERDESK_TOKEN_PELOSI: 'tok-pelosi-test-secret-04',
  PAPERDESK_ADMIN_TOKEN: 'tok-admin-test-secret-99',
};

function makeQuote(symbol: string, price: number): UpstreamQuote {
  return {
    symbol,
    name: `${symbol} Corp.`,
    exchange: 'NASDAQ',
    currency: 'USD',
    price,
    previousClose: price,
    change: 0,
    changePercent: 0,
    dayHigh: price,
    dayLow: price,
    sparkline: [price, price],
    marketTime: 1_733_000_000_000,
    source: 'cnbc-delayed',
  };
}

function createFakeQuoteFetcher(priceMap: Record<string, number>) {
  return async (symbols: string[]): Promise<QuoteBatchResponse> => {
    const quotes: Record<string, UpstreamQuote> = {};
    const unavailable: string[] = [];
    for (const sym of symbols) {
      if (priceMap[sym] !== undefined) {
        quotes[sym] = makeQuote(sym, priceMap[sym]);
      } else {
        unavailable.push(sym);
      }
    }
    return {
      quotes,
      unavailable,
      providers: Object.keys(quotes).length > 0 ? ['cnbc-delayed'] : [],
      fetchedAt: 1_733_000_000_000,
    };
  };
}

describe('PaperDesk server-side ledger & authenticated trade API', () => {
  beforeEach(async () => {
    await resetLocalDbForTests();
  });

  it('rejects unauthenticated requests, invalid tokens, and CSRF-missing browser mutations', async () => {
    // No credentials and Cursor identity disabled (simulates public app without token)
    const unauth = await handlePortfolioGet(
      new Request('https://paper-desk-0440.apps.grok.bot/api/portfolio?account=duan'),
      { env: TEST_ENV, allowCursorIdentity: false },
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('Cache-Control')).toBe('private, no-store');

    // Invalid Bearer token rejected even when dev viewer exists
    const badBearer = await handlePortfolioGet(
      new Request('https://paper-desk-0440.apps.grok.bot/api/portfolio?account=duan', {
        headers: { Authorization: 'Bearer wrong-token' },
      }),
      { env: TEST_ENV, allowCursorIdentity: true },
    );
    expect(badBearer.status).toBe(401);

    // Invalid X-PaperDesk-Token rejected immediately
    const badCustom = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': 'wrong-token',
        },
        body: JSON.stringify({ account: 'duan', side: 'BUY', symbol: 'AAPL', shares: 1 }),
      }),
      { env: TEST_ENV, allowCursorIdentity: true, quoteFetcher: createFakeQuoteFetcher({ AAPL: 200 }) },
    );
    expect(badCustom.status).toBe(401);

    // Browser session mutation without X-PaperDesk-Client header is blocked as CSRF (403)
    const missingCsrf = await handleTradePost(
      new Request('http://127.0.0.1:5173/api/trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: 'duan', side: 'BUY', symbol: 'AAPL', shares: 1 }),
      }),
      { env: TEST_ENV, allowCursorIdentity: true, quoteFetcher: createFakeQuoteFetcher({ AAPL: 200 }) },
    );
    expect(missingCsrf.status).toBe(403);

    // Browser session mutation WITH X-PaperDesk-Client: web-ui and same origin succeeds
    const validUiTrade = await handleTradePost(
      new Request('http://127.0.0.1:5173/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Client': 'web-ui',
          Origin: 'http://127.0.0.1:5173',
        },
        body: JSON.stringify({ account: 'duan', side: 'BUY', symbol: 'AAPL', shares: 1 }),
      }),
      { env: TEST_ENV, allowCursorIdentity: true, quoteFetcher: createFakeQuoteFetcher({ AAPL: 200 }) },
    );
    expect(validUiTrade.status).toBe(200);
  });

  it('strictly isolates per-account agent tokens so agents cannot read or trade other accounts', async () => {
    const quoteFetcher = createFakeQuoteFetcher({ AAPL: 250, PLTR: 50 });

    // duan token defaults to duan when account param is omitted
    const duanDefault = await handlePortfolioGet(
      new Request('https://paper-desk-0440.apps.grok.bot/api/portfolio', {
        headers: { Authorization: `Bearer ${TEST_ENV.PAPERDESK_TOKEN_DUAN}` },
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher },
    );
    expect(duanDefault.status).toBe(200);
    const duanBody = (await duanDefault.json()) as {
      accountId: string;
      account: { cash: number; startingCash: number };
      scope: string;
      boundAccountId: string;
    };
    expect(duanBody.accountId).toBe('duan');
    expect(duanBody.scope).toBe('account');
    expect(duanBody.boundAccountId).toBe('duan');
    expect(duanBody.account.startingCash).toBe(3_000);
    expect(duanBody.account.cash).toBe(3_000);

    // duan token cannot read buffett or all
    const crossRead = await handlePortfolioGet(
      new Request('https://paper-desk-0440.apps.grok.bot/api/portfolio?account=buffett', {
        headers: { 'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN },
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher },
    );
    expect(crossRead.status).toBe(403);

    const allRead = await handlePortfolioGet(
      new Request('https://paper-desk-0440.apps.grok.bot/api/portfolio?account=all', {
        headers: { 'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN },
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher },
    );
    expect(allRead.status).toBe(403);

    // duan token cannot trade on thiel (even via alias "til"), watchlist on pelosi, or reset buffett
    const crossTrade = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ account: 'til', side: 'BUY', symbol: 'PLTR', shares: 2 }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher },
    );
    expect(crossTrade.status).toBe(403);

    const crossWatchlist = await handleWatchlistPost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/watchlist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ account: 'pelosi', action: 'add', symbol: 'PLTR' }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false },
    );
    expect(crossWatchlist.status).toBe(403);

    const crossReset = await handleResetPost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ account: 'buffett', confirm: true }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false },
    );
    expect(crossReset.status).toBe(403);

    // thiel token works via alias "til" and only modifies thiel
    const thielBuy = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_THIEL,
        },
        body: JSON.stringify({ account: 'til', side: 'BUY', symbol: 'PLTR', shares: 10 }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher },
    );
    expect(thielBuy.status).toBe(200);
    const thielBody = (await thielBuy.json()) as {
      accountId: string;
      account: { cash: number; positions: Record<string, { shares: number }> };
    };
    expect(thielBody.accountId).toBe('thiel');
    expect(thielBody.account.cash).toBe(2_500);
    expect(thielBody.account.positions.PLTR.shares).toBe(10);

    // Verify via admin token that duan, buffett, pelosi remain untouched at $3,000
    const adminAll = await handlePortfolioGet(
      new Request('https://paper-desk-0440.apps.grok.bot/api/portfolio?account=all', {
        headers: { Authorization: `Bearer ${TEST_ENV.PAPERDESK_ADMIN_TOKEN}` },
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher },
    );
    expect(adminAll.status).toBe(200);
    const allData = (await adminAll.json()) as {
      accounts: Record<string, { cash: number }>;
    };
    expect(allData.accounts.duan.cash).toBe(3_000);
    expect(allData.accounts.thiel.cash).toBe(2_500);
    expect(allData.accounts.buffett.cash).toBe(3_000);
    expect(allData.accounts.pelosi.cash).toBe(3_000);
  });

  it('persists buys, amountUsd sizing, idempotent clientOrderId replays, sells with realized P/L, and resets', async () => {
    // 1. duan buys 4 AAPL @ $250 = $1,000 with clientOrderId + rationale note
    const buy1 = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({
          side: 'BUY',
          symbol: 'AAPL',
          shares: 4,
          note: '商業模式清晰，建立首筆底倉',
          clientOrderId: 'duan-order-001',
        }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher: createFakeQuoteFetcher({ AAPL: 250 }) },
    );
    expect(buy1.status).toBe(200);
    const buy1Json = (await buy1.json()) as {
      ok: boolean;
      idempotentReplay: boolean;
      fill: { id: string; note?: string; actor?: string; total: number };
      account: { cash: number; positions: Record<string, { shares: number; avgCost: number }> };
    };
    expect(buy1Json.ok).toBe(true);
    expect(buy1Json.idempotentReplay).toBe(false);
    expect(buy1Json.fill.total).toBe(1_000);
    expect(buy1Json.fill.note).toBe('商業模式清晰，建立首筆底倉');
    expect(buy1Json.fill.actor).toBe('agent:duan');
    expect(buy1Json.account.cash).toBe(2_000);
    expect(buy1Json.account.positions.AAPL.shares).toBe(4);
    expect(buy1Json.account.positions.AAPL.avgCost).toBe(250);

    // 2. Idempotent replay with same clientOrderId does NOT double-buy
    const replay = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({
          side: 'BUY',
          symbol: 'AAPL',
          shares: 4,
          clientOrderId: 'duan-order-001',
        }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher: createFakeQuoteFetcher({ AAPL: 250 }) },
    );
    expect(replay.status).toBe(200);
    const replayJson = (await replay.json()) as {
      idempotentReplay: boolean;
      fill: { id: string };
      account: { cash: number; positions: Record<string, { shares: number }> };
    };
    expect(replayJson.idempotentReplay).toBe(true);
    expect(replayJson.fill.id).toBe(buy1Json.fill.id);
    expect(replayJson.account.cash).toBe(2_000);
    expect(replayJson.account.positions.AAPL.shares).toBe(4);

    // 3. Buy by amountUsd ($600 @ $300 = 2 shares -> total 6 shares, avgCost = (1000+600)/6 = 266.67, cash = 1400)
    const buy2 = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({
          account: 'duan',
          side: 'BUY',
          symbol: 'AAPL',
          amountUsd: 600,
        }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher: createFakeQuoteFetcher({ AAPL: 300 }) },
    );
    expect(buy2.status).toBe(200);
    const buy2Json = (await buy2.json()) as {
      account: { cash: number; positions: Record<string, { shares: number; avgCost: number }> };
    };
    expect(buy2Json.account.cash).toBe(1_400);
    expect(buy2Json.account.positions.AAPL.shares).toBe(6);
    expect(buy2Json.account.positions.AAPL.avgCost).toBe(266.67);

    // 4. Rejects overspending (400) and unavailable quotes (503)
    const tooMuch = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ side: 'BUY', symbol: 'AAPL', shares: 10 }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher: createFakeQuoteFetcher({ AAPL: 300 }) },
    );
    expect(tooMuch.status).toBe(400);

    const noQuote = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ side: 'BUY', symbol: 'ZZZZZ', shares: 1 }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher: createFakeQuoteFetcher({}) },
    );
    expect(noQuote.status).toBe(503);

    // 5. Sell all AAPL @ $350 -> proceeds $2,100, cash $3,500, realized P/L = (350 - 266.67) * 6 = +499.98
    const sellAll = await handleTradePost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/trade', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ side: 'SELL', symbol: 'AAPL', sellAll: true }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false, quoteFetcher: createFakeQuoteFetcher({ AAPL: 350 }) },
    );
    expect(sellAll.status).toBe(200);
    const sellAllJson = (await sellAll.json()) as {
      fill: { shares: number; realizedPnl: number };
      account: { cash: number; realizedPnl: number; positions: Record<string, unknown>; fills: unknown[] };
    };
    expect(sellAllJson.fill.shares).toBe(6);
    expect(sellAllJson.fill.realizedPnl).toBe(499.98);
    expect(sellAllJson.account.cash).toBe(3_500);
    expect(Object.keys(sellAllJson.account.positions)).toHaveLength(0);
    expect(sellAllJson.account.fills).toHaveLength(3);

    // 6. Reset requires confirm: true, then restores duan to $3,000
    const resetWithoutConfirm = await handleResetPost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ account: 'duan' }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false },
    );
    expect(resetWithoutConfirm.status).toBe(400);

    const resetOk = await handleResetPost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ account: 'duan', confirm: true }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false },
    );
    expect(resetOk.status).toBe(200);
    const resetJson = (await resetOk.json()) as {
      account: { cash: number; realizedPnl: number; fills: unknown[] };
    };
    expect(resetJson.account.cash).toBe(3_000);
    expect(resetJson.account.realizedPnl).toBe(0);
    expect(resetJson.account.fills).toHaveLength(0);
  });

  it('supports authenticated snapshot import and rejects cross-persona imports', async () => {
    const validSnapshot = {
      format: 'paperdesk-account-snapshot',
      schemaVersion: 2,
      accountId: 'duan',
      account: {
        id: 'duan',
        startingCash: 3_000,
        cash: 2_200,
        realizedPnl: 0,
        positions: {
          AAPL: {
            symbol: 'AAPL',
            name: 'Apple Inc.',
            shares: 4,
            avgCost: 200,
            updatedAt: 1_733_000_000_000,
          },
        },
        fills: [],
        watchlist: ['AAPL', 'BRK.B'],
        updatedAt: 1_733_000_000_000,
      },
    };

    const importOk = await handlePortfolioPost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/portfolio', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_TOKEN_DUAN,
        },
        body: JSON.stringify({ account: 'duan', snapshot: validSnapshot }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false },
    );
    expect(importOk.status).toBe(200);
    const importJson = (await importOk.json()) as {
      account: { cash: number; positions: Record<string, { shares: number }> };
    };
    expect(importJson.account.cash).toBe(2_200);
    expect(importJson.account.positions.AAPL.shares).toBe(4);

    // Cross-persona snapshot blocked even with admin token
    const crossImport = await handlePortfolioPost(
      new Request('https://paper-desk-0440.apps.grok.bot/api/portfolio', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PaperDesk-Token': TEST_ENV.PAPERDESK_ADMIN_TOKEN,
        },
        body: JSON.stringify({ account: 'buffett', snapshot: validSnapshot }),
      }),
      { env: TEST_ENV, allowCursorIdentity: false },
    );
    expect(crossImport.status).toBe(400);
  });
});
