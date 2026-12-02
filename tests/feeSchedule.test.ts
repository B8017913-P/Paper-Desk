import { describe, expect, it } from 'vitest';
import {
  FEE_MODEL_ID,
  FUTU_HK_US_FEE_SCHEDULE,
  aggregateFeeBreakdowns,
  calculateFutuUsOrderFees,
  ceilCent,
  computeMaxAffordableBuyShares,
} from '../server/feeSchedule';

describe('Futu HK US stock fee schedule (Fixed Plan)', () => {
  it('rounds positive sub-cent fees up cleanly without IEEE-754 drift', () => {
    expect(ceilCent(0)).toBe(0);
    expect(ceilCent(0.003)).toBe(0.01);
    expect(ceilCent(0.009)).toBe(0.01);
    expect(ceilCent(0.012)).toBe(0.02);
    expect(ceilCent(10 * 0.003)).toBe(0.03);
    expect(ceilCent(100 * 0.003)).toBe(0.3);
    expect(ceilCent(2600 * 0.0000206)).toBe(0.06);
  });

  it('applies minimum commission ($0.99), platform fee ($1.00), and settlement fee on typical BUY orders', () => {
    const buy10 = calculateFutuUsOrderFees({ side: 'BUY', shares: 10, price: 250 });
    expect(buy10).toEqual({
      model: FEE_MODEL_ID,
      commission: 0.99,
      platformFee: 1.0,
      settlementFee: 0.03,
      secFee: 0,
      tafFee: 0,
      total: 2.02,
    });
    expect(buy10.commission).toBeGreaterThan(0);

    const buy1 = calculateFutuUsOrderFees({ side: 'BUY', shares: 1, price: 350 });
    expect(buy1).toEqual({
      model: FEE_MODEL_ID,
      commission: 0.99,
      platformFee: 1.0,
      settlementFee: 0.01,
      secFee: 0,
      tafFee: 0,
      total: 2.0,
    });
  });

  it('adds SEC Section 31 fee on SELL orders ($20.60/$1M, min $0.01) while keeping FINRA TAF at $0.00 (2026 Q4 pause)', () => {
    // Small sell: $300 notional -> 300 * 0.0000206 = 0.00618 -> min $0.01
    const smallSell = calculateFutuUsOrderFees({ side: 'SELL', shares: 3, price: 100 });
    expect(smallSell).toEqual({
      model: FEE_MODEL_ID,
      commission: 0.99,
      platformFee: 1.0,
      settlementFee: 0.01,
      secFee: 0.01,
      tafFee: 0,
      total: 2.01,
    });

    // Larger sell: 10 shares @ $260 = $2,600 -> 2600 * 0.0000206 = 0.05356 -> $0.06
    const sell10 = calculateFutuUsOrderFees({ side: 'SELL', shares: 10, price: 260 });
    expect(sell10).toEqual({
      model: FEE_MODEL_ID,
      commission: 0.99,
      platformFee: 1.0,
      settlementFee: 0.03,
      secFee: 0.06,
      tafFee: 0,
      total: 2.08,
    });
    expect(FUTU_HK_US_FEE_SCHEDULE.secRatePerDollarSell).toBe(0.0000206);
  });

  it('scales per-share fees above minimums on larger share quantities', () => {
    // 500 shares @ $100 = $50,000 notional
    // Commission: 500 * 0.0049 = $2.45; Platform: 500 * 0.005 = $2.50; Settlement: 500 * 0.003 = $1.50
    const buy500 = calculateFutuUsOrderFees({ side: 'BUY', shares: 500, price: 100 });
    expect(buy500).toEqual({
      model: FEE_MODEL_ID,
      commission: 2.45,
      platformFee: 2.5,
      settlementFee: 1.5,
      secFee: 0,
      tafFee: 0,
      total: 6.45,
    });

    // SELL 500 shares @ $100 = $50,000 -> SEC = 50000 * 0.0000206 = $1.03
    const sell500 = calculateFutuUsOrderFees({ side: 'SELL', shares: 500, price: 100 });
    expect(sell500).toEqual({
      model: FEE_MODEL_ID,
      commission: 2.45,
      platformFee: 2.5,
      settlementFee: 1.5,
      secFee: 1.03,
      tafFee: 0,
      total: 7.48,
    });
  });

  it('enforces the 0.5% investor-protection cap on low-priced stocks with minimum taking precedence', () => {
    // 1,000 shares @ $0.50 = $500 notional -> 0.5% cap = $2.50 (< raw $4.90 / $5.00, > min $0.99 / $1.00)
    const pennyLarge = calculateFutuUsOrderFees({ side: 'BUY', shares: 1000, price: 0.5 });
    expect(pennyLarge.commission).toBe(2.5);
    expect(pennyLarge.platformFee).toBe(2.5);
    expect(pennyLarge.settlementFee).toBe(3.0);
    expect(pennyLarge.total).toBe(8.0);

    // 100 shares @ $1.00 = $100 notional -> 0.5% cap = $0.50, conflicts with minimums -> $0.99 & $1.00 apply
    const pennySmall = calculateFutuUsOrderFees({ side: 'BUY', shares: 100, price: 1.0 });
    expect(pennySmall.commission).toBe(0.99);
    expect(pennySmall.platformFee).toBe(1.0);
    expect(pennySmall.settlementFee).toBe(0.3);
    expect(pennySmall.total).toBe(2.29);
  });

  it('never charges $0 commission even on fractional (<1 share) orders', () => {
    const fracBuy = calculateFutuUsOrderFees({ side: 'BUY', shares: 0.25, price: 200 });
    expect(fracBuy.commission).toBe(0.99);
    expect(fracBuy.platformFee).toBe(1.0);
    expect(fracBuy.settlementFee).toBe(0.01);
    expect(fracBuy.total).toBe(2.0);

    const fracSell = calculateFutuUsOrderFees({ side: 'SELL', shares: 0.25, price: 200 });
    expect(fracSell.commission).toBe(0.99);
    expect(fracSell.platformFee).toBe(1.0);
    expect(fracSell.settlementFee).toBe(0.01);
    expect(fracSell.secFee).toBe(0.01);
    expect(fracSell.total).toBe(2.01);
  });

  it('computes max affordable BUY shares including Futu fees accurately', () => {
    // $3,000 cash @ $300/share: 10 shares would need $3,002.02 > $3,000, so whole max is 9 shares
    const wholeMax = computeMaxAffordableBuyShares({
      cash: 3_000,
      price: 300,
      wholeSharesOnly: true,
    });
    expect(wholeMax).toBe(9);

    // Fractional max: ~9.9932 shares -> notional + fees <= $3,000, while +0.0001 exceeds $3,000
    const fracMax = computeMaxAffordableBuyShares({
      cash: 3_000,
      price: 300,
      wholeSharesOnly: false,
    });
    const feesAtMax = calculateFutuUsOrderFees({ side: 'BUY', shares: fracMax, price: 300 });
    expect(Math.round((fracMax * 300 + feesAtMax.total) * 100) / 100).toBeLessThanOrEqual(3_000);

    const overShares = Math.round((fracMax + 0.0001) * 10_000) / 10_000;
    const feesOver = calculateFutuUsOrderFees({ side: 'BUY', shares: overShares, price: 300 });
    expect(Math.round((overShares * 300 + feesOver.total) * 100) / 100).toBeGreaterThan(3_000);
  });

  it('aggregates multiple fee breakdowns cleanly', () => {
    const f1 = calculateFutuUsOrderFees({ side: 'BUY', shares: 10, price: 250 });
    const f2 = calculateFutuUsOrderFees({ side: 'SELL', shares: 10, price: 260 });
    const sum = aggregateFeeBreakdowns([f1, f2]);
    expect(sum).toEqual({
      model: FEE_MODEL_ID,
      commission: 1.98,
      platformFee: 2.0,
      settlementFee: 0.06,
      secFee: 0.06,
      tafFee: 0,
      total: 4.1,
    });
  });
});
