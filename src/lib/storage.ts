import {
  ACCOUNT_MAP,
  ACCOUNT_PROFILES,
  CANONICAL_APP_ORIGIN,
  LEDGER_SCHEMA_VERSION,
  LEGACY_STARTING_CASH_USD,
  STARTING_CASH_USD,
  STORAGE_KEY,
  buildAccountDeepLink,
  createInitialAccountState,
  createInitialAccountsRecord,
  isAccountId,
  resolveAccountId,
} from '../data/accounts';
import { FEE_MODEL_ID, roundMoney } from './tradingEngine';
import type {
  AccountId,
  AccountSnapshotExport,
  AccountState,
  AccountValuation,
  PersistedLedgerState,
  TradeFeeBreakdown,
  TradeFill,
} from '../types/trading';

export { LEDGER_SCHEMA_VERSION, STORAGE_KEY };

const MAX_IMPORT_BYTES = 1_000_000;

/**
 * Repository contract structured so a future Postgres / Cursor apps-database
 * API backend can replace LocalStoragePortfolioRepository without UI rewrites.
 */
export interface PortfolioRepository {
  loadState(): PersistedLedgerState;
  saveState(state: PersistedLedgerState): void;
  saveAccountUpdate(
    accountId: AccountId,
    accountState: AccountState,
    meta?: { activeAccountId?: AccountId; hasEnteredWorkspace?: boolean },
  ): PersistedLedgerState;
  resetAccount(state: PersistedLedgerState, accountId: AccountId): PersistedLedgerState;
}

export function sanitizeAccountState(
  id: AccountId,
  raw: unknown,
  options?: { migrateLegacyUntouched?: boolean },
): AccountState {
  const fallback = createInitialAccountState(id);
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }

  const record = raw as Partial<AccountState>;
  let startingCash =
    typeof record.startingCash === 'number' &&
    Number.isFinite(record.startingCash) &&
    record.startingCash > 0
      ? record.startingCash
      : STARTING_CASH_USD;
  let cash =
    typeof record.cash === 'number' && Number.isFinite(record.cash) && record.cash >= 0
      ? record.cash
      : fallback.cash;
  const realizedPnl =
    typeof record.realizedPnl === 'number' && Number.isFinite(record.realizedPnl)
      ? record.realizedPnl
      : 0;

  const positions: AccountState['positions'] = {};
  if (record.positions && typeof record.positions === 'object') {
    for (const [key, val] of Object.entries(record.positions)) {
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
        positions[key] = {
          symbol: val.symbol,
          name: typeof val.name === 'string' ? val.name : val.symbol,
          shares: val.shares,
          avgCost: val.avgCost,
          updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : Date.now(),
        };
      }
    }
  }

  const fills: TradeFill[] = Array.isArray(record.fills)
    ? record.fills
        .filter(
          (fill) =>
            fill &&
            typeof fill === 'object' &&
            typeof fill.id === 'string' &&
            typeof fill.symbol === 'string' &&
            (fill.side === 'BUY' || fill.side === 'SELL') &&
            typeof fill.shares === 'number' &&
            Number.isFinite(fill.shares) &&
            typeof fill.price === 'number' &&
            Number.isFinite(fill.price),
        )
        .map((fill) => {
          const total =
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
                ? roundMoney(-(total + feeTotal))
                : roundMoney(total - feeTotal);

          return {
            ...fill,
            accountId: id,
            total,
            fees,
            netCashDelta,
          };
        })
    : [];

  const summedFees = roundMoney(fills.reduce((acc, item) => acc + item.fees.total, 0));
  const totalFees =
    typeof record.totalFees === 'number' && Number.isFinite(record.totalFees) && record.totalFees >= 0
      ? roundMoney(Math.max(record.totalFees, summedFees))
      : summedFees;

  const watchlist = Array.isArray(record.watchlist)
    ? Array.from(
        new Set(
          record.watchlist.filter((item): item is string => typeof item === 'string' && item.length > 0),
        ),
      )
    : [...ACCOUNT_MAP[id].defaultWatchlist];

  // Migrate untouched schema v1 accounts from legacy $1,000,000 bootstrap to $3,000.
  const isUntouchedLegacyCapital =
    options?.migrateLegacyUntouched &&
    Object.keys(positions).length === 0 &&
    fills.length === 0 &&
    realizedPnl === 0 &&
    Math.abs(startingCash - LEGACY_STARTING_CASH_USD) < 0.01 &&
    Math.abs(cash - LEGACY_STARTING_CASH_USD) < 0.01;

  if (isUntouchedLegacyCapital) {
    startingCash = STARTING_CASH_USD;
    cash = STARTING_CASH_USD;
  }

  return {
    id,
    startingCash,
    cash,
    realizedPnl,
    totalFees,
    positions,
    fills,
    watchlist: watchlist.length > 0 ? watchlist : [...ACCOUNT_MAP[id].defaultWatchlist],
    updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : Date.now(),
  };
}

