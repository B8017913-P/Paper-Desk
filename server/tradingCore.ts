import type { AccountId } from './accountRegistry.js';
import {
  FEE_MODEL_ID,
  FUTU_HK_US_FEE_SCHEDULE,
  aggregateFeeBreakdowns,
  calculateFutuUsOrderFees,
  ceilCent,
  computeMaxAffordableBuyShares,
  createZeroFeeBreakdown,
  type TradeFeeBreakdown,
} from './feeSchedule.js';

export {
  FEE_MODEL_ID,
  FUTU_HK_US_FEE_SCHEDULE,
  aggregateFeeBreakdowns,
  calculateFutuUsOrderFees,
  ceilCent,
  computeMaxAffordableBuyShares,
  createZeroFeeBreakdown,
  type TradeFeeBreakdown,
};

export type OrderSide = 'BUY' | 'SELL';

export type QuoteSource = 'cnbc-delayed' | 'yahoo-delayed' | 'nasdaq-delayed';

export type LegacyQuoteSource = QuoteSource | 'mock-deterministic';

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
  fees: TradeFeeBreakdown;
  netCashDelta: number;
  realizedPnl: number | null;
  quoteSource: LegacyQuoteSource;
  executedAt: number;
  note?: string | null;
  actor?: string | null;
  clientOrderId?: string | null;
}

