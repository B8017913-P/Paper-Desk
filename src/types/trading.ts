export type { AccountId, AccountProfile } from '../../server/accountRegistry';
import type { AccountId } from '../../server/accountRegistry';

export type OrderSide = 'BUY' | 'SELL';

export type QuoteSource = 'cnbc-delayed' | 'yahoo-delayed' | 'nasdaq-delayed';

export type LegacyQuoteSource = QuoteSource | 'mock-deterministic';

export type QuoteStatus = 'loading' | 'live' | 'partial' | 'unavailable';

export interface Position {
  symbol: string;
  name: string;
  shares: number;
  avgCost: number;
  updatedAt: number;
}

export interface TradeFill {
  id: string;
  accountId: AccountId;
  symbol: string;
  name: string;
  side: OrderSide;
  shares: number;
  price: number;
  total: number;
  realizedPnl: number | null;
  quoteSource: LegacyQuoteSource;
  executedAt: number;
}

export interface AccountState {
  id: AccountId;
  startingCash: number;
  cash: number;
  realizedPnl: number;
  positions: Record<string, Position>;
  fills: TradeFill[];
  watchlist: string[];
  updatedAt: number;
}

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

export interface StockQuote {
  symbol: string;
  name: string;
  zhName?: string;
  exchange: string;
  currency: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  dayHigh: number;
  dayLow: number;
  sparkline: number[];
  marketTime: number;
  source: QuoteSource;
}

export interface SearchSuggestion {
  symbol: string;
  name: string;
  zhName?: string;
  exchange: string;
  type: string;
}

export interface PositionValuation {
  position: Position;
  quote: StockQuote | null;
  hasLiveQuote: boolean;
  marketValue: number;
  costBasis: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  weightPercent: number;
}

export interface AccountValuation {
  cash: number;
  marketValue: number;
  totalEquity: number;
  startingCash: number;
  unrealizedPnl: number;
  realizedPnl: number;
  totalPnl: number;
  totalPnlPercent: number;
  hasAllLiveQuotes: boolean;
  holdings: PositionValuation[];
}

export interface TradeExecutionResult {
  ok: true;
  account: AccountState;
  fill: TradeFill;
}

export interface TradeExecutionError {
  ok: false;
  error: string;
}

export type TradeResult = TradeExecutionResult | TradeExecutionError;
