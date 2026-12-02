import {
  ACCOUNT_MAP,
  LEDGER_SCHEMA_VERSION,
  LEGACY_STARTING_CASH_USD,
  STARTING_CASH_USD,
  resolveAccountId,
  type AccountId,
} from '../server/accountRegistry.js';
import {
  authenticateRequest,
  authorizeAccountAccess,
  type AuthPrincipal,
} from '../server/auth.js';
import { getStorageBackend } from '../server/db.js';
import {
  MAX_IMPORT_BODY_BYTES,
  jsonResponse,
  readBoundedJsonBody,
} from '../server/httpUtils.js';
import {
  clampFillsLimit,
  evaluateAccountWithLiveQuotes,
  getAccountState,
  getAllAccountsState,
  importServerAccountSnapshot,
  type QuoteFetcher,
} from '../server/ledgerService.js';
import { normalizeDisplaySymbol } from '../server/quoteService.js';
import {
  FEE_MODEL_ID,
  roundMoney,
  type AccountState,
  type LegacyQuoteSource,
  type Position,
  type TradeFeeBreakdown,
  type TradeFill,
} from '../server/tradingCore.js';

export interface PortfolioHandlerOptions {
  env?: Record<string, string | undefined>;
  allowCursorIdentity?: boolean;
  quoteFetcher?: QuoteFetcher;
}

