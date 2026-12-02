import { describe, expect, it } from 'vitest';
import { ACCOUNT_PROFILES, STARTING_CASH_USD, createInitialAccountsRecord } from '../src/data/accounts';
import { buildDeterministicMockQuote } from '../src/data/symbols';
import { evaluateAccount, executeMarketOrder } from '../src/lib/tradingEngine';

describe('PaperDesk virtual securities engine', () => {
  it('initializes all four fixed accounts independently with $1,000,000 USD cash', () => {
    const names = ACCOUNT_PROFILES.map((p) => p.name);
    expect(names).toEqual(['段永平', '彼得・蒂爾', '巴菲特', '佩洛西']);

    const accounts = createInitialAccountsRecord();
    for (const profile of ACCOUNT_PROFILES) {
      expect(accounts[profile.id].cash).toBe(STARTING_CASH_USD);
      expect(Object.keys(accounts[profile.id].positions)).toHaveLength(0);
      expect(accounts[profile.id].fills).toHaveLength(0);
    }
  });

  it('executes buy & sell orders with accurate average cost and realized P/L without leaking across accounts', () => {
    const accounts = createInitialAccountsRecord();
    const nvda100 = { ...buildDeterministicMockQuote('NVDA'), price: 100 };
    const nvda150 = { ...buildDeterministicMockQuote('NVDA'), price: 150 };
    const nvda200 = { ...buildDeterministicMockQuote('NVDA'), price: 200 };

    // Account 1 (段永平) buys 100 NVDA @ $100
    const buy1 = executeMarketOrder({
      account: accounts.duan,
      quote: nvda100,
      side: 'BUY',
      shares: 100,
      now: 1000,
    });
    expect(buy1.ok).toBe(true);
    if (!buy1.ok) return;
    accounts.duan = buy1.account;

    expect(accounts.duan.cash).toBe(990_000);
    expect(accounts.duan.positions.NVDA.shares).toBe(100);
    expect(accounts.duan.positions.NVDA.avgCost).toBe(100);

    // Other accounts remain untouched
    expect(accounts.thiel.cash).toBe(1_000_000);
    expect(accounts.buffett.cash).toBe(1_000_000);
    expect(accounts.pelosi.cash).toBe(1_000_000);

    // Buy 100 more NVDA @ $150 -> avg cost = $125
    const buy2 = executeMarketOrder({
      account: accounts.duan,
      quote: nvda150,
      side: 'BUY',
      shares: 100,
      now: 2000,
    });
    expect(buy2.ok).toBe(true);
    if (!buy2.ok) return;
    accounts.duan = buy2.account;

    expect(accounts.duan.cash).toBe(975_000);
    expect(accounts.duan.positions.NVDA.shares).toBe(200);
    expect(accounts.duan.positions.NVDA.avgCost).toBe(125);

    // Sell 50 NVDA @ $200 -> realized P/L = (200 - 125) * 50 = +3,750
    const sell1 = executeMarketOrder({
      account: accounts.duan,
      quote: nvda200,
      side: 'SELL',
      shares: 50,
      now: 3000,
    });
    expect(sell1.ok).toBe(true);
    if (!sell1.ok) return;
    accounts.duan = sell1.account;

    expect(accounts.duan.cash).toBe(985_000);
    expect(accounts.duan.positions.NVDA.shares).toBe(150);
    expect(accounts.duan.realizedPnl).toBe(3_750);
    expect(sell1.fill.realizedPnl).toBe(3_750);

    // Evaluate portfolio @ $200: MV = 150 * 200 = 30,000; equity = 1,015,000; total PnL = +15,000
    const valuation = evaluateAccount(accounts.duan, { NVDA: nvda200 });
    expect(valuation.marketValue).toBe(30_000);
    expect(valuation.totalEquity).toBe(1_015_000);
    expect(valuation.unrealizedPnl).toBe(11_250);
    expect(valuation.realizedPnl).toBe(3_750);
    expect(valuation.totalPnl).toBe(15_000);
  });

  it('rejects insufficient cash and overselling', () => {
    const accounts = createInitialAccountsRecord();
    const expensive = { ...buildDeterministicMockQuote('COST'), price: 1_000 };

    const tooMuch = executeMarketOrder({
      account: accounts.buffett,
      quote: expensive,
      side: 'BUY',
      shares: 1_001,
    });
    expect(tooMuch.ok).toBe(false);

    const noShares = executeMarketOrder({
      account: accounts.buffett,
      quote: expensive,
      side: 'SELL',
      shares: 1,
    });
    expect(noShares.ok).toBe(false);
  });
});
