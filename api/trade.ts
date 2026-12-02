import { ACCOUNT_MAP } from '../server/accountRegistry.js';
import { authenticateRequest, authorizeAccountAccess } from '../server/auth.js';
import { getStorageBackend } from '../server/db.js';
import { MAX_TRADE_BODY_BYTES, jsonResponse, readBoundedJsonBody } from '../server/httpUtils.js';
import { executeServerTrade, type QuoteFetcher } from '../server/ledgerService.js';

export interface TradeHandlerOptions {
  env?: Record<string, string | undefined>;
  allowCursorIdentity?: boolean;
  quoteFetcher?: QuoteFetcher;
  now?: number;
}

export async function handleTradePost(
  request: Request,
  options?: TradeHandlerOptions,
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

    const outcome = await executeServerTrade({
      accountId: authz.accountId,
      side: body.side,
      symbol: body.symbol,
      shares: body.shares,
      amountUsd: body.amountUsd,
      sellAll: body.sellAll,
      note: body.note,
      clientOrderId: body.clientOrderId,
      actor: auth.principal.actor,
      quoteFetcher: options?.quoteFetcher,
      now: options?.now,
    });

    if (!outcome.ok) {
      return jsonResponse(
        {
          ok: false,
          error: outcome.error,
          ...(outcome.cash !== undefined ? { cash: outcome.cash } : {}),
          ...(outcome.heldShares !== undefined ? { heldShares: outcome.heldShares } : {}),
        },
        outcome.status,
      );
    }

    const profile = ACCOUNT_MAP[authz.accountId];
    return jsonResponse({
      ok: true,
      idempotentReplay: outcome.idempotentReplay,
      storageBackend: getStorageBackend(),
      accountId: authz.accountId,
      accountName: profile.name,
      fill: outcome.fill,
      quote: outcome.quote,
      account: outcome.account,
      valuation: outcome.valuation,
    });
  } catch {
    return jsonResponse({ ok: false, error: '模擬下單執行失敗，請稍後重試。' }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleTradePost(request);
}
