export type { AccountId, AccountProfile } from '../../server/accountRegistry';
export type {
  AccountState,
  AccountValuation,
  LegacyQuoteSource,
  OrderSide,
  Position,
  PositionValuation,
  QuoteSource,
  StockQuote,
  TradeExecutionError,
  TradeExecutionResult,
  TradeFeeBreakdown,
  TradeFill,
  TradeResult,
} from '../../server/tradingCore';
import type { AccountId } from '../../server/accountRegistry';
import type { AccountState } from '../../server/tradingCore';

export type QuoteStatus = 'loading' | 'live' | 'partial' | 'unavailable';

export interface PersistedLedgerState {
  schemaVersion: 2;
  activeAccountId: AccountId;
  hasEnteredWorkspace: boolean;
  accounts: Record<AccountId, AccountState>;
}

export interface AccountSnapshotExport {
  format: 'paperdesk-account-snapshot';
  schemaVersion: 2;
  storageKey: string;
  accountId: AccountId;
  accountName: string;
  deepLink: string;
  exportedAt: number;
  account: AccountState;
  valuation?: {
    cash: number;
    marketValue: number;
    totalEquity: number;
    startingCash: number;
    unrealizedPnl: number;
    realizedPnl: number;
    totalFees: number;
    totalPnl: number;
    totalPnlPercent: number;
    hasAllLiveQuotes: boolean;
  };
  localStoragePatch: {
    schemaVersion: 2;
    activeAccountId: AccountId;
    hasEnteredWorkspace: true;
    accounts: Partial<Record<AccountId, AccountState>>;
  };
}

export interface StockMeta {
  symbol: string;
  name: string;
  zhName: string;
  exchange: string;
  sector: string;
}

export interface SearchSuggestion {
  symbol: string;
  name: string;
  zhName?: string;
  exchange: string;
  type: string;
}

export type ServerSyncStatus = 'connecting' | 'synced' | 'auth-required' | 'error';

export type ServerAuthMode = 'cursor_person' | 'admin_token' | 'account_token' | 'none';

export interface ServerSyncInfo {
  status: ServerSyncStatus;
  backend: 'postgres' | 'pglite' | null;
  authMode: ServerAuthMode;
  boundAccountId: AccountId | null;
  lastSyncedAt: number | null;
  error: string | null;
}
