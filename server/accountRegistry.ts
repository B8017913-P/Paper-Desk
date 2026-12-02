export type AccountId = 'duan' | 'thiel' | 'buffett' | 'pelosi';

export const STARTING_CASH_USD = 3_000;
export const LEGACY_STARTING_CASH_USD = 1_000_000;
export const STORAGE_KEY = 'paperdesk:v1:ledger';
export const LEDGER_SCHEMA_VERSION = 2;
export const CANONICAL_APP_ORIGIN = 'https://paper-desk-0440.apps.grok.bot';
export const MAX_ACCOUNT_PARAM_LENGTH = 64;

export interface AccountProfile {
  id: AccountId;
  name: string;
  englishName: string;
  monogram: string;
  tagline: string;
  focusLabel: string;
  accentColor: string;
  defaultWatchlist: string[];
  aliases: readonly string[];
}

export const ACCOUNT_PROFILES: readonly AccountProfile[] = [
  {
    id: 'duan',
    name: '段永平',
    englishName: 'Duan Yongping',
    monogram: '段',
    tagline: '買股票就是買公司，看懂商業模式與現金流',
    focusLabel: '價值長期 · 集中持股',
    accentColor: '#d9a441',
    defaultWatchlist: ['AAPL', 'BRK.B', 'MSFT', 'GOOGL', 'PDD', 'OXY', 'NVDA', 'TSLA'],
    aliases: ['duan', 'duan-yongping', 'duanyongping', '段永平'],
  },
  {
    id: 'thiel',
    name: '彼得・蒂爾',
    englishName: 'Peter Thiel',
    monogram: '蒂',
    tagline: '從零到一，尋找具備技術壁壘與網絡效應的壟斷者',
    focusLabel: '科技成長 · 非對稱回報',
    accentColor: '#48b8d0',
    defaultWatchlist: ['PLTR', 'NVDA', 'MSFT', 'TSLA', 'META', 'AMZN', 'AAPL', 'AMD'],
    aliases: ['thiel', 'til', 'peter-thiel', 'peterthiel', '彼得・蒂爾', '彼得蒂爾', '蒂爾'],
  },
  {
    id: 'buffett',
    name: '巴菲特',
    englishName: 'Warren Buffett',
    monogram: '巴',
    tagline: '以合理價格買入具深寬護城河的優質企業並長期複利',
    focusLabel: '護城河 · 穩健複利',
    accentColor: '#3ec995',
    defaultWatchlist: ['BRK.B', 'AAPL', 'KO', 'AXP', 'OXY', 'BAC', 'CVX', 'COST'],
    aliases: ['buffett', 'buffet', 'warren-buffett', 'warrenbuffett', '巴菲特'],
  },
  {
    id: 'pelosi',
    name: '佩洛西',
    englishName: 'Nancy Pelosi',
    monogram: '佩',
    tagline: '緊貼政策週期、AI 算力與大型美股動能趨勢',
    focusLabel: '趨勢動能 · 科技焦點',
    accentColor: '#e57a5c',
    defaultWatchlist: ['NVDA', 'AVGO', 'PANW', 'MSFT', 'AAPL', 'AMZN', 'GOOGL', 'TSLA'],
    aliases: ['pelosi', 'nancy-pelosi', 'nancypelosi', '佩洛西'],
  },
] as const;

export const VALID_ACCOUNT_IDS: readonly AccountId[] = ['duan', 'thiel', 'buffett', 'pelosi'];

export const ACCOUNT_MAP: Record<AccountId, AccountProfile> = {
  duan: ACCOUNT_PROFILES[0],
  thiel: ACCOUNT_PROFILES[1],
  buffett: ACCOUNT_PROFILES[2],
  pelosi: ACCOUNT_PROFILES[3],
};

function normalizeLookupToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_·・•-]+/g, '');
}

const ALIAS_LOOKUP: ReadonlyMap<string, AccountId> = (() => {
  const map = new Map<string, AccountId>();
  const extraAliases: Record<AccountId, readonly string[]> = {
    duan: ['yongping', 'dyp'],
    thiel: ['peter-til', 'petertil', '彼得蒂尔', '蒂尔'],
    buffett: ['wb', 'warren'],
    pelosi: ['nancy'],
  };

  for (const profile of ACCOUNT_PROFILES) {
    map.set(normalizeLookupToken(profile.id), profile.id);
    map.set(normalizeLookupToken(profile.name), profile.id);
    map.set(normalizeLookupToken(profile.englishName), profile.id);
    for (const alias of profile.aliases) {
      map.set(normalizeLookupToken(alias), profile.id);
    }
    for (const extra of extraAliases[profile.id]) {
      map.set(normalizeLookupToken(extra), profile.id);
    }
  }
  return map;
})();

export function isAccountId(value: unknown): value is AccountId {
  return value === 'duan' || value === 'thiel' || value === 'buffett' || value === 'pelosi';
}

export function resolveAccountId(raw: string | null | undefined): AccountId | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_ACCOUNT_PARAM_LENGTH) {
    return null;
  }
  return ALIAS_LOOKUP.get(normalizeLookupToken(trimmed)) ?? null;
}

export function buildAccountDeepLink(
  accountId: AccountId,
  options?: { origin?: string; lock?: boolean },
): string {
  const base = (options?.origin || CANONICAL_APP_ORIGIN).replace(/\/+$/, '');
  const params = new URLSearchParams({ account: accountId });
  if (options?.lock) {
    params.set('lock', '1');
  }
  return `${base}/?${params.toString()}`;
}

export interface AccountBindingDescriptor {
  accountId: AccountId;
  aliases: string[];
  name: string;
  englishName: string;
  focusLabel: string;
  tagline: string;
  startingCashUsd: number;
  defaultWatchlist: string[];
  deepLinkPath: string;
  deepLink: string;
  lockedDeepLink: string;
  aliasDeepLinks: string[];
}

export function getAccountBindingDescriptor(
  accountId: AccountId,
  origin = CANONICAL_APP_ORIGIN,
): AccountBindingDescriptor {
  const profile = ACCOUNT_MAP[accountId];
  const base = origin.replace(/\/+$/, '');
  const aliasDeepLinks =
    accountId === 'thiel'
      ? [`${base}/?account=til`, `${base}/?account=til&lock=1`]
      : [];

  return {
    accountId: profile.id,
    aliases: [...profile.aliases],
    name: profile.name,
    englishName: profile.englishName,
    focusLabel: profile.focusLabel,
    tagline: profile.tagline,
    startingCashUsd: STARTING_CASH_USD,
    defaultWatchlist: [...profile.defaultWatchlist],
    deepLinkPath: `/?account=${profile.id}`,
    deepLink: buildAccountDeepLink(profile.id, { origin: base }),
    lockedDeepLink: buildAccountDeepLink(profile.id, { origin: base, lock: true }),
    aliasDeepLinks,
  };
}

export function getAccountsRegistryPayload(origin = CANONICAL_APP_ORIGIN) {
  return {
    app: 'PaperDesk',
    schemaVersion: LEDGER_SCHEMA_VERSION,
    storageKey: STORAGE_KEY,
    exportFormat: 'paperdesk-account-snapshot',
    startingCashUsd: STARTING_CASH_USD,
    accounts: ACCOUNT_PROFILES.map((profile) => getAccountBindingDescriptor(profile.id, origin)),
  };
}