export function createDefaultLedgerState(): PersistedLedgerState {
  return {
    schemaVersion: LEDGER_SCHEMA_VERSION,
    activeAccountId: 'duan',
    hasEnteredWorkspace: false,
    accounts: createInitialAccountsRecord(),
  };
}

export function migrateRawLedgerState(raw: unknown): {
  state: PersistedLedgerState;
  migrated: boolean;
} {
  if (!raw || typeof raw !== 'object') {
    return { state: createDefaultLedgerState(), migrated: false };
  }

  const parsed = raw as Partial<PersistedLedgerState> & { schemaVersion?: unknown };
  const rawSchemaVersion =
    typeof parsed.schemaVersion === 'number' && Number.isFinite(parsed.schemaVersion)
      ? parsed.schemaVersion
      : 1;
  const shouldMigrateLegacy = rawSchemaVersion < LEDGER_SCHEMA_VERSION;
  const activeAccountId = isAccountId(parsed.activeAccountId) ? parsed.activeAccountId : 'duan';
  const accounts = createInitialAccountsRecord();

  for (const profile of ACCOUNT_PROFILES) {
    accounts[profile.id] = sanitizeAccountState(profile.id, parsed.accounts?.[profile.id], {
      migrateLegacyUntouched: shouldMigrateLegacy,
    });
  }

  return {
    state: {
      schemaVersion: LEDGER_SCHEMA_VERSION,
      activeAccountId,
      hasEnteredWorkspace: Boolean(parsed.hasEnteredWorkspace),
      accounts,
    },
    migrated: shouldMigrateLegacy,
  };
}

export function buildAccountSnapshotExport(
  account: AccountState,
  options?: { valuation?: AccountValuation; origin?: string; exportedAt?: number },
): AccountSnapshotExport {
  const profile = ACCOUNT_MAP[account.id];
  const exportedAt = options?.exportedAt ?? Date.now();
  const deepLink = buildAccountDeepLink(account.id, {
    origin: options?.origin || CANONICAL_APP_ORIGIN,
  });

  return {
    format: 'paperdesk-account-snapshot',
    schemaVersion: LEDGER_SCHEMA_VERSION,
    storageKey: STORAGE_KEY,
    accountId: account.id,
    accountName: profile.name,
    deepLink,
    exportedAt,
    account,
    ...(options?.valuation
      ? {
          valuation: {
            cash: options.valuation.cash,
            marketValue: options.valuation.marketValue,
            totalEquity: options.valuation.totalEquity,
            startingCash: options.valuation.startingCash,
            unrealizedPnl: options.valuation.unrealizedPnl,
            realizedPnl: options.valuation.realizedPnl,
            totalFees: options.valuation.totalFees,
            totalPnl: options.valuation.totalPnl,
            totalPnlPercent: options.valuation.totalPnlPercent,
            hasAllLiveQuotes: options.valuation.hasAllLiveQuotes,
          },
        }
      : {}),
    localStoragePatch: {
      schemaVersion: LEDGER_SCHEMA_VERSION,
      activeAccountId: account.id,
      hasEnteredWorkspace: true,
      accounts: {
        [account.id]: account,
      },
    },
  };
}

export type AccountSnapshotImportResult =
  | { ok: true; account: AccountState }
  | { ok: false; error: string };