function sanitizeImportedAccountPayload(
  expectedAccountId: AccountId,
  rawPayload: Record<string, unknown>,
): { ok: true; account: AccountState } | { ok: false; error: string } {
  const expectedName = ACCOUNT_MAP[expectedAccountId].name;

  let candidate: unknown = null;
  let rawSchemaVersion = LEDGER_SCHEMA_VERSION;

  if (rawPayload.format === 'paperdesk-account-snapshot' || (rawPayload.account && typeof rawPayload.account === 'object')) {
    const accountObj = rawPayload.account as Record<string, unknown> | undefined;
    const declaredRaw =
      typeof rawPayload.accountId === 'string'
        ? rawPayload.accountId
        : typeof accountObj?.id === 'string'
          ? accountObj.id
          : null;
    const declaredId = resolveAccountId(declaredRaw);
    if (!declaredId) {
      return { ok: false, error: '匯入檔案缺少有效的帳戶代碼（accountId）。' };
    }
    if (declaredId !== expectedAccountId) {
      const otherName = ACCOUNT_MAP[declaredId].name;
      return {
        ok: false,
        error: `匯入已攔截：此檔案屬於「${otherName}」(${declaredId})，不可匯入至「${expectedName}」(${expectedAccountId}) 帳戶。`,
      };
    }
    rawSchemaVersion = typeof rawPayload.schemaVersion === 'number' ? rawPayload.schemaVersion : LEDGER_SCHEMA_VERSION;
    candidate = accountObj;
  } else if (rawPayload.accounts && typeof rawPayload.accounts === 'object') {
    const accountsRecord = rawPayload.accounts as Record<string, unknown>;
    candidate = accountsRecord[expectedAccountId];
    if (!candidate || typeof candidate !== 'object') {
      return {
        ok: false,
        error: `此檔案未包含「${expectedName}」(${expectedAccountId}) 的帳戶資料。`,
      };
    }
    rawSchemaVersion = typeof rawPayload.schemaVersion === 'number' ? rawPayload.schemaVersion : 1;
  } else if (typeof rawPayload.id === 'string' && typeof rawPayload.cash === 'number') {
    const declaredId = resolveAccountId(rawPayload.id);
    if (!declaredId) {
      return { ok: false, error: '檔案中的帳戶代碼無效。' };
    }
    if (declaredId !== expectedAccountId) {
      const otherName = ACCOUNT_MAP[declaredId].name;
      return {
        ok: false,
        error: `匯入已攔截：此檔案屬於「${otherName}」(${declaredId})，不可匯入至「${expectedName}」(${expectedAccountId}) 帳戶。`,
      };
    }
    candidate = rawPayload;
  }

  if (!candidate || typeof candidate !== 'object') {
    return { ok: false, error: '無法識別的 PaperDesk JSON 結構。' };
  }

  const record = candidate as Partial<AccountState>;
  let startingCash =
    typeof record.startingCash === 'number' && Number.isFinite(record.startingCash) && record.startingCash > 0
      ? record.startingCash
      : STARTING_CASH_USD;
  let cash =
    typeof record.cash === 'number' && Number.isFinite(record.cash) && record.cash >= 0
      ? record.cash
      : STARTING_CASH_USD;
  const realizedPnl =
    typeof record.realizedPnl === 'number' && Number.isFinite(record.realizedPnl)
      ? record.realizedPnl
      : 0;

  const positions: Record<string, Position> = {};
  if (record.positions && typeof record.positions === 'object') {
    for (const val of Object.values(record.positions)) {
      if (
        val &&
        typeof val === 'object' &&
        typeof val.symbol === 'string' &&
        typeof val.shares === 'number' &&
        Number.isFinite(val.shares) &&
        val.shares > 0 &&
        typeof val.avgCost === 'number' &&
        Number.isFinite(val.avgCost) &&
        val.avgCost > 0
      ) {
        const cleanSym = normalizeDisplaySymbol(val.symbol);
        if (!cleanSym) continue;
        positions[cleanSym] = {
          symbol: cleanSym,
          name: typeof val.name === 'string' ? val.name : cleanSym,
          shares: val.shares,
          avgCost: val.avgCost,
          updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : Date.now(),
        };
      }
    }
  }

  const fills: TradeFill[] = [];
  if (Array.isArray(record.fills)) {
    for (const fill of record.fills) {
      if (
        fill &&
        typeof fill === 'object' &&
        typeof fill.id === 'string' &&
        typeof fill.symbol === 'string' &&
        (fill.side === 'BUY' || fill.side === 'SELL') &&
        typeof fill.shares === 'number' &&
        Number.isFinite(fill.shares) &&
        fill.shares > 0 &&
        typeof fill.price === 'number' &&
        Number.isFinite(fill.price) &&
        fill.price > 0
      ) {
        const cleanSym = normalizeDisplaySymbol(fill.symbol);
        if (!cleanSym) continue;
        const grossTotal =
          typeof fill.total === 'number' && Number.isFinite(fill.total)
            ? roundMoney(fill.total)
            : roundMoney(fill.shares * fill.price);
        const rawFees = fill.fees as Partial<TradeFeeBreakdown> | undefined;
        const commission =
          typeof rawFees?.commission === 'number' && Number.isFinite(rawFees.commission) && rawFees.commission >= 0
            ? roundMoney(rawFees.commission)
            : 0;
        const platformFee =
          typeof rawFees?.platformFee === 'number' && Number.isFinite(rawFees.platformFee) && rawFees.platformFee >= 0
            ? roundMoney(rawFees.platformFee)
            : 0;
        const settlementFee =
          typeof rawFees?.settlementFee === 'number' && Number.isFinite(rawFees.settlementFee) && rawFees.settlementFee >= 0
            ? roundMoney(rawFees.settlementFee)
            : 0;
        const secFee =
          typeof rawFees?.secFee === 'number' && Number.isFinite(rawFees.secFee) && rawFees.secFee >= 0
            ? roundMoney(rawFees.secFee)
            : 0;
        const tafFee =
          typeof rawFees?.tafFee === 'number' && Number.isFinite(rawFees.tafFee) && rawFees.tafFee >= 0
            ? roundMoney(rawFees.tafFee)
            : 0;
        const feeTotal =
          typeof rawFees?.total === 'number' && Number.isFinite(rawFees.total) && rawFees.total >= 0
            ? roundMoney(rawFees.total)
            : roundMoney(commission + platformFee + settlementFee + secFee + tafFee);
        const fees: TradeFeeBreakdown = {
          model: FEE_MODEL_ID,
          commission,
          platformFee,
          settlementFee,
          secFee,
          tafFee,
          total: feeTotal,
        };
        const netCashDelta =
          typeof fill.netCashDelta === 'number' && Number.isFinite(fill.netCashDelta)
            ? roundMoney(fill.netCashDelta)
            : fill.side === 'BUY'
              ? roundMoney(-(grossTotal + feeTotal))
              : roundMoney(grossTotal - feeTotal);

        fills.push({
          id: fill.id,
          accountId: expectedAccountId,
          symbol: cleanSym,
          name: typeof fill.name === 'string' ? fill.name : cleanSym,
          side: fill.side,
          shares: fill.shares,
          price: fill.price,
          total: grossTotal,
          fees,
          netCashDelta,
          realizedPnl:
            typeof fill.realizedPnl === 'number' && Number.isFinite(fill.realizedPnl)
              ? fill.realizedPnl
              : null,
          quoteSource: (typeof fill.quoteSource === 'string'
            ? fill.quoteSource
            : 'cnbc-delayed') as LegacyQuoteSource,
          executedAt: typeof fill.executedAt === 'number' ? fill.executedAt : Date.now(),
          ...(typeof fill.note === 'string' && fill.note.trim() ? { note: fill.note.trim() } : {}),
          ...(typeof fill.actor === 'string' && fill.actor.trim() ? { actor: fill.actor.trim() } : {}),
        });
      }
    }
  }

  const summedFees = roundMoney(fills.reduce((acc, item) => acc + item.fees.total, 0));
  const totalFees =
    typeof record.totalFees === 'number' && Number.isFinite(record.totalFees) && record.totalFees >= 0
      ? roundMoney(Math.max(record.totalFees, summedFees))
      : summedFees;

  const watchlist = Array.isArray(record.watchlist)
    ? Array.from(
        new Set(
          record.watchlist
            .filter((item): item is string => typeof item === 'string')
            .map((item) => normalizeDisplaySymbol(item))
            .filter((item): item is string => item !== null),
        ),
      )
    : [...ACCOUNT_MAP[expectedAccountId].defaultWatchlist];

  const isUntouchedLegacy =
    rawSchemaVersion < LEDGER_SCHEMA_VERSION &&
    Object.keys(positions).length === 0 &&
    fills.length === 0 &&
    realizedPnl === 0 &&
    Math.abs(startingCash - LEGACY_STARTING_CASH_USD) < 0.01 &&
    Math.abs(cash - LEGACY_STARTING_CASH_USD) < 0.01;

  if (isUntouchedLegacy) {
    startingCash = STARTING_CASH_USD;
    cash = STARTING_CASH_USD;
  }

  return {
    ok: true,
    account: {
      id: expectedAccountId,
      startingCash,
      cash,
      realizedPnl,
      totalFees,
      positions,
      fills,
      watchlist: watchlist.length > 0 ? watchlist : [...ACCOUNT_MAP[expectedAccountId].defaultWatchlist],
      updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : Date.now(),
    },
  };
}

