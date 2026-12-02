import type { AccountId, AccountProfile, AccountState } from '../types/trading';

export const STARTING_CASH_USD = 1_000_000;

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
  },
] as const;

export const ACCOUNT_MAP: Record<AccountId, AccountProfile> = {
  duan: ACCOUNT_PROFILES[0],
  thiel: ACCOUNT_PROFILES[1],
  buffett: ACCOUNT_PROFILES[2],
  pelosi: ACCOUNT_PROFILES[3],
};

export function createInitialAccountState(id: AccountId): AccountState {
  const profile = ACCOUNT_MAP[id];
  return {
    id,
    startingCash: STARTING_CASH_USD,
    cash: STARTING_CASH_USD,
    realizedPnl: 0,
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
