import { ACCOUNT_MAP, STARTING_CASH_USD } from '../server/accountRegistry.js';
import { authenticateRequest, authorizeAccountAccess } from '../server/auth.js';
import { getStorageBackend } from '../server/db.js';
import { MAX_TRADE_BODY_BYTES, jsonResponse, readBoundedJsonBody } from '../server/httpUtils.js';
import { resetServerAccount } from '../server/ledgerService.js';

export interface ResetHandlerOptions {
  env?: Record<string, string | undefined>;
  allowCursorIdentity?: boolean;
}

export async function handleResetPost(
  request: Request,
  options?: ResetHandlerOptions,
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
    if (body.confirm !== true) {
      return jsonResponse(
        { ok: false, error: '重設帳戶需於請求主體明確傳入 "confirm": true。' },
        400,
      );
    }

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

    const account = await resetServerAccount(authz.accountId);
    return jsonResponse({
      ok: true,
      storageBackend: getStorageBackend(),
      accountId: authz.accountId,
      accountName: ACCOUNT_MAP[authz.accountId].name,
      startingCashUsd: STARTING_CASH_USD,
      account,
    });
  } catch {
    return jsonResponse({ ok: false, error: '重設帳戶失敗，請稍後重試。' }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleResetPost(request);
}
