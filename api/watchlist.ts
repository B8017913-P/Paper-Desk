import { ACCOUNT_MAP } from '../server/accountRegistry.js';
import { authenticateRequest, authorizeAccountAccess } from '../server/auth.js';
import { getStorageBackend } from '../server/db.js';
import { MAX_TRADE_BODY_BYTES, jsonResponse, readBoundedJsonBody } from '../server/httpUtils.js';
import { updateServerWatchlist } from '../server/ledgerService.js';

export interface WatchlistHandlerOptions {
  env?: Record<string, string | undefined>;
  allowCursorIdentity?: boolean;
}

export async function handleWatchlistPost(
  request: Request,
  options?: WatchlistHandlerOptions,
): Promise<Response> {
  try {
    const auth = await authenticateRequest(request, {
      env: options?.env,
      allowCursorIdentity: options?.allowCursorIdentity,
    });
    if (!auth.ok) {
      return jsonResponse({ error: auth.error, code: auth.code }, auth.status);
    }

    const parsedBody = await readBoundedJsonBody(request, MAX_TRADE_BODY_BYTES);
    if (!parsedBody.ok) {
      return jsonResponse({ error: parsedBody.error }, parsedBody.status);
    }

    const body = parsedBody.data;
    const requestedAccount =
      typeof body.account === 'string'
        ? body.account
        : typeof body.accountId === 'string'
          ? body.accountId
          : null;

    const authz = authorizeAccountAccess(auth.principal, requestedAccount, { allowAll: false });
    if (!authz.ok || authz.mode !== 'single') {
      return jsonResponse(
        { error: authz.ok ? '請指定單一帳戶代碼。' : authz.error },
        authz.ok ? 400 : authz.status,
      );
    }

    const rawAction = typeof body.action === 'string' ? body.action.trim().toLowerCase() : 'toggle';
    if (rawAction !== 'toggle' && rawAction !== 'add' && rawAction !== 'remove' && rawAction !== 'set') {
      return jsonResponse(
        { ok: false, error: 'action 須為 toggle、add、remove 或 set。' },
        400,
      );
    }

    const result = await updateServerWatchlist({
      accountId: authz.accountId,
      action: rawAction,
      symbol: typeof body.symbol === 'string' ? body.symbol : undefined,
      symbols: Array.isArray(body.symbols) ? (body.symbols as string[]) : undefined,
    });

    if (!result.ok) {
      return jsonResponse({ ok: false, error: result.error }, result.status);
    }

    return jsonResponse({
      ok: true,
      storageBackend: getStorageBackend(),
      accountId: authz.accountId,
      accountName: ACCOUNT_MAP[authz.accountId].name,
      account: result.account,
    });
  } catch {
    return jsonResponse({ ok: false, error: '更新自選股失敗，請稍後重試。' }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleWatchlistPost(request);
}
