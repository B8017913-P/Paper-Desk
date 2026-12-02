import { createHash, timingSafeEqual } from 'node:crypto';
import { getIdentity } from '../cursor/identity.js';
import {
  ACCOUNT_MAP,
  MAX_ACCOUNT_PARAM_LENGTH,
  VALID_ACCOUNT_IDS,
  resolveAccountId,
  type AccountId,
} from './accountRegistry.js';

export const ACCOUNT_TOKEN_ENV_MAP: Record<AccountId, string> = {
  duan: 'PAPERDESK_TOKEN_DUAN',
  thiel: 'PAPERDESK_TOKEN_THIEL',
  buffett: 'PAPERDESK_TOKEN_BUFFETT',
  pelosi: 'PAPERDESK_TOKEN_PELOSI',
};

export const ADMIN_TOKEN_ENV_NAME = 'PAPERDESK_ADMIN_TOKEN';
export const TOKEN_HEADER_NAME = 'x-paperdesk-token';
export const CLIENT_CSRF_HEADER = 'x-paperdesk-client';
export const CLIENT_CSRF_VALUE = 'web-ui';

export type AuthPrincipal =
  | {
      kind: 'account_token';
      scope: 'account';
      boundAccountId: AccountId;
      actor: string;
    }
  | {
      kind: 'admin_token';
      scope: 'all';
      boundAccountId: null;
      actor: string;
    }
  | {
      kind: 'cursor_person';
      scope: 'all';
      boundAccountId: null;
      actor: string;
      viewerName: string;
      simulated: boolean;
    };

export type AuthResult =
  | { ok: true; principal: AuthPrincipal }
  | { ok: false; status: 401 | 403; error: string; code: string };

export type AccountAuthorizationResult =
  | { ok: true; mode: 'single'; accountId: AccountId }
  | { ok: true; mode: 'all' }
  | { ok: false; status: 400 | 403 | 404; error: string };

function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function constantTimeTokenEquals(candidate: string, configured: string): boolean {
  if (!candidate || !configured) {
    return false;
  }
  return timingSafeEqual(sha256Digest(candidate), sha256Digest(configured));
}

function matchConfiguredToken(
  token: string,
  env: Record<string, string | undefined>,
): AuthPrincipal | null {
  const trimmed = token.trim();
  if (!trimmed) {
    return null;
  }

  for (const accountId of VALID_ACCOUNT_IDS) {
    const envName = ACCOUNT_TOKEN_ENV_MAP[accountId];
    const secret = env[envName]?.trim() ?? '';
    if (secret !== '' && constantTimeTokenEquals(trimmed, secret)) {
      return {
        kind: 'account_token',
        scope: 'account',
        boundAccountId: accountId,
        actor: `agent:${accountId}`,
      };
    }
  }

  const adminSecret = env[ADMIN_TOKEN_ENV_NAME]?.trim() ?? '';
  if (adminSecret !== '' && constantTimeTokenEquals(trimmed, adminSecret)) {
    return {
      kind: 'admin_token',
      scope: 'all',
      boundAccountId: null,
      actor: 'owner:token',
    };
  }

  return null;
}

function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  if (!match) return null;
  const value = match[1].trim();
  return value.length > 0 ? value : null;
}

function verifyBrowserCsrf(request: Request): { ok: true } | { ok: false; error: string } {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { ok: true };
  }

  const clientMarker = request.headers.get(CLIENT_CSRF_HEADER)?.trim().toLowerCase();
  if (clientMarker !== CLIENT_CSRF_VALUE) {
    return {
      ok: false,
      error: '缺少瀏覽器安全標頭（X-PaperDesk-Client），請求已拒絕。',
    };
  }

  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && fetchSite !== 'none') {
    return {
      ok: false,
      error: '跨站寫入請求已被攔截。',
    };
  }

  const origin = request.headers.get('origin')?.trim();
  if (origin) {
    try {
      const reqUrl = new URL(request.url);
      const originUrl = new URL(origin);
      const hostHeader = request.headers.get('x-forwarded-host') || request.headers.get('host');
      const expectedHost = (hostHeader || reqUrl.host).split(',')[0].trim().toLowerCase();
      if (originUrl.host.toLowerCase() !== expectedHost) {
        return {
          ok: false,
          error: '請求來源網域不符，寫入操作已拒絕。',
        };
      }
    } catch {
      return {
        ok: false,
        error: '無效的 Origin 標頭。',
      };
    }
  }

  return { ok: true };
}

