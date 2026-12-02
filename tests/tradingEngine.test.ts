import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_PROFILES,
  STARTING_CASH_USD,
  createInitialAccountsRecord,
} from '../src/data/accounts';
import {
  calculateFutuUsOrderFees,
  evaluateAccount,
  executeMarketOrder,
  roundMoney,
} from '../src/lib/tradingEngine';
import type { StockQuote } from '../src/types/trading';

function makeQuote(symbol: string, price: number): StockQuote {
  return {
    symbol,
    name: `${symbol} Inc.`,
    exchange: 'NASDAQ',
    currency: 'USD',
    price,
    previousClose: price,
    change: 0,
    changePercent: 0,
    dayHigh: price,
    dayLow: price,
    sparkline: [price, price],
    marketTime: 1_700_000_000_000,
    source: 'cnbc-delayed',
  };
}

describe('PaperDesk virtual securities engine (with Futu HK US fees)', () => {
  it('initializes all four fixed accounts independently with $3,000 USD cash and $0 totalFees', () => {
    expect(STARTING_CASH_USD).toBe(3_000);
    const names = ACCOUNT_PROFILES.map((p) => p.name);
    expect(names).toEqual(['段永平', '彼得・蒂爾', '巴菲特', '佩洛西']);

    const accounts = createInitialAccountsRecord();
    for (const profile of ACCOUNT_PROFILES) {
      expect(accounts[profile.id].startingCash).toBe(3_000);
      expect(accounts[profile.id].cash).toBe(3_000);
      expect(accounts[profile.id].totalFees).toBe(0);
      expect(Object.keys(accounts[profile.id].positions)).toHaveLength(0);
      expect(accounts[profile.id].fills).toHaveLength(0);
    }
  });

  it('executes buy & sell orders deducting Futu HK fees, reconciling equity, cost basis, and realized/unrealized P/L to the cent', () => {
    const accounts = createInitialAccountsRecord();
    const nvda100 = makeQuote('NVDA', 100);
    const nvda150 = makeQuote('NVDA', 150);
    const nvda200 = makeQuote('NVDA', 200);

    // 1. Account 1 (段永平) buys 10 NVDA @ $100
    // Notional $1,000 + fees ($0.99 comm + $1.00 platform + $0.03 settlement = $2.02) = $1,002.02
    const buy1 = executeMarketOrder({
      account: accounts.duan,
      quote: nvda100,
      side: 'BUY',
      shares: 10,
      now: 1000,
    });
    expect(buy1.ok).toBe(true);
    if (!buy1.ok) return;
    accounts.duan = buy1.account;

    expect(buy1.fill.fees.commission).toBe(0.99);
    expect(buy1.fill.fees.platformFee).toBe(1.0);
    expect(buy1.fill.fees.settlementFee).toBe(0.03);
    expect(buy1.fill.fees.secFee).toBe(0);
    expect(buy1.fill.fees.total).toBe(2.02);
    expect(buy1.fill.netCashDelta).toBe(-1_002.02);
    expect(accounts.duan.cash).toBe(1_997.98);
    expect(accounts.duan.totalFees).toBe(2.02);
    expect(accounts.duan.positions.NVDA.shares).toBe(10);
    expect(accounts.duan.positions.NVDA.avgCost).toBe(100.202);

    // Other accounts remain untouched at $3,000
    expect(accounts.thiel.cash).toBe(3_000);
    expect(accounts.buffett.cash).toBe(3_000);
    expect(accounts.pelosi.cash).toBe(3_000);

    // 2. Buy 10 more NVDA @ $150 -> Notional $1,500 + fees $2.02 = $1,502.02
    // Total cash = 1997.98 - 1502.02 = $495.96; total cost = 1002.02 + 1502.02 = $2,504.04; avgCost = $125.202
    const buy2 = executeMarketOrder({
      account: accounts.duan,
      quote: nvda150,
      side: 'BUY',
      shares: 10,
      now: 2000,
    });
    expect(buy2.ok).toBe(true);
    if (!buy2.ok) return;
    accounts.duan = buy2.account;

    expect(accounts.duan.cash).toBe(495.96);
    expect(accounts.duan.totalFees).toBe(4.04);
    expect(accounts.duan.positions.NVDA.shares).toBe(20);
    expect(accounts.duan.positions.NVDA.avgCost).toBe(125.202);

    // 3. Sell 5 NVDA @ $200 -> Notional $1,000
    // Sell fees: $0.99 comm + $1.00 platform + $0.02 settlement (5*0.003=0.015->0.02) + $0.03 SEC (1000*0.0000206=0.0206->0.03) = $2.04
    // Net proceeds = $997.96; cash = 495.96 + 997.96 = $1,493.92
    // Cost of 5 shares = 5 * 125.202 = $626.01; realized P/L = 997.96 - 626.01 = +$371.95
    const sell1 = executeMarketOrder({
      account: accounts.duan,
      quote: nvda200,
      side: 'SELL',
      shares: 5,
      now: 3000,
    });
    expect(sell1.ok).toBe(true);
    if (!sell1.ok) return;
    accounts.duan = sell1.account;

    expect(sell1.fill.fees).toEqual(
      calculateFutuUsOrderFees({ side: 'SELL', shares: 5, price: 200 }),
    );
    expect(sell1.fill.fees.total).toBe(2.04);
    expect(sell1.fill.netCashDelta).toBe(997.96);
    expect(accounts.duan.cash).toBe(1_493.92);
    expect(accounts.duan.totalFees).toBe(6.08);
    expect(accounts.duan.positions.NVDA.shares).toBe(15);
    expect(accounts.duan.realizedPnl).toBe(371.95);
    expect(sell1.fill.realizedPnl).toBe(371.95);

    // Evaluate portfolio @ $200:
    // MV = 15 * 200 = $3,000; equity = 1493.92 + 3000 = $4,493.92
    // Remaining costBasis = 15 * 125.202 = $1,878.03; unrealizedPnl = 3000 - 1878.03 = +$1,121.97
    // Total PnL = 4493.92 - 3000 = +$1,493.92 === unrealized (1121.97) + realized (371.95) === gross ($1,500) - fees ($6.08)!
    const valuation = evaluateAccount(accounts.duan, { NVDA: nvda200 });
    expect(valuation.hasAllLiveQuotes).toBe(true);
    expect(valuation.marketValue).toBe(3_000);
    expect(valuation.totalEquity).toBe(4_493.92);
    expect(valuation.unrealizedPnl).toBe(1_121.97);
    expect(valuation.realizedPnl).toBe(371.95);
    expect(valuation.totalFees).toBe(6.08);
    expect(valuation.feeBreakdown.total).toBe(6.08);
    expect(valuation.feeBreakdown.commission).toBe(2.97);
    expect(valuation.feeBreakdown.platformFee).toBe(3.0);
    expect(valuation.feeBreakdown.settlementFee).toBe(0.08);
    expect(valuation.feeBreakdown.secFee).toBe(0.03);
    expect(valuation.totalPnl).toBe(1_493.92);
    expect(roundMoney(valuation.unrealizedPnl + valuation.realizedPnl)).toBe(valuation.totalPnl);
  });

  it('rejects BUY when cash covers notional ($3,000) but not notional + fees ($3,002.01)', () => {
    const accounts = createInitialAccountsRecord();
    const cost = makeQuote('COST', 1_000);

    // 3 shares @ $1,000 = $3,000 notional + $2.00 fees = $3,002.00 > $3,000 cash -> must reject!
    const exactNotionalNoFeeRoom = executeMarketOrder({
      account: accounts.buffett,
      quote: cost,
      side: 'BUY',
      shares: 3,
    });
    expect(exactNotionalNoFeeRoom.ok).toBe(false);
    if (!exactNotionalNoFeeRoom.ok) {
      expect(exactNotionalNoFeeRoom.error).toContain('手續費');
    }

    const noShares = executeMarketOrder({
      account: accounts.buffett,
      quote: cost,
      side: 'SELL',
      shares: 1,
    });
    expect(noShares.ok).toBe(false);

    const noQuote = executeMarketOrder({
      account: accounts.buffett,
      quote: null,
      side: 'BUY',
      shares: 1,
    });
    expect(noQuote.ok).toBe(false);
    if (!noQuote.ok) {
      expect(noQuote.error).toContain('報價暫時不可用');
    }
  });

  it('does not fabricate mock quotes when evaluating holdings without a live quote', () => {
    const accounts = createInitialAccountsRecord();
    const buy = executeMarketOrder({
      account: accounts.duan,
      quote: makeQuote('AAPL', 351.19),
      side: 'BUY',
      shares: 5,
    });
    expect(buy.ok).toBe(true);
    if (!buy.ok) return;

    // 5 * 351.19 = 1755.95 + $2.01 fees ($0.99 + $1.00 + $0.02) = $1,757.96 cost basis
    const valuation = evaluateAccount(buy.account, {});
    expect(valuation.hasAllLiveQuotes).toBe(false);
    expect(valuation.holdings[0].quote).toBeNull();
    expect(valuation.holdings[0].hasLiveQuote).toBe(false);
    expect(valuation.holdings[0].marketValue).toBe(1_757.96);
    expect(valuation.holdings[0].unrealizedPnl).toBe(0);
    expect(valuation.totalFees).toBe(2.01);
  });
});
