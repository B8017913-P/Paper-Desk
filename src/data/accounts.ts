import {
  ACCOUNT_MAP,
  ACCOUNT_PROFILES,
  CANONICAL_APP_ORIGIN,
  LEDGER_SCHEMA_VERSION,
  LEGACY_STARTING_CASH_USD,
  STARTING_CASH_USD,
  STORAGE_KEY,
  VALID_ACCOUNT_IDS,
  buildAccountDeepLink,
  getAccountBindingDescriptor,
  isAccountId,
  resolveAccountId,
} from '../../server/accountRegistry';
import type { AccountId, AccountState } from '../types/trading';

export {
  ACCOUNT_MAP,
  ACCOUNT_PROFILES,
  CANONICAL_APP_ORIGIN,
  LEDGER_SCHEMA_VERSION,
  LEGACY_STARTING_CASH_USD,
  STARTING_CASH_USD,
  STORAGE_KEY,
  VALID_ACCOUNT_IDS,
  buildAccountDeepLink,
  getAccountBindingDescriptor,
  isAccountId,
  resolveAccountId,
};

export function createInitialAccountState(id: AccountId): AccountState {
  const profile = ACCOUNT_MAP[id];
  return {
    id,
    startingCash: STARTING_CASH_USD,
    cash: STARTING_CASH_USD,
    realizedPnl: 0,
    totalFees: 0,
    positions: {},
    fills: [],
    watchlist: [...profile.defaultWatchlist],
    updatedAt: Date.now(),
  };
}

export function createInitialAccountsRecord(): Record<AccountId, AccountState> {
  return {
    duan: createInitialAccountState('duan'),
    thiel: createInitialAccountState('thiel'),
    buffett: createInitialAccountState('buffett'),
    pelosi: createInitialAccountState('pelosi'),
  };
}
