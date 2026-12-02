import type {
  AccountId,
  AccountState,
  OrderSide,
  ServerAuthMode,
  StockQuote,
  TradeFill,
} from '../types/trading';

const SESSION_TOKEN_KEY = 'paperdesk:session:api-token';
const CLIENT_CSRF_HEADER = 'X-PaperDesk-Client';
const CLIENT_CSRF_VALUE = 'web-ui';
const TOKEN_HEADER = 'X-PaperDesk-Token';

export function getStoredApiToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(SESSION_TOKEN_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function setStoredApiToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = token.trim();
    if (trimmed) {
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, trimmed);
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

export function clearStoredApiToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Ignore storage failures.
  }
}

function buildHeaders(options?: { tokenOverride?: string; json?: boolean }): HeadersInit {
  const headers: Record<string, string> = {
    [CLIENT_CSRF_HEADER]: CLIENT_CSRF_VALUE,
    Accept: 'application/json',
  };
  if (options?.json) {
    headers['Content-Type'] = 'application/json';
  }
  const token = options?.tokenOverride !== undefined ? options.tokenOverride.trim() : getStoredApiToken();
  if (token) {
    headers[TOKEN_HEADER] = token;
  }
  return headers;
}

export type ServerLedgerFetchResult =
  | {
      ok: true;
      mode: 'all';
      accounts: Record<AccountId, AccountState>;
      backend: 'postgres' | 'pglite';
      authMode: ServerAuthMode;
      boundAccountId: null;
      fetchedAt: number;
    }
  | {
      ok: true;
      mode: 'single';
      accountId: AccountId;
      account: AccountState;
      backend: 'postgres' | 'pglite';
      authMode: ServerAuthMode;
      boundAccountId: AccountId | null;
      fetchedAt: number;
    }
  | {
      ok: false;
      status: number;
      authRequired: boolean;
      error: string;
    };

export async function fetchServerLedger(options?: {
  tokenOverride?: string;
}): Promise<ServerLedgerFetchResult> {
  try {
    const headers = buildHeaders({ tokenOverride: options?.tokenOverride });
    let response = await fetch('/api/portfolio?account=all&includeQuotes=0&fillsLimit=100', {
      method: 'GET',
      headers,
    });

    // Account-scoped tokens (e.g. PAPERDESK_TOKEN_DUAN) receive 403 on account=all; retry bound seat directly.
    if (response.status === 403) {
      response = await fetch('/api/portfolio?includeQuotes=0&fillsLimit=100', {
        method: 'GET',
        headers,
      });
    }

    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const errorMsg =
        typeof payload.error === 'string' ? payload.error : '無法連線至伺服器帳本。';
      return {
        ok: false,
        status: response.status,
        authRequired: response.status === 401,
        error: errorMsg,
      };
    }

    const backend = payload.storageBackend === 'postgres' ? 'postgres' : 'pglite';
    const authMode =
      payload.authMode === 'cursor_person' ||
      payload.authMode === 'admin_token' ||
      payload.authMode === 'account_token'
        ? payload.authMode
        : 'none';
    const fetchedAt = typeof payload.fetchedAt === 'number' ? payload.fetchedAt : Date.now();

    if (payload.accounts && typeof payload.accounts === 'object') {
      return {
        ok: true,
        mode: 'all',
        accounts: payload.accounts as Record<AccountId, AccountState>,
        backend,
        authMode,
        boundAccountId: null,
        fetchedAt,
      };
    }

    if (typeof payload.accountId === 'string' && payload.account && typeof payload.account === 'object') {
      const accountId = payload.accountId as AccountId;
      return {
        ok: true,
        mode: 'single',
        accountId,
        account: payload.account as AccountState,
        backend,
        authMode,
        boundAccountId: (payload.boundAccountId as AccountId | null) ?? null,
        fetchedAt,
      };
    }

    return {
      ok: false,
      status: 500,
      authRequired: false,
      error: '伺服器帳本回應格式異常。',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      authRequired: false,
      error: '網路連線異常，暫時無法同步伺服器帳本。',
    };
  }
}

export type ServerTradeClientResult =
  | {
      ok: true;
      account: AccountState;
      fill: TradeFill;
      quote: StockQuote | null;
    }
  | {
      ok: false;
      status: number;
      authRequired: boolean;
      error: string;
    };

export async function submitServerTrade(params: {
  accountId: AccountId;
  side: OrderSide;
  symbol: string;
  shares: number;
  note?: string;
}): Promise<ServerTradeClientResult> {
  try {
    const response = await fetch('/api/trade', {
      method: 'POST',
      headers: buildHeaders({ json: true }),
      body: JSON.stringify({
        account: params.accountId,
        side: params.side,
        symbol: params.symbol,
        shares: params.shares,
        ...(params.note ? { note: params.note } : {}),
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || payload.ok !== true) {
      return {
        ok: false,
        status: response.status,
        authRequired: response.status === 401,
        error: typeof payload.error === 'string' ? payload.error : '模擬下單失敗，請稍後重試。',
      };
    }

    return {
      ok: true,
      account: payload.account as AccountState,
      fill: payload.fill as TradeFill,
      quote: (payload.quote as StockQuote | null) ?? null,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      authRequired: false,
      error: '網路連線異常，下單未能送達伺服器。',
    };
  }
}

export async function updateServerWatchlistApi(params: {
  accountId: AccountId;
  action: 'toggle' | 'add' | 'remove';
  symbol: string;
}): Promise<{ ok: true; account: AccountState } | { ok: false; error: string }> {
  try {
    const response = await fetch('/api/watchlist', {
      method: 'POST',
      headers: buildHeaders({ json: true }),
      body: JSON.stringify({
        account: params.accountId,
        action: params.action,
        symbol: params.symbol,
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || payload.ok !== true) {
      return {
        ok: false,
        error: typeof payload.error === 'string' ? payload.error : '更新自選股失敗。',
      };
    }
    return { ok: true, account: payload.account as AccountState };
  } catch {
    return { ok: false, error: '網路連線異常，無法同步自選股。' };
  }
}

export async function resetServerAccountApi(
  accountId: AccountId,
): Promise<{ ok: true; account: AccountState } | { ok: false; error: string }> {
  try {
    const response = await fetch('/api/reset', {
      method: 'POST',
      headers: buildHeaders({ json: true }),
      body: JSON.stringify({ account: accountId, confirm: true }),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || payload.ok !== true) {
      return {
        ok: false,
        error: typeof payload.error === 'string' ? payload.error : '重設伺服器帳戶失敗。',
      };
    }
    return { ok: true, account: payload.account as AccountState };
  } catch {
    return { ok: false, error: '網路連線異常，無法重設伺服器帳戶。' };
  }
}

export async function importServerAccountApi(
  accountId: AccountId,
  snapshot: unknown,
): Promise<{ ok: true; account: AccountState } | { ok: false; error: string }> {
  try {
    const response = await fetch('/api/portfolio', {
      method: 'POST',
      headers: buildHeaders({ json: true }),
      body: JSON.stringify({ account: accountId, snapshot }),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || payload.ok !== true) {
      return {
        ok: false,
        error: typeof payload.error === 'string' ? payload.error : '匯入至伺服器帳本失敗。',
      };
    }
    return { ok: true, account: payload.account as AccountState };
  } catch {
    return { ok: false, error: '網路連線異常，無法匯入至伺服器帳本。' };
  }
}