export function parseAccountSnapshotImport(
  rawJson: string,
  expectedAccountId: AccountId,
): AccountSnapshotImportResult {
  if (rawJson.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: '匯入檔案過大，請選擇有效的 PaperDesk 帳戶 JSON。' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'JSON 格式無效，無法解析。' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'JSON 內容格式無效。' };
  }

  const expectedName = ACCOUNT_MAP[expectedAccountId].name;
  const obj = parsed as Record<string, unknown>;

  // 1) PaperDesk single-account snapshot format
  if (obj.format === 'paperdesk-account-snapshot' || (obj.account && typeof obj.account === 'object')) {
    const declaredRaw =
      typeof obj.accountId === 'string'
        ? obj.accountId
        : typeof (obj.account as Record<string, unknown> | undefined)?.id === 'string'
          ? ((obj.account as Record<string, unknown>).id as string)
          : null;
    const declaredId = resolveAccountId(declaredRaw);
    if (!declaredId) {
      return { ok: false, error: '檔案缺少有效的帳戶代碼（accountId）。' };
    }
    if (declaredId !== expectedAccountId) {
      const otherName = ACCOUNT_MAP[declaredId].name;
      return {
        ok: false,
        error: `匯入已攔截：此檔案屬於「${otherName}」(${declaredId})，不可匯入至「${expectedName}」(${expectedAccountId}) 帳戶。`,
      };
    }
    const rawVersion = typeof obj.schemaVersion === 'number' ? obj.schemaVersion : LEDGER_SCHEMA_VERSION;
    return {
      ok: true,
      account: sanitizeAccountState(expectedAccountId, obj.account, {
        migrateLegacyUntouched: rawVersion < LEDGER_SCHEMA_VERSION,
      }),
    };
  }

  // 2) Full localStorage ledger export (`paperdesk:v1:ledger`)
  if (obj.accounts && typeof obj.accounts === 'object') {
    const accountsRecord = obj.accounts as Record<string, unknown>;
    const candidate = accountsRecord[expectedAccountId];
    if (!candidate || typeof candidate !== 'object') {
      return {
        ok: false,
        error: `此檔案未包含「${expectedName}」(${expectedAccountId}) 的帳戶資料。`,
      };
    }
    const rawVersion = typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1;
    return {
      ok: true,
      account: sanitizeAccountState(expectedAccountId, candidate, {
        migrateLegacyUntouched: rawVersion < LEDGER_SCHEMA_VERSION,
      }),
    };
  }

  // 3) Bare AccountState object
  if (typeof obj.id === 'string' && typeof obj.cash === 'number') {
    const declaredId = resolveAccountId(obj.id);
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
    return {
      ok: true,
      account: sanitizeAccountState(expectedAccountId, obj),
    };
  }

  return { ok: false, error: '無法識別的 PaperDesk JSON 結構。' };
}

export class LocalStoragePortfolioRepository implements PortfolioRepository {
  private readonly storageKey: string;

  constructor(storageKey = STORAGE_KEY) {
    this.storageKey = storageKey;
  }

  loadState(): PersistedLedgerState {
    if (typeof window === 'undefined') {
      return createDefaultLedgerState();
    }

    try {
      const raw = window.localStorage.getItem(this.storageKey);
      if (!raw) {
        return createDefaultLedgerState();
      }
      const parsed = JSON.parse(raw) as unknown;
      const { state, migrated } = migrateRawLedgerState(parsed);
      if (migrated) {
        this.saveState(state);
      }
      return state;
    } catch {
      return createDefaultLedgerState();
    }
  }

  saveState(state: PersistedLedgerState): void {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      window.localStorage.setItem(this.storageKey, JSON.stringify(state));
    } catch {
      // Ignore quota/private-mode storage errors gracefully.
    }
  }

  saveAccountUpdate(
    accountId: AccountId,
    accountState: AccountState,
    meta?: { activeAccountId?: AccountId; hasEnteredWorkspace?: boolean },
  ): PersistedLedgerState {
    const latest = this.loadState();
    const next: PersistedLedgerState = {
      schemaVersion: LEDGER_SCHEMA_VERSION,
      activeAccountId: meta?.activeAccountId ?? latest.activeAccountId,
      hasEnteredWorkspace: meta?.hasEnteredWorkspace ?? latest.hasEnteredWorkspace,
      accounts: {
        ...latest.accounts,
        [accountId]: accountState,
      },
    };
    this.saveState(next);
    return next;
  }

  resetAccount(state: PersistedLedgerState, accountId: AccountId): PersistedLedgerState {
    const freshAccount = createInitialAccountState(accountId);
    if (typeof window === 'undefined') {
      return {
        ...state,
        schemaVersion: LEDGER_SCHEMA_VERSION,
        accounts: {
          ...state.accounts,
          [accountId]: freshAccount,
        },
      };
    }
    return this.saveAccountUpdate(accountId, freshAccount, {
      activeAccountId: state.activeAccountId,
      hasEnteredWorkspace: state.hasEnteredWorkspace,
    });
  }
}

export const portfolioRepository: PortfolioRepository = new LocalStoragePortfolioRepository();
