import {
  CANONICAL_APP_ORIGIN,
  buildAccountDeepLink,
  resolveAccountId,
} from '../../server/accountRegistry';
import type { AccountId } from '../types/trading';

export type AccountRouteResolution =
  | {
      kind: 'matched';
      accountId: AccountId;
      rawParam: string;
      locked: boolean;
      isAlias: boolean;
    }
  | {
      kind: 'invalid';
      rawParam: string;
      locked: boolean;
    }
  | {
      kind: 'none';
      locked: false;
    };

function isTruthyLockFlag(value: string | null): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

export function parseAccountRoute(search: string): AccountRouteResolution {
  const params = new URLSearchParams(search);
  const rawAccount = params.get('account') ?? params.get('seat');
  const locked = isTruthyLockFlag(params.get('lock') ?? params.get('locked'));

  if (rawAccount === null || rawAccount.trim() === '') {
    return { kind: 'none', locked: false };
  }

  const trimmed = rawAccount.trim();
  const resolved = resolveAccountId(trimmed);
  if (!resolved) {
    return { kind: 'invalid', rawParam: trimmed, locked };
  }

  return {
    kind: 'matched',
    accountId: resolved,
    rawParam: trimmed,
    locked,
    isAlias: trimmed.toLowerCase() !== resolved,
  };
}

export function syncAccountUrl(
  accountId: AccountId | null,
  options?: { lock?: boolean },
): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('seat');
    url.searchParams.delete('locked');

    if (accountId) {
      url.searchParams.set('account', accountId);
      if (options?.lock) {
        url.searchParams.set('lock', '1');
      } else {
        url.searchParams.delete('lock');
      }
    } else {
      url.searchParams.delete('account');
      url.searchParams.delete('lock');
    }

    const nextPath = `${url.pathname}${url.search}${url.hash}`;
    const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextPath !== currentPath) {
      window.history.replaceState(null, '', nextPath);
    }
  } catch {
    // Ignore history API restrictions in embedded/sandboxed frames.
  }
}

export function buildCurrentOriginDeepLink(accountId: AccountId, lock = false): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null'
      ? window.location.origin
      : CANONICAL_APP_ORIGIN;
  return buildAccountDeepLink(accountId, { origin, lock });
}