function authMeta(principal: AuthPrincipal) {
  return {
    authMode: principal.kind,
    scope: principal.scope,
    boundAccountId: principal.boundAccountId,
  };
}

export async function handlePortfolioGet(
  request: Request,
  options?: PortfolioHandlerOptions,
): Promise<Response> {
  try {
    const auth = await authenticateRequest(request, {
      env: options?.env,
      allowCursorIdentity: options?.allowCursorIdentity,
    });
    if (!auth.ok) {
      return jsonResponse({ error: auth.error, code: auth.code }, auth.status);
    }

    const url = new URL(request.url);
    const rawAccount = url.searchParams.get('account');
    const fillsLimit = clampFillsLimit(url.searchParams.get('fillsLimit'), 50);
    const includeQuotesParam = url.searchParams.get('includeQuotes');

    const authz = authorizeAccountAccess(auth.principal, rawAccount, { allowAll: true });
    if (!authz.ok) {
      return jsonResponse({ error: authz.error }, authz.status);
    }

    const storageBackend = getStorageBackend();

    if (authz.mode === 'all') {
      const accounts = await getAllAccountsState({ fillsLimit: Math.max(fillsLimit, 100) });
      return jsonResponse({
        app: 'PaperDesk',
        schemaVersion: LEDGER_SCHEMA_VERSION,
        startingCashUsd: STARTING_CASH_USD,
        storageBackend,
        ...authMeta(auth.principal),
        accounts,
        fetchedAt: Date.now(),
      });
    }

    const accountId = authz.accountId;
    const profile = ACCOUNT_MAP[accountId];
    const account = await getAccountState(accountId, { fillsLimit });
    const shouldFetchQuotes = includeQuotesParam !== '0' && includeQuotesParam !== 'false';

    if (shouldFetchQuotes) {
      const { valuation, quotes, unavailable } = await evaluateAccountWithLiveQuotes(
        account,
        options?.quoteFetcher,
      );
      return jsonResponse({
        app: 'PaperDesk',
        schemaVersion: LEDGER_SCHEMA_VERSION,
        startingCashUsd: STARTING_CASH_USD,
        storageBackend,
        ...authMeta(auth.principal),
        accountId,
        accountName: profile.name,
        account,
        valuation,
        quotes,
        unavailableQuotes: unavailable,
        fetchedAt: Date.now(),
      });
    }

    return jsonResponse({
      app: 'PaperDesk',
      schemaVersion: LEDGER_SCHEMA_VERSION,
      startingCashUsd: STARTING_CASH_USD,
      storageBackend,
      ...authMeta(auth.principal),
      accountId,
      accountName: profile.name,
      account,
      fetchedAt: Date.now(),
    });
  } catch {
    return jsonResponse({ error: '無法讀取伺服器帳本，請稍後重試。' }, 500);
  }
}

export async function handlePortfolioPost(
  request: Request,
  options?: PortfolioHandlerOptions,
): Promise<Response> {
  try {
    const auth = await authenticateRequest(request, {
      env: options?.env,
      allowCursorIdentity: options?.allowCursorIdentity,
    });
    if (!auth.ok) {
      return jsonResponse({ error: auth.error, code: auth.code }, auth.status);
    }

    const parsedBody = await readBoundedJsonBody(request, MAX_IMPORT_BODY_BYTES);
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

    const snapshotObj =
      body.snapshot && typeof body.snapshot === 'object' && !Array.isArray(body.snapshot)
        ? (body.snapshot as Record<string, unknown>)
        : body;

    const sanitized = sanitizeImportedAccountPayload(authz.accountId, snapshotObj);
    if (!sanitized.ok) {
      return jsonResponse({ error: sanitized.error }, 400);
    }

    const result = await importServerAccountSnapshot(authz.accountId, sanitized.account);
    if (!result.ok) {
      return jsonResponse({ error: result.error }, result.status);
    }

    return jsonResponse({
      ok: true,
      storageBackend: getStorageBackend(),
      accountId: authz.accountId,
      accountName: ACCOUNT_MAP[authz.accountId].name,
      account: result.account,
    });
  } catch {
    return jsonResponse({ error: '匯入帳戶狀態失敗，請稍後重試。' }, 500);
  }
}

export async function GET(request: Request): Promise<Response> {
  return handlePortfolioGet(request);
}

export async function POST(request: Request): Promise<Response> {
  return handlePortfolioPost(request);
}