export async function authenticateRequest(
  request: Request,
  options?: {
    env?: Record<string, string | undefined>;
    allowCursorIdentity?: boolean;
  },
): Promise<AuthResult> {
  const env = options?.env ?? process.env;
  const allowCursorIdentity = options?.allowCursorIdentity ?? true;

  // 1. Explicit X-PaperDesk-Token always takes precedence (supports private apps where Authorization carries a Cursor API key).
  const customToken = request.headers.get(TOKEN_HEADER_NAME)?.trim();
  if (customToken) {
    const matched = matchConfiguredToken(customToken, env);
    if (matched) {
      return { ok: true, principal: matched };
    }
    return {
      ok: false,
      status: 401,
      code: 'invalid_token',
      error: '無效的 PaperDesk API 金鑰（X-PaperDesk-Token）。',
    };
  }

  // 2. Authorization: Bearer <token>
  const authHeader = request.headers.get('authorization');
  if (authHeader !== null && authHeader.trim() !== '') {
    const bearer = extractBearerToken(authHeader);
    if (!bearer) {
      return {
        ok: false,
        status: 401,
        code: 'invalid_authorization',
        error: '無效的 Authorization 標頭格式，請使用 Bearer <token> 或 X-PaperDesk-Token。',
      };
    }
    const matched = matchConfiguredToken(bearer, env);
    if (matched) {
      return { ok: true, principal: matched };
    }
    return {
      ok: false,
      status: 401,
      code: 'invalid_token',
      error: '無效的 PaperDesk API 金鑰。',
    };
  }

  // 3. Signed-in Cursor person identity (private/team web UI & local dev simulated viewer).
  if (allowCursorIdentity) {
    const identity = await getIdentity(request);
    if (identity.verified && identity.kind === 'person') {
      const csrf = verifyBrowserCsrf(request);
      if (!csrf.ok) {
        return {
          ok: false,
          status: 403,
          code: 'csrf_blocked',
          error: csrf.error,
        };
      }
      return {
        ok: true,
        principal: {
          kind: 'cursor_person',
          scope: 'all',
          boundAccountId: null,
          actor: `ui:${identity.sub}`,
          viewerName: identity.name || identity.email || 'Signed-in Viewer',
          simulated: identity.simulated,
        },
      };
    }
  }

  return {
    ok: false,
    status: 401,
    code: 'authentication_required',
    error: '需要身份驗證。請提供有效的 X-PaperDesk-Token 或 Authorization: Bearer <token> 金鑰。',
  };
}

export function authorizeAccountAccess(
  principal: AuthPrincipal,
  requestedAccountRaw: string | null | undefined,
  options?: { allowAll?: boolean },
): AccountAuthorizationResult {
  const allowAll = options?.allowAll ?? false;
  const trimmed = typeof requestedAccountRaw === 'string' ? requestedAccountRaw.trim() : '';

  if (trimmed.length > MAX_ACCOUNT_PARAM_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: '帳戶參數過長。',
    };
  }

  // Strictly enforce single-account isolation for account-scoped tokens.
  if (principal.kind === 'account_token') {
    const boundId = principal.boundAccountId;
    const boundName = ACCOUNT_MAP[boundId].name;

    if (!trimmed) {
      return { ok: true, mode: 'single', accountId: boundId };
    }

    if (trimmed.toLowerCase() === 'all') {
      return {
        ok: false,
        status: 403,
        error: `權限不足：此金鑰僅限操作「${boundName}」(${boundId})，不可查詢全部帳戶。`,
      };
    }

    const resolved = resolveAccountId(trimmed);
    if (!resolved) {
      return {
        ok: false,
        status: 404,
        error: `找不到帳戶代碼「${trimmed}」。有效代碼：${VALID_ACCOUNT_IDS.join(', ')}。`,
      };
    }

    if (resolved !== boundId) {
      const targetName = ACCOUNT_MAP[resolved].name;
      return {
        ok: false,
        status: 403,
        error: `權限不足：此金鑰僅限操作「${boundName}」(${boundId})，不可存取或交易「${targetName}」(${resolved}) 帳戶。`,
      };
    }

    return { ok: true, mode: 'single', accountId: boundId };
  }

  // Admin token or signed-in Cursor person
  if (!trimmed || trimmed.toLowerCase() === 'all') {
    if (allowAll) {
      return { ok: true, mode: 'all' };
    }
    return {
      ok: false,
      status: 400,
      error: `請指定有效的帳戶代碼（${VALID_ACCOUNT_IDS.join(' / ')}）。`,
    };
  }

  const resolved = resolveAccountId(trimmed);
  if (!resolved) {
    return {
      ok: false,
      status: 404,
      error: `找不到帳戶代碼「${trimmed}」。有效代碼：${VALID_ACCOUNT_IDS.join(', ')}。`,
    };
  }

  return { ok: true, mode: 'single', accountId: resolved };
}