export interface AccountState {
  id: AccountId;
  startingCash: number;
  cash: number;
  realizedPnl: number;
  totalFees: number;
  positions: Record<string, Position>;
  fills: TradeFill[];
  watchlist: string[];
  updatedAt: number;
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
  totalFees: number;
  feeBreakdown: TradeFeeBreakdown;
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

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundUnitCost(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

export function roundShares(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

export function normalizeTicker(raw: string): string {
  return raw.trim().toUpperCase().replace('-', '.');
}

export function formatUsd(amount: number, options?: { signed?: boolean; compact?: boolean }): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : options?.signed && amount > 0 ? '+' : '';

  if (options?.compact && abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  }

  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPercent(value: number, signed = true): string {
  const sign = value < 0 ? '-' : signed && value > 0 ? '+' : '';
  return `${sign}${Math.abs(value).toFixed(2)}%`;
}

export function formatShares(shares: number): string {
  if (Number.isInteger(shares)) {
    return shares.toLocaleString('en-US');
  }
  return shares.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

export function formatTimestampHk(ms: number): string {
  return new Intl.DateTimeFormat('zh-HK', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

export function executeMarketOrder(params: {
  account: AccountState;
  quote: StockQuote | null;
  side: OrderSide;
  shares: number;
  now?: number;
  note?: string | null;
  actor?: string | null;
  clientOrderId?: string | null;
}): TradeResult {
  const { account, quote, side } = params;
  const now = params.now ?? Date.now();

  if (!quote) {
    return { ok: false, error: '報價暫時不可用，暫時無法執行模擬下單，請刷新報價後再試。' };
  }

  const symbol = normalizeTicker(quote.symbol);

  if (!symbol || !/^[A-Z]{1,5}(\.[A-Z]{1,2})?$/.test(symbol)) {
    return { ok: false, error: '請輸入有效的美股代號（例如 AAPL、NVDA、BRK.B）。' };
  }

  if (!Number.isFinite(quote.price) || quote.price <= 0) {
    return { ok: false, error: '報價暫時不可用，請稍後重試。' };
  }

  const shares = roundShares(params.shares);
  if (!Number.isFinite(shares) || shares <= 0) {
    return { ok: false, error: '請輸入大於 0 的股數。' };
  }

  const fillPrice = roundMoney(quote.price);
  const orderTotal = roundMoney(shares * fillPrice);

  if (orderTotal <= 0) {
    return { ok: false, error: '交易金額太細，請增加股數。' };
  }

  const fees = calculateFutuUsOrderFees({ side, shares, price: fillPrice });
  const existing = account.positions[symbol];
  const nextPositions = { ...account.positions };
  let nextCash = account.cash;
  let nextRealizedPnl = account.realizedPnl;
  const nextTotalFees = roundMoney((account.totalFees ?? 0) + fees.total);
  let fillRealizedPnl: number | null = null;
  let netCashDelta = 0;

  if (side === 'BUY') {
    const totalCashRequired = roundMoney(orderTotal + fees.total);
    if (totalCashRequired > account.cash + 0.0001) {
      return {
        ok: false,
        error: `可用現金不足（成交 ${formatUsd(orderTotal)} + 手續費 ${formatUsd(fees.total)} = 需付 ${formatUsd(totalCashRequired)}，目前可用 ${formatUsd(account.cash)}）。`,
      };
    }

    nextCash = roundMoney(Math.max(0, account.cash - totalCashRequired));
    netCashDelta = roundMoney(-totalCashRequired);

    if (existing) {
      const totalShares = roundShares(existing.shares + shares);
      const totalCost = existing.shares * existing.avgCost + totalCashRequired;
      const nextAvgCost = roundUnitCost(totalCost / totalShares);
      nextPositions[symbol] = {
        ...existing,
        name: quote.name || existing.name,
        shares: totalShares,
        avgCost: nextAvgCost,
        updatedAt: now,
      };
    } else {
      nextPositions[symbol] = {
        symbol,
        name: quote.name || symbol,
        shares,
        avgCost: roundUnitCost(totalCashRequired / shares),
        updatedAt: now,
      };
    }
  } else {
    if (!existing || existing.shares <= 0) {
      return { ok: false, error: `目前帳戶並未持有 ${symbol}，無法沽出。` };
    }
    if (shares > existing.shares + 0.00001) {
      return {
        ok: false,
        error: `可沽股數不足（目前持有 ${formatShares(existing.shares)} 股 ${symbol}）。`,
      };
    }

    const netProceeds = roundMoney(orderTotal - fees.total);
    if (account.cash + netProceeds < -0.0001) {
      return {
        ok: false,
        error: `沽出金額不足以支付交易費用（成交 ${formatUsd(orderTotal)}，手續費 ${formatUsd(fees.total)}），且帳戶現金不足。`,
      };
    }

    const remainingShares = roundShares(existing.shares - shares);
    fillRealizedPnl = roundMoney(netProceeds - existing.avgCost * shares);
    nextRealizedPnl = roundMoney(account.realizedPnl + fillRealizedPnl);
    nextCash = roundMoney(Math.max(0, account.cash + netProceeds));
    netCashDelta = netProceeds;

    if (remainingShares <= 0.00001) {
      delete nextPositions[symbol];
    } else {
      nextPositions[symbol] = {
        ...existing,
        shares: remainingShares,
        updatedAt: now,
      };
    }
  }

  const fill: TradeFill = {
    id: `${account.id}-${now}-${Math.random().toString(36).slice(2, 7)}`,
    accountId: account.id,
    symbol,
    name: quote.name || symbol,
    side,
    shares,
    price: fillPrice,
    total: orderTotal,
    fees,
    netCashDelta,
    realizedPnl: fillRealizedPnl,
    quoteSource: quote.source,
    executedAt: now,
    ...(params.note ? { note: params.note } : {}),
    ...(params.actor ? { actor: params.actor } : {}),
    ...(params.clientOrderId ? { clientOrderId: params.clientOrderId } : {}),
  };

  const nextWatchlist = account.watchlist.includes(symbol)
    ? account.watchlist
    : [symbol, ...account.watchlist];

  const nextAccount: AccountState = {
    ...account,
    cash: nextCash,
    realizedPnl: nextRealizedPnl,
    totalFees: nextTotalFees,
    positions: nextPositions,
    fills: [fill, ...account.fills],
    watchlist: nextWatchlist,
    updatedAt: now,
  };

  return {
    ok: true,
    account: nextAccount,
    fill,
  };
}

export function evaluateAccount(
  account: AccountState,
  quotes: Record<string, StockQuote>,
): AccountValuation {
  const positionList = Object.values(account.positions);
  let marketValue = 0;
  let totalCostBasis = 0;
  let hasAllLiveQuotes = true;

  const rawHoldings = positionList.map((position) => {
    const quote = quotes[position.symbol] ?? null;
    const hasLiveQuote = Boolean(quote && Number.isFinite(quote.price) && quote.price > 0);
    if (!hasLiveQuote) {
      hasAllLiveQuotes = false;
    }

    const costBasis = roundMoney(position.shares * position.avgCost);
    const mv = hasLiveQuote && quote ? roundMoney(position.shares * quote.price) : costBasis;
    const unrealizedPnl = hasLiveQuote ? roundMoney(mv - costBasis) : 0;
    const unrealizedPnlPercent =
      hasLiveQuote && costBasis > 0
        ? Number(((unrealizedPnl / costBasis) * 100).toFixed(2))
        : 0;

    marketValue = roundMoney(marketValue + mv);
    totalCostBasis = roundMoney(totalCostBasis + costBasis);

    return {
      position,
      quote,
      hasLiveQuote,
      marketValue: mv,
      costBasis,
      unrealizedPnl,
      unrealizedPnlPercent,
      weightPercent: 0,
    };
  });

  const totalEquity = roundMoney(account.cash + marketValue);
  const holdings: PositionValuation[] = rawHoldings
    .map((item) => ({
      ...item,
      weightPercent:
        totalEquity > 0 ? Number(((item.marketValue / totalEquity) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.marketValue - a.marketValue);

  const unrealizedPnl = roundMoney(marketValue - totalCostBasis);
  const totalPnl = roundMoney(totalEquity - account.startingCash);
  const totalPnlPercent =
    account.startingCash > 0
      ? Number(((totalPnl / account.startingCash) * 100).toFixed(2))
      : 0;
  const feeBreakdown = aggregateFeeBreakdowns(account.fills.map((fill) => fill.fees));
  const totalFees = roundMoney(
    typeof account.totalFees === 'number' && Number.isFinite(account.totalFees)
      ? Math.max(account.totalFees, feeBreakdown.total)
      : feeBreakdown.total,
  );

  return {
    cash: roundMoney(account.cash),
    marketValue,
    totalEquity,
    startingCash: account.startingCash,
    unrealizedPnl,
    realizedPnl: roundMoney(account.realizedPnl),
    totalFees,
    feeBreakdown,
    totalPnl,
    totalPnlPercent,
    hasAllLiveQuotes,
    holdings,
  };
}
