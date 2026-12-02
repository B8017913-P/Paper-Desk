export type FeeOrderSide = 'BUY' | 'SELL';

export const FEE_MODEL_ID = 'futu-hk-us-fixed' as const;

/**
 * Futu Securities (Hong Kong) US Stock & ETF Fee Schedule — Fixed Platform Plan.
 * Reference: https://www.futuhk.com/support/topic2_283 (verified 2026-12-02)
 * - Commission: $0.0049/share, min $0.99/order, max 0.5% of trade value (min $0.99 takes precedence).
 *   Applied uniformly to all orders (including fractional <1 share) so PaperDesk never charges $0 commission.
 * - Platform Fee (Fixed): $0.005/share, min $1.00/order, max 0.5% of trade value (min $1.00 takes precedence).
 * - Settlement Fee (NSCC/DTC): $0.003/share (rounded up to nearest $0.01, min $0.01).
 * - SEC Section 31 Fee (SELL only): $0.0000206 * trade value ($20.60 per $1M, effective 2026-04-04), min $0.01 (rounded up to $0.01).
 * - FINRA TAF (SELL only): $0.00/share during FINRA Q4 2026 temporary pause (2026-10-01 to 2026-12-31;
 *   resumes $0.000195/share, min $0.01, max $9.79/trade on 2027-01-01 per SR-FINRA-2026-020).
 */
export const FUTU_HK_US_FEE_SCHEDULE = {
  model: FEE_MODEL_ID,
  labelZh: '富途香港美股標準（固定式）',
  labelEn: 'Futu HK US Equities (Fixed Plan)',
  effectiveAsOf: '2026-12-02',
  currency: 'USD',
  commissionRatePerShare: 0.0049,
  commissionMinUsd: 0.99,
  commissionMaxPctOfNotional: 0.005,
  platformRatePerShare: 0.005,
  platformMinUsd: 1.0,
  platformMaxPctOfNotional: 0.005,
  settlementRatePerShare: 0.003,
  settlementMinUsd: 0.01,
  secRatePerDollarSell: 0.0000206,
  secMinUsdSell: 0.01,
  tafRatePerShareSell: 0,
  tafMinUsdSell: 0.01,
  tafMaxUsdSell: 9.79,
  tafStatusNote: 'FINRA 2026 Q4 暫免（2026-10-01 至 2026-12-31；2027-01-01 恢復 $0.000195/股，上限 $9.79）',
} as const;

export interface TradeFeeBreakdown {
  model: typeof FEE_MODEL_ID;
  commission: number;
  platformFee: number;
  settlementFee: number;
  secFee: number;
  tafFee: number;
  total: number;
}

export function roundCent(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Round positive USD fee amounts up to the nearest $0.01 without IEEE-754 float drift
 * (e.g. 10 * 0.003 = 0.03 stays 0.03, while 1 * 0.003 = 0.003 rounds up to 0.01).
 */
export function ceilCent(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  const scaled = Math.round(value * 1e8) / 1e6;
  return Math.ceil(scaled) / 100;
}

export function createZeroFeeBreakdown(): TradeFeeBreakdown {
  return {
    model: FEE_MODEL_ID,
    commission: 0,
    platformFee: 0,
    settlementFee: 0,
    secFee: 0,
    tafFee: 0,
    total: 0,
  };
}

export function calculateFutuUsOrderFees(params: {
  side: FeeOrderSide;
  shares: number;
  price: number;
}): TradeFeeBreakdown {
  const { side, shares, price } = params;

  if (!Number.isFinite(shares) || shares <= 0 || !Number.isFinite(price) || price <= 0) {
    return createZeroFeeBreakdown();
  }

  const s = FUTU_HK_US_FEE_SCHEDULE;
  const notional = roundCent(shares * price);

  const rawCommission = shares * s.commissionRatePerShare;
  const maxCommissionByPct = notional * s.commissionMaxPctOfNotional;
  const commission = roundCent(
    Math.max(s.commissionMinUsd, Math.min(rawCommission, maxCommissionByPct)),
  );

  const rawPlatform = shares * s.platformRatePerShare;
  const maxPlatformByPct = notional * s.platformMaxPctOfNotional;
  const platformFee = roundCent(
    Math.max(s.platformMinUsd, Math.min(rawPlatform, maxPlatformByPct)),
  );

  const settlementFee = Math.max(s.settlementMinUsd, ceilCent(shares * s.settlementRatePerShare));

  const secFee =
    side === 'SELL'
      ? Math.max(s.secMinUsdSell, ceilCent(notional * s.secRatePerDollarSell))
      : 0;

  const tafFee =
    side === 'SELL' && s.tafRatePerShareSell > 0
      ? Math.min(
          s.tafMaxUsdSell,
          Math.max(s.tafMinUsdSell, ceilCent(shares * s.tafRatePerShareSell)),
        )
      : 0;

  const total = roundCent(commission + platformFee + settlementFee + secFee + tafFee);

  return {
    model: FEE_MODEL_ID,
    commission,
    platformFee,
    settlementFee,
    secFee,
    tafFee,
    total,
  };
}

export function computeMaxAffordableBuyShares(params: {
  cash: number;
  price: number;
  wholeSharesOnly?: boolean;
}): number {
  const { cash, price, wholeSharesOnly = false } = params;
  if (!Number.isFinite(cash) || cash <= 0 || !Number.isFinite(price) || price <= 0) {
    return 0;
  }

  const fillPrice = roundCent(price);
  if (fillPrice <= 0) return 0;

  const scale = wholeSharesOnly ? 1 : 10_000;
  let low = 0;
  let high = Math.floor((cash / fillPrice) * scale);

  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidateShares = mid / scale;
    const notional = roundCent(candidateShares * fillPrice);
    const fees = calculateFutuUsOrderFees({ side: 'BUY', shares: candidateShares, price: fillPrice });
    const required = roundCent(notional + fees.total);

    if (required <= cash + 0.0001) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return low / scale;
}

export function aggregateFeeBreakdowns(
  breakdowns: ReadonlyArray<TradeFeeBreakdown | null | undefined>,
): TradeFeeBreakdown {
  let commission = 0;
  let platformFee = 0;
  let settlementFee = 0;
  let secFee = 0;
  let tafFee = 0;

  for (const item of breakdowns) {
    if (!item) continue;
    commission = roundCent(commission + (Number.isFinite(item.commission) ? item.commission : 0));
    platformFee = roundCent(platformFee + (Number.isFinite(item.platformFee) ? item.platformFee : 0));
    settlementFee = roundCent(
      settlementFee + (Number.isFinite(item.settlementFee) ? item.settlementFee : 0),
    );
    secFee = roundCent(secFee + (Number.isFinite(item.secFee) ? item.secFee : 0));
    tafFee = roundCent(tafFee + (Number.isFinite(item.tafFee) ? item.tafFee : 0));
  }

  return {
    model: FEE_MODEL_ID,
    commission,
    platformFee,
    settlementFee,
    secFee,
    tafFee,
    total: roundCent(commission + platformFee + settlementFee + secFee + tafFee),
  };
}
