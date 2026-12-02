import {
  CANONICAL_APP_ORIGIN,
  LEDGER_SCHEMA_VERSION,
  MAX_ACCOUNT_PARAM_LENGTH,
  STORAGE_KEY,
  VALID_ACCOUNT_IDS,
  getAccountBindingDescriptor,
  getAccountsRegistryPayload,
  resolveAccountId,
} from '../server/accountRegistry.js';
import { getStorageBackend } from '../server/db.js';
import { FUTU_HK_US_FEE_SCHEDULE } from '../server/feeSchedule.js';

const API_CONTRACT = {
  storage: 'postgres',
  authHeaders: ['X-PaperDesk-Token', 'Authorization: Bearer <token>'],
  feeSchedule: FUTU_HK_US_FEE_SCHEDULE,
  endpoints: {
    accounts: 'GET /api/accounts',
    quotes: 'GET /api/quotes?symbols=AAPL,BRK.B',
    search: 'GET /api/search?q=AAPL',
    portfolio: 'GET /api/portfolio?account=<accountId>',
    trade: 'POST /api/trade',
    watchlist: 'POST /api/watchlist',
    reset: 'POST /api/reset',
  },
};

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const rawAccount = url.searchParams.get('account');
    const storageBackend = getStorageBackend();

    if (rawAccount !== null && rawAccount.trim() !== '') {
      if (rawAccount.length > MAX_ACCOUNT_PARAM_LENGTH) {
        return new Response(
          JSON.stringify({
            error: '帳戶參數過長。',
            validAccountIds: VALID_ACCOUNT_IDS,
          }),
          {
            status: 400,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          },
        );
      }

      const resolved = resolveAccountId(rawAccount);
      if (!resolved) {
        return new Response(
          JSON.stringify({
            error: `找不到帳戶代碼「${rawAccount.trim()}」。`,
            validAccountIds: VALID_ACCOUNT_IDS,
          }),
          {
            status: 404,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          },
        );
      }

      return new Response(
        JSON.stringify({
          app: 'PaperDesk',
          schemaVersion: LEDGER_SCHEMA_VERSION,
          storageKey: STORAGE_KEY,
          storageBackend,
          exportFormat: 'paperdesk-account-snapshot',
          resolvedFrom: rawAccount.trim(),
          account: getAccountBindingDescriptor(resolved, CANONICAL_APP_ORIGIN),
          api: API_CONTRACT,
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=300, s-maxage=300',
          },
        },
      );
    }

    return new Response(
      JSON.stringify({
        ...getAccountsRegistryPayload(CANONICAL_APP_ORIGIN),
        storageBackend,
        api: API_CONTRACT,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=300, s-maxage=300',
        },
      },
    );
  } catch {
    return new Response(JSON.stringify({ error: '無法讀取帳戶設定。' }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}
