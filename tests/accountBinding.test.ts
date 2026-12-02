import { describe, expect, it } from 'vitest';
import { GET as getAccountsApi } from '../api/accounts';
import {
  CANONICAL_APP_ORIGIN,
  LEDGER_SCHEMA_VERSION,
  LEGACY_STARTING_CASH_USD,
  STARTING_CASH_USD,
  STORAGE_KEY,
  createInitialAccountsRecord,
  resolveAccountId,
} from '../src/data/accounts';
import { parseAccountRoute } from '../src/lib/accountRouting';
import {
  LocalStoragePortfolioRepository,
  buildAccountSnapshotExport,
  migrateRawLedgerState,
  parseAccountSnapshotImport,
} from '../src/lib/storage';

describe('PaperDesk account deep links, migration, and JSON binding API', () => {
  it('resolves canonical account IDs, til alias, and Chinese names', () => {
    expect(resolveAccountId('duan')).toBe('duan');
    expect(resolveAccountId('thiel')).toBe('thiel');
    expect(resolveAccountId('til')).toBe('thiel');
    expect(resolveAccountId('TIL')).toBe('thiel');
    expect(resolveAccountId('buffett')).toBe('buffett');
    expect(resolveAccountId('pelosi')).toBe('pelosi');
    expect(resolveAccountId('段永平')).toBe('duan');
    expect(resolveAccountId('彼得・蒂爾')).toBe('thiel');
    expect(resolveAccountId('彼得蒂爾')).toBe('thiel');
    expect(resolveAccountId('巴菲特')).toBe('buffett');
    expect(resolveAccountId('佩洛西')).toBe('pelosi');
    expect(resolveAccountId('unknown')).toBeNull();
    expect(resolveAccountId('a'.repeat(65))).toBeNull();
  });

  it('parses deep-link query params including lock flag and invalid values', () => {
    expect(parseAccountRoute('?account=duan')).toEqual({
      kind: 'matched',
      accountId: 'duan',
      rawParam: 'duan',
      locked: false,
      isAlias: false,
    });

    expect(parseAccountRoute('?account=til&lock=1')).toEqual({
      kind: 'matched',
      accountId: 'thiel',
      rawParam: 'til',
      locked: true,
      isAlias: true,
    });

    expect(parseAccountRoute('?account=wrong-person')).toEqual({
      kind: 'invalid',
      rawParam: 'wrong-person',
      locked: false,
    });

    expect(parseAccountRoute('')).toEqual({
      kind: 'none',
      locked: false,
    });
  });

  it('migrates untouched schema v1 $1,000,000 accounts to $3,000 while preserving active trades, and resets to $3,000', () => {
    const legacyV1 = {
      schemaVersion: 1,
      activeAccountId: 'pelosi',
      hasEnteredWorkspace: true,
      accounts: {
        duan: {
          id: 'duan',
          startingCash: LEGACY_STARTING_CASH_USD,
          cash: LEGACY_STARTING_CASH_USD,
          realizedPnl: 0,
          positions: {},
          fills: [],
          watchlist: ['AAPL', 'BRK.B'],
          updatedAt: 1000,
        },
        thiel: {
          id: 'thiel',
          startingCash: LEGACY_STARTING_CASH_USD,
          cash: 990_000,
          realizedPnl: 0,
          positions: {
            PLTR: {
              symbol: 'PLTR',
              name: 'Palantir',
              shares: 100,
              avgCost: 100,
              updatedAt: 1000,
            },
          },
          fills: [
            {
              id: 'thiel-1',
              accountId: 'thiel',
              symbol: 'PLTR',
              name: 'Palantir',
              side: 'BUY',
              shares: 100,
              price: 100,
              total: 10_000,
              realizedPnl: null,
              quoteSource: 'cnbc-delayed',
              executedAt: 1000,
            },
          ],
          watchlist: ['PLTR'],
          updatedAt: 1000,
        },
      },
    };

    const { state, migrated } = migrateRawLedgerState(legacyV1);
    expect(migrated).toBe(true);
    expect(state.schemaVersion).toBe(LEDGER_SCHEMA_VERSION);

    // Untouched legacy accounts migrated to $3,000
    expect(state.accounts.duan.startingCash).toBe(STARTING_CASH_USD);
    expect(state.accounts.duan.cash).toBe(STARTING_CASH_USD);
    expect(state.accounts.duan.watchlist).toEqual(['AAPL', 'BRK.B']);
    expect(state.accounts.buffett.cash).toBe(STARTING_CASH_USD);
    expect(state.accounts.pelosi.cash).toBe(STARTING_CASH_USD);

    // Legacy account with active trade preserved intact until explicitly reset
    expect(state.accounts.thiel.cash).toBe(990_000);
    expect(state.accounts.thiel.positions.PLTR.shares).toBe(100);

    // Resetting an account always resets to $3,000
    const repo = new LocalStoragePortfolioRepository();
    const afterReset = repo.resetAccount(state, 'thiel');
    expect(afterReset.accounts.thiel.startingCash).toBe(3_000);
    expect(afterReset.accounts.thiel.cash).toBe(3_000);
    expect(Object.keys(afterReset.accounts.thiel.positions)).toHaveLength(0);
    expect(afterReset.accounts.thiel.fills).toHaveLength(0);
  });

  it('exports localStorage-compatible account snapshot JSON and blocks cross-persona imports', () => {
    const accounts = createInitialAccountsRecord();
    accounts.duan.cash = 2_250;
    accounts.duan.positions.AAPL = {
      symbol: 'AAPL',
      name: 'Apple Inc.',
      shares: 2.5,
      avgCost: 300,
      updatedAt: 5000,
    };

    const snapshot = buildAccountSnapshotExport(accounts.duan, { exportedAt: 9999 });
    expect(snapshot.format).toBe('paperdesk-account-snapshot');
    expect(snapshot.storageKey).toBe(STORAGE_KEY);
    expect(snapshot.accountId).toBe('duan');
    expect(snapshot.deepLink).toBe(`${CANONICAL_APP_ORIGIN}/?account=duan`);
    expect(snapshot.localStoragePatch.accounts.duan?.cash).toBe(2_250);

    const serialized = JSON.stringify(snapshot);

    // Importing into matching persona succeeds
    const validImport = parseAccountSnapshotImport(serialized, 'duan');
    expect(validImport.ok).toBe(true);
    if (validImport.ok) {
      expect(validImport.account.cash).toBe(2_250);
      expect(validImport.account.positions.AAPL.shares).toBe(2.5);
    }

    // Importing into wrong persona is blocked
    const wrongPersonaImport = parseAccountSnapshotImport(serialized, 'buffett');
    expect(wrongPersonaImport.ok).toBe(false);
    if (!wrongPersonaImport.ok) {
      expect(wrongPersonaImport.error).toContain('段永平');
      expect(wrongPersonaImport.error).toContain('巴菲特');
    }
  });

  it('serves GET /api/accounts registry, til alias lookup, and strict error codes', async () => {
    const allRes = await getAccountsApi(new Request('https://paper-desk-0440.apps.grok.bot/api/accounts'));
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as {
      startingCashUsd: number;
      storageKey: string;
      api: { feeSchedule: { model: string; commissionMinUsd: number; platformMinUsd: number } };
      accounts: Array<{ accountId: string; deepLink: string; lockedDeepLink: string }>;
    };
    expect(allBody.startingCashUsd).toBe(3_000);
    expect(allBody.storageKey).toBe(STORAGE_KEY);
    expect(allBody.api.feeSchedule.model).toBe('futu-hk-us-fixed');
    expect(allBody.api.feeSchedule.commissionMinUsd).toBe(0.99);
    expect(allBody.api.feeSchedule.platformMinUsd).toBe(1);
    expect(allBody.accounts.map((a) => a.accountId)).toEqual([
      'duan',
      'thiel',
      'buffett',
      'pelosi',
    ]);

    const tilRes = await getAccountsApi(
      new Request('https://paper-desk-0440.apps.grok.bot/api/accounts?account=til'),
    );
    expect(tilRes.status).toBe(200);
    const tilBody = (await tilRes.json()) as {
      resolvedFrom: string;
      account: { accountId: string; name: string; deepLink: string; aliasDeepLinks: string[] };
    };
    expect(tilBody.resolvedFrom).toBe('til');
    expect(tilBody.account.accountId).toBe('thiel');
    expect(tilBody.account.name).toBe('彼得・蒂爾');
    expect(tilBody.account.deepLink).toBe('https://paper-desk-0440.apps.grok.bot/?account=thiel');
    expect(tilBody.account.aliasDeepLinks).toContain(
      'https://paper-desk-0440.apps.grok.bot/?account=til',
    );

    const notFoundRes = await getAccountsApi(
      new Request('https://paper-desk-0440.apps.grok.bot/api/accounts?account=nobody'),
    );
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get('Cache-Control')).toBe('no-store');

    const tooLongRes = await getAccountsApi(
      new Request(`https://paper-desk-0440.apps.grok.bot/api/accounts?account=${'x'.repeat(70)}`),
    );
    expect(tooLongRes.status).toBe(400);
    expect(tooLongRes.headers.get('Cache-Control')).toBe('no-store');
  });
});
