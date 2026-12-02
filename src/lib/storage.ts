import {
  ACCOUNT_MAP,
  ACCOUNT_PROFILES,
  STARTING_CASH_USD,
  createInitialAccountState,
  createInitialAccountsRecord,
} from '../data/accounts';
import type { AccountId, AccountState, PersistedLedgerState } from '../types/trading';

export const STORAGE_KEY = 'paperdesk:v1:ledger';

/**
 * Repository contract structured so a future Postgres / Cursor apps-database
 * API backend can replace LocalStoragePortfolioRepository without UI rewrites.
 */
export interface PortfolioRepository {
  loadState(): PersistedLedgerState;
  saveState(state: PersistedLedgerState): void;
  resetAccount(state: PersistedLedgerState, accountId: AccountId): PersistedLedgerState;
}

function isAccountId(value: unknown): value is AccountId {
  return value === 'duan' || value === 'thiel' || value === 'buffett' || value === 'pelosi';
}

function sanitizeAccountState(id: AccountId, raw: unknown): AccountState {
  const fallback = createInitialAccountState(id);
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }

  const record = raw as Partial<AccountState>;
  const startingCash =
    typeof record.startingCash === 'number' && Number.isFinite(record.startingCash) && record.startingCash > 0
      ? record.startingCash
      : STARTING_CASH_USD;
  const cash =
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
        val.shares > 0 &&
        typeof val.avgCost === 'number' &&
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

  const fills = Array.isArray(record.fills)
    ? record.fills.filter(
        (fill) =>
          fill &&
          typeof fill === 'object' &&
          typeof fill.id === 'string' &&
          typeof fill.symbol === 'string' &&
          (fill.side === 'BUY' || fill.side === 'SELL') &&
          typeof fill.shares === 'number' &&
          typeof fill.price === 'number',
      )
    : [];

  const watchlist = Array.isArray(record.watchlist)
    ? Array.from(
        new Set(
          record.watchlist.filter((item): item is string => typeof item === 'string' && item.length > 0),
        ),
      )
    : [...ACCOUNT_MAP[id].defaultWatchlist];

  return {
    id,
    startingCash,
    cash,
    realizedPnl,
    positions,
    fills,
    watchlist: watchlist.length > 0 ? watchlist : [...ACCOUNT_MAP[id].defaultWatchlist],
    updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : Date.now(),
  };
}

export function createDefaultLedgerState(): PersistedLedgerState {
  return {
    schemaVersion: 1,
    activeAccountId: 'duan',
    hasEnteredWorkspace: false,
    accounts: createInitialAccountsRecord(),
  };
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
      const parsed = JSON.parse(raw) as Partial<PersistedLedgerState>;
      const activeAccountId = isAccountId(parsed.activeAccountId) ? parsed.activeAccountId : 'duan';
      const accounts = createInitialAccountsRecord();

      for (const profile of ACCOUNT_PROFILES) {
        accounts[profile.id] = sanitizeAccountState(profile.id, parsed.accounts?.[profile.id]);
      }

      return {
        schemaVersion: 1,
        activeAccountId,
        hasEnteredWorkspace: Boolean(parsed.hasEnteredWorkspace),
        accounts,
      };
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

  resetAccount(state: PersistedLedgerState, accountId: AccountId): PersistedLedgerState {
    const next: PersistedLedgerState = {
      ...state,
      accounts: {
        ...state.accounts,
        [accountId]: createInitialAccountState(accountId),
      },
    };
    this.saveState(next);
    return next;
  }
}

export const portfolioRepository: PortfolioRepository = new LocalStoragePortfolioRepository();
