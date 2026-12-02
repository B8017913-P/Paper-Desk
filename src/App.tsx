import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BriefcaseBusiness,
  CandlestickChart,
  Cloud,
  CloudOff,
  History,
  LayoutGrid,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { AccountSwitcher } from './components/AccountSwitcher';
import { ApiSyncModal } from './components/ApiSyncModal';
import { HistoryTable } from './components/HistoryTable';
import { HoldingsTable } from './components/HoldingsTable';
import { LandingHero } from './components/LandingHero';
import { PortfolioSummary } from './components/PortfolioSummary';
import { ResetModal } from './components/ResetModal';
import { Toast, type ToastMessage } from './components/Toast';
import { TradeTicket } from './components/TradeTicket';
import { WatchlistBoard } from './components/WatchlistBoard';
import {
  ACCOUNT_MAP,
  LEDGER_SCHEMA_VERSION,
  STARTING_CASH_USD,
} from './data/accounts';
import { US_STOCK_CATALOG } from './data/symbols';
import {
  buildCurrentOriginDeepLink,
  parseAccountRoute,
  syncAccountUrl,
} from './lib/accountRouting';
import { fetchLiveQuotes } from './lib/marketData';
import {
  clearStoredApiToken,
  fetchServerLedger,
  getStoredApiToken,
  importServerAccountApi,
  resetServerAccountApi,
  setStoredApiToken,
  submitServerTrade,
  updateServerWatchlistApi,
} from './lib/serverLedger';
import {
  STORAGE_KEY,
  buildAccountSnapshotExport,
  parseAccountSnapshotImport,
  portfolioRepository,
} from './lib/storage';
import {
  evaluateAccount,
  executeMarketOrder,
  formatShares,
  formatTimestampHk,
  formatUsd,
  normalizeTicker,
} from './lib/tradingEngine';
import type {
  AccountId,
  AccountSnapshotExport,
  AccountState,
  AccountValuation,
  OrderSide,
  PersistedLedgerState,
  QuoteStatus,
  ServerSyncInfo,
  StockQuote,
} from './types/trading';

type WorkspaceTab = 'holdings' | 'watchlist' | 'history' | 'trade';

interface PaperDeskWindowBridge {
  storageKey: string;
  schemaVersion: number;
  getSyncInfo: () => ServerSyncInfo;
  getActiveAccount: () => {
    accountId: AccountId;
    name: string;
    locked: boolean;
    deepLink: string;
    state: AccountState;
    valuation: AccountValuation;
  };
  exportAccount: (accountId?: AccountId) => AccountSnapshotExport;
  exportLedger: () => PersistedLedgerState;
}

declare global {
  interface Window {
    __PAPERDESK__?: PaperDeskWindowBridge;
  }
}

interface InitialAppBootstrap {
  ledger: PersistedLedgerState;
  view: 'hero' | 'workspace';
  isPersonaLocked: boolean;
  invalidAccountParam: string | null;
}

function bootstrapAppState(): InitialAppBootstrap {
  const baseLedger = portfolioRepository.loadState();
  const search = typeof window !== 'undefined' ? window.location.search : '';
  const route = parseAccountRoute(search);

  if (route.kind === 'matched') {
    const nextLedger: PersistedLedgerState = {
      ...baseLedger,
      activeAccountId: route.accountId,
      hasEnteredWorkspace: true,
    };
    portfolioRepository.saveState(nextLedger);
    syncAccountUrl(route.accountId, { lock: route.locked });
    return {
      ledger: nextLedger,
      view: 'workspace',
      isPersonaLocked: route.locked,
      invalidAccountParam: null,
    };
  }

  if (route.kind === 'invalid') {
    return {
      ledger: baseLedger,
      view: 'hero',
      isPersonaLocked: false,
      invalidAccountParam: route.rawParam,
    };
  }

  if (baseLedger.hasEnteredWorkspace) {
    syncAccountUrl(baseLedger.activeAccountId, { lock: false });
    return {
      ledger: baseLedger,
      view: 'workspace',
      isPersonaLocked: false,
      invalidAccountParam: null,
    };
  }

  return {
    ledger: baseLedger,
    view: 'hero',
    isPersonaLocked: false,
    invalidAccountParam: null,
  };
}

export function App() {
  const bootstrapRef = useRef<InitialAppBootstrap | null>(null);
  if (!bootstrapRef.current) {
    bootstrapRef.current = bootstrapAppState();
  }

  const [ledger, setLedger] = useState<PersistedLedgerState>(() => bootstrapRef.current!.ledger);
  const [view, setView] = useState<'hero' | 'workspace'>(() => bootstrapRef.current!.view);
  const [isPersonaLocked, setIsPersonaLocked] = useState<boolean>(
    () => bootstrapRef.current!.isPersonaLocked,
  );
  const [invalidAccountParam, setInvalidAccountParam] = useState<string | null>(
    () => bootstrapRef.current!.invalidAccountParam,
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('holdings');
  const [selectedSymbol, setSelectedSymbol] = useState<string>(() => {
    const init = bootstrapRef.current!.ledger;
    const activeAcc = init.accounts[init.activeAccountId];
    return Object.keys(activeAcc.positions)[0] || activeAcc.watchlist[0] || 'AAPL';
  });
  const [orderSide, setOrderSide] = useState<OrderSide>('BUY');
  const [quotes, setQuotes] = useState<Record<string, StockQuote>>({});
  const [quoteStatus, setQuoteStatus] = useState<QuoteStatus>('loading');
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [lastQuoteAt, setLastQuoteAt] = useState<number | null>(null);
  const [isRefreshingQuotes, setIsRefreshingQuotes] = useState<boolean>(false);
  const [resetModalOpen, setResetModalOpen] = useState<boolean>(false);
  const [syncModalOpen, setSyncModalOpen] = useState<boolean>(false);
  const [isSyncingLedger, setIsSyncingLedger] = useState<boolean>(false);
  const [hasCustomToken, setHasCustomToken] = useState<boolean>(() => getStoredApiToken() !== '');
  const [syncInfo, setSyncInfo] = useState<ServerSyncInfo>({
    status: 'connecting',
    backend: null,
    authMode: 'none',
    boundAccountId: null,
    lastSyncedAt: null,
    error: null,
  });
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const activeAccount = ledger.accounts[ledger.activeAccountId];
  const activeProfile = ACCOUNT_MAP[ledger.activeAccountId];

  const syncServerLedger = useCallback(
    async (options?: { tokenOverride?: string; silent?: boolean }): Promise<{ ok: boolean; error?: string }> => {
      setIsSyncingLedger(true);
      try {
        const result = await fetchServerLedger({ tokenOverride: options?.tokenOverride });
        if (!result.ok) {
          setSyncInfo((prev) => ({
            ...prev,
            status: result.authRequired ? 'auth-required' : 'error',
            authMode: result.authRequired ? 'none' : prev.authMode,
            boundAccountId: result.authRequired ? null : prev.boundAccountId,
            error: result.error,
          }));
          return { ok: false, error: result.error };
        }

        setSyncInfo({
          status: 'synced',
          backend: result.backend,
          authMode: result.authMode,
          boundAccountId: result.boundAccountId,
          lastSyncedAt: result.fetchedAt,
          error: null,
        });

        if (result.mode === 'all') {
          setLedger((prev) => {
            const next: PersistedLedgerState = {
              ...prev,
              schemaVersion: LEDGER_SCHEMA_VERSION,
              accounts: result.accounts,
            };
            portfolioRepository.saveState(next);
            return next;
          });
        } else {
          setLedger((prev) => {
            const next: PersistedLedgerState = {
              ...prev,
              schemaVersion: LEDGER_SCHEMA_VERSION,
              activeAccountId: result.accountId,
              hasEnteredWorkspace: true,
              accounts: {
                ...prev.accounts,
                [result.accountId]: result.account,
              },
            };
            portfolioRepository.saveState(next);
            return next;
          });
          if (result.boundAccountId) {
            setIsPersonaLocked(true);
            setView('workspace');
            syncAccountUrl(result.boundAccountId, { lock: true });
          }
        }

        return { ok: true };
      } finally {
        setIsSyncingLedger(false);
      }
    },
    [],
  );

  // Initial server ledger hydration on mount
  useEffect(() => {
    void syncServerLedger({ silent: true });
  }, [syncServerLedger]);

  // Poll shared server ledger every 15s + on window focus so Agent API trades appear live in UI
  useEffect(() => {
    if (syncInfo.status !== 'synced') return;

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncServerLedger({ silent: true });
      }
    }, 15_000);

    function handleFocus() {
      void syncServerLedger({ silent: true });
    }

    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [syncInfo.status, syncServerLedger]);

  const trackedSymbols = useMemo(() => {
    const set = new Set<string>();
    for (const acc of Object.values(ledger.accounts)) {
      for (const sym of acc.watchlist) set.add(sym);
      for (const sym of Object.keys(acc.positions)) set.add(sym);
    }
    set.add(selectedSymbol);
    for (const item of US_STOCK_CATALOG.slice(0, 18)) {
      set.add(item.symbol);
    }
    return Array.from(set);
  }, [ledger.accounts, selectedSymbol]);

  const trackedKey = useMemo(() => [...trackedSymbols].sort().join(','), [trackedSymbols]);

  const refreshQuotes = useCallback(async (symbols: string[]) => {
    if (symbols.length === 0) return;
    setIsRefreshingQuotes(true);
    try {
      const batch = await fetchLiveQuotes(symbols);
      if (Object.keys(batch.quotes).length > 0) {
        setQuotes((prev) => ({ ...prev, ...batch.quotes }));
        setLastQuoteAt(batch.fetchedAt);
      }
      setQuoteStatus(batch.status);
      setQuoteError(batch.error ?? null);
    } finally {
      setIsRefreshingQuotes(false);
    }
  }, []);

  useEffect(() => {
    const symbols = trackedKey.split(',').filter(Boolean);
    void refreshQuotes(symbols);
  }, [trackedKey, refreshQuotes]);

  // Periodic delayed quote refresh every 90 seconds while workspace is open
  useEffect(() => {
    if (view !== 'workspace') return;
    const interval = window.setInterval(() => {
      const symbols = trackedKey.split(',').filter(Boolean);
      void refreshQuotes(symbols);
    }, 90_000);
    return () => window.clearInterval(interval);
  }, [view, trackedKey, refreshQuotes]);

  // Keep browser tab title aligned with active persona
  useEffect(() => {
    if (view === 'workspace') {
      document.title = `${activeProfile.name} (${activeProfile.id}) · 紙盤 PaperDesk`;
    } else {
      document.title = '紙盤 PaperDesk — 美股虛擬證券模擬交易';
    }
  }, [view, activeProfile.name, activeProfile.id]);

  // Cross-tab persistence sync: sync updated account portfolios without hijacking this tab's persona
  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key === STORAGE_KEY) {
        const latest = portfolioRepository.loadState();
        setLedger((prev) => ({
          ...latest,
          activeAccountId: prev.activeAccountId,
          hasEnteredWorkspace: prev.hasEnteredWorkspace,
        }));
      }
    }
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Browser back/forward deep-link sync
  useEffect(() => {
    function handlePopState() {
      const route = parseAccountRoute(window.location.search);
      if (route.kind === 'matched') {
        setLedger((prev) => {
          const next: PersistedLedgerState = {
            ...prev,
            activeAccountId: route.accountId,
            hasEnteredWorkspace: true,
          };
          portfolioRepository.saveState(next);
          return next;
        });
        setIsPersonaLocked(route.locked);
        setInvalidAccountParam(null);
        setView('workspace');
      } else if (route.kind === 'invalid') {
        setIsPersonaLocked(false);
        setInvalidAccountParam(route.rawParam);
        setView('hero');
      } else {
        setIsPersonaLocked(false);
        setInvalidAccountParam(null);
        setView('hero');
      }
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const persistLedger = useCallback(
    (updater: (prev: PersistedLedgerState) => PersistedLedgerState) => {
      setLedger((prev) => {
        const next = updater(prev);
        portfolioRepository.saveState(next);
        return next;
      });
    },
    [],
  );

  const valuation = useMemo(
    () => evaluateAccount(activeAccount, quotes),
    [activeAccount, quotes],
  );

  // Client-side bridge for agent/browser inspection & localStorage-compatible exports
  useEffect(() => {
    const origin = window.location.origin;
    window.__PAPERDESK__ = {
      storageKey: STORAGE_KEY,
      schemaVersion: LEDGER_SCHEMA_VERSION,
      getSyncInfo: () => syncInfo,
      getActiveAccount: () => ({
        accountId: ledger.activeAccountId,
        name: activeProfile.name,
        locked: isPersonaLocked,
        deepLink: buildCurrentOriginDeepLink(ledger.activeAccountId, isPersonaLocked),
        state: activeAccount,
        valuation,
      }),
      exportAccount: (targetId?: AccountId) => {
        const id = targetId ?? ledger.activeAccountId;
        const acc = ledger.accounts[id];
        return buildAccountSnapshotExport(acc, {
          valuation: evaluateAccount(acc, quotes),
          origin,
        });
      },
      exportLedger: () => ledger,
    };
  }, [ledger, activeAccount, activeProfile.name, isPersonaLocked, valuation, quotes, syncInfo]);

  const selectedQuote = quotes[selectedSymbol] ?? null;

  async function handleConnectToken(token: string): Promise<{ ok: boolean; error?: string }> {
    const res = await syncServerLedger({ tokenOverride: token });
    if (res.ok) {
      setStoredApiToken(token);
      setHasCustomToken(true);
      setToast({
        id: `sync-ok-${Date.now()}`,
        tone: 'buy',
        title: '已連線至 PaperDesk 伺服器帳本',
        detail: '本頁現已與 Agent API 共用即時雲端帳本。',
      });
    }
    return res;
  }

  async function handleClearToken(): Promise<void> {
    clearStoredApiToken();
    setHasCustomToken(false);
    await syncServerLedger({ tokenOverride: '' });
  }

  function handleEnterAccount(id: AccountId) {
    if (syncInfo.boundAccountId && id !== syncInfo.boundAccountId) {
      setToast({
        id: `bound-lock-${Date.now()}`,
        tone: 'info',
        title: `目前金鑰僅限存取「${ACCOUNT_MAP[syncInfo.boundAccountId].name}」(${syncInfo.boundAccountId})`,
        detail: '如需切換其他帳戶，請於「伺服器帳本」設定改用管理員金鑰或清除單席金鑰。',
      });
      return;
    }
    const nextLedger: PersistedLedgerState = {
      ...ledger,
      activeAccountId: id,
      hasEnteredWorkspace: true,
    };
    portfolioRepository.saveState(nextLedger);
    setLedger(nextLedger);
    setIsPersonaLocked(Boolean(syncInfo.boundAccountId));
    setInvalidAccountParam(null);
    syncAccountUrl(id, { lock: Boolean(syncInfo.boundAccountId) });

    const firstHolding = Object.keys(nextLedger.accounts[id].positions)[0];
    const firstWatch = nextLedger.accounts[id].watchlist[0] || 'AAPL';
    setSelectedSymbol(firstHolding || firstWatch);
    setOrderSide('BUY');
    setView('workspace');
  }

  function handleSwitchAccount(id: AccountId) {
    if (id === ledger.activeAccountId) return;
    if (syncInfo.boundAccountId && id !== syncInfo.boundAccountId) {
      setToast({
        id: `bound-seat-${Date.now()}`,
        tone: 'info',
        title: `目前金鑰僅限「${ACCOUNT_MAP[syncInfo.boundAccountId].name}」(${syncInfo.boundAccountId})`,
        detail: '此單席金鑰不可切換或操作其他帳戶。',
      });
      return;
    }
    if (isPersonaLocked) {
      setToast({
        id: `locked-${Date.now()}`,
        tone: 'info',
        title: `已鎖定「${activeProfile.name}」(${activeProfile.id}) 專屬席位`,
        detail: '為免誤操作其他帳戶，請先點按「解除鎖定」後再切換。',
      });
      return;
    }
    persistLedger((prev) => ({
      ...prev,
      activeAccountId: id,
      hasEnteredWorkspace: true,
    }));
    syncAccountUrl(id, { lock: false });
    setOrderSide('BUY');
    const targetAcc = ledger.accounts[id];
    if (!targetAcc.positions[selectedSymbol] && !targetAcc.watchlist.includes(selectedSymbol)) {
      const nextSym = Object.keys(targetAcc.positions)[0] || targetAcc.watchlist[0] || 'AAPL';
      setSelectedSymbol(nextSym);
    }
  }

  function handleReturnToHero() {
    if (syncInfo.boundAccountId) {
      setToast({
        id: `bound-hero-${Date.now()}`,
        tone: 'info',
        title: `已鎖定單席金鑰（${ACCOUNT_MAP[syncInfo.boundAccountId].name}）`,
        detail: '目前連線僅限操作此席位。',
      });
      return;
    }
    setIsPersonaLocked(false);
    setInvalidAccountParam(null);
    syncAccountUrl(null);
    setView('hero');
  }

  function handleToggleLock() {
    if (syncInfo.boundAccountId) {
      setToast({
        id: `bound-lock-fixed-${Date.now()}`,
        tone: 'info',
        title: `單席金鑰已強制鎖定「${activeProfile.name}」`,
        detail: '如需操作四席，請改以管理員金鑰或 Cursor 登入連線。',
      });
      return;
    }
    const nextLocked = !isPersonaLocked;
    setIsPersonaLocked(nextLocked);
    syncAccountUrl(ledger.activeAccountId, { lock: nextLocked });
    setToast({
      id: `lock-toggle-${Date.now()}`,
      tone: 'info',
      title: nextLocked
        ? `已鎖定「${activeProfile.name}」(${activeProfile.id}) 專屬席位`
        : `已解除「${activeProfile.name}」席位鎖定`,
      detail: nextLocked
        ? '目前網址已附加 &lock=1，防止誤切換至其他虛擬帳戶。'
        : '現在可自由切換四個獨立模擬帳戶。',
    });
  }

  async function handleCopyDeepLink() {
    const url = buildCurrentOriginDeepLink(ledger.activeAccountId, isPersonaLocked);
    try {
      await navigator.clipboard.writeText(url);
      setToast({
        id: `copy-link-${Date.now()}`,
        tone: 'info',
        title: `已複製「${activeProfile.name}」專屬連結`,
        detail: url,
      });
    } catch {
      setToast({
        id: `copy-link-fallback-${Date.now()}`,
        tone: 'info',
        title: `「${activeProfile.name}」專屬連結`,
        detail: url,
      });
    }
  }

  function handleExportJson() {
    const snapshot = buildAccountSnapshotExport(activeAccount, {
      valuation,
      origin: window.location.origin,
    });
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `paperdesk-${activeAccount.id}-snapshot.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);

    setToast({
      id: `export-${Date.now()}`,
      tone: 'info',
      title: `已匯出「${activeProfile.name}」帳戶 JSON`,
      detail: `paperdesk-${activeAccount.id}-snapshot.json（相容 ${STORAGE_KEY}）`,
    });
  }

  async function handleImportJson(rawJson: string) {
    const parsed = parseAccountSnapshotImport(rawJson, ledger.activeAccountId);
    if (!parsed.ok) {
      setToast({
        id: `import-err-${Date.now()}`,
        tone: 'sell',
        title: '帳戶 JSON 匯入失敗',
        detail: parsed.error,
      });
      return;
    }

    if (syncInfo.status === 'synced') {
      const serverRes = await importServerAccountApi(ledger.activeAccountId, {
        format: 'paperdesk-account-snapshot',
        schemaVersion: LEDGER_SCHEMA_VERSION,
        accountId: ledger.activeAccountId,
        account: parsed.account,
      });
      if (!serverRes.ok) {
        setToast({
          id: `import-server-err-${Date.now()}`,
          tone: 'sell',
          title: '伺服器帳本匯入失敗',
          detail: serverRes.error,
        });
        return;
      }
      const updatedLedger = portfolioRepository.saveAccountUpdate(
        ledger.activeAccountId,
        serverRes.account,
        {
          activeAccountId: ledger.activeAccountId,
          hasEnteredWorkspace: true,
        },
      );
      setLedger(updatedLedger);
      setToast({
        id: `import-ok-${Date.now()}`,
        tone: 'buy',
        title: `已匯入並同步「${activeProfile.name}」伺服器帳戶`,
        detail: `可用現金 ${formatUsd(serverRes.account.cash)} · ${Object.keys(serverRes.account.positions).length} 隻持倉 · ${serverRes.account.fills.length} 筆成交`,
      });
      return;
    }

    const updatedLedger = portfolioRepository.saveAccountUpdate(
      ledger.activeAccountId,
      parsed.account,
      {
        activeAccountId: ledger.activeAccountId,
        hasEnteredWorkspace: true,
      },
    );
    setLedger(updatedLedger);
    setToast({
      id: `import-ok-${Date.now()}`,
      tone: 'buy',
      title: `已匯入「${activeProfile.name}」本機快取狀態`,
      detail: `可用現金 ${formatUsd(parsed.account.cash)} · ${Object.keys(parsed.account.positions).length} 隻持倉（尚未同步伺服器）`,
    });
  }

  function handleSelectSymbol(rawSymbol: string) {
    const clean = normalizeTicker(rawSymbol);
    if (!clean) return;
    setSelectedSymbol(clean);
    if (!quotes[clean]) {
      void refreshQuotes([clean]);
    }
  }

  function handleQuickTrade(symbol: string, side: OrderSide) {
    handleSelectSymbol(symbol);
    setOrderSide(side);
    if (window.innerWidth < 1024) {
      setActiveTab('trade');
    }
  }

  function handleToggleWatchlist(symbol: string) {
    const clean = normalizeTicker(symbol);
    const exists = activeAccount.watchlist.includes(clean);
    const nextWatchlist = exists
      ? activeAccount.watchlist.filter((item) => item !== clean)
      : [clean, ...activeAccount.watchlist];

    const updatedAccount: AccountState = {
      ...activeAccount,
      watchlist: nextWatchlist.length > 0 ? nextWatchlist : activeAccount.watchlist,
      updatedAt: Date.now(),
    };

    const nextLedger = portfolioRepository.saveAccountUpdate(
      ledger.activeAccountId,
      updatedAccount,
      {
        activeAccountId: ledger.activeAccountId,
        hasEnteredWorkspace: true,
      },
    );
    setLedger(nextLedger);

    if (syncInfo.status === 'synced') {
      const targetId = ledger.activeAccountId;
      void updateServerWatchlistApi({
        accountId: targetId,
        action: 'toggle',
        symbol: clean,
      }).then((res) => {
        if (res.ok) {
          const syncedLedger = portfolioRepository.saveAccountUpdate(targetId, res.account, {
            activeAccountId: targetId,
            hasEnteredWorkspace: true,
          });
          setLedger(syncedLedger);
        }
      });
    }
  }

  async function handleSubmitOrder(
    side: OrderSide,
    shares: number,
  ): Promise<{ ok: boolean; error?: string }> {
    if (syncInfo.status === 'synced') {
      const serverResult = await submitServerTrade({
        accountId: ledger.activeAccountId,
        side,
        symbol: selectedSymbol,
        shares,
      });

      if (!serverResult.ok) {
        if (serverResult.authRequired) {
          setSyncInfo((prev) => ({
            ...prev,
            status: 'auth-required',
            authMode: 'none',
            error: serverResult.error,
          }));
        }
        return { ok: false, error: serverResult.error };
      }

      if (serverResult.quote) {
        const quote = serverResult.quote;
        setQuotes((prev) => ({ ...prev, [quote.symbol]: quote }));
      }

      const nextLedger = portfolioRepository.saveAccountUpdate(
        ledger.activeAccountId,
        serverResult.account,
        {
          activeAccountId: ledger.activeAccountId,
          hasEnteredWorkspace: true,
        },
      );
      setLedger(nextLedger);
      setSyncInfo((prev) => ({ ...prev, lastSyncedAt: Date.now() }));

      const fill = serverResult.fill;
      const feeText = `費用 ${formatUsd(fill.fees?.total ?? 0)}`;
      const cashText =
        fill.side === 'BUY'
          ? `實付 ${formatUsd(Math.abs(fill.netCashDelta ?? fill.total + (fill.fees?.total ?? 0)))}`
          : `實收 ${formatUsd(fill.netCashDelta ?? fill.total - (fill.fees?.total ?? 0))}`;
      setToast({
        id: fill.id,
        tone: fill.side === 'BUY' ? 'buy' : 'sell',
        title: `${activeProfile.name} · 模擬${fill.side === 'BUY' ? '買入' : '沽出'}成交（已同步）`,
        detail: `${fill.symbol} ${formatShares(fill.shares)} 股 @ ${formatUsd(fill.price)} · ${feeText}（${cashText}）`,
      });
      return { ok: true };
    }

    const result = executeMarketOrder({
      account: activeAccount,
      quote: selectedQuote,
      side,
      shares,
    });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const nextLedger = portfolioRepository.saveAccountUpdate(
      ledger.activeAccountId,
      result.account,
      {
        activeAccountId: ledger.activeAccountId,
        hasEnteredWorkspace: true,
      },
    );
    setLedger(nextLedger);

    const fill = result.fill;
    const feeText = `費用 ${formatUsd(fill.fees.total)}`;
    const cashText =
      fill.side === 'BUY'
        ? `實付 ${formatUsd(Math.abs(fill.netCashDelta))}`
        : `實收 ${formatUsd(fill.netCashDelta)}`;
    setToast({
      id: fill.id,
      tone: fill.side === 'BUY' ? 'buy' : 'sell',
      title: `${activeProfile.name} · 本機模擬${fill.side === 'BUY' ? '買入' : '沽出'}成交`,
      detail: `${fill.symbol} ${formatShares(fill.shares)} 股 @ ${formatUsd(fill.price)} · ${feeText}（${cashText}，未連線伺服器）`,
    });

    return { ok: true };
  }

  async function handleConfirmReset() {
    const targetId = ledger.activeAccountId;
    if (syncInfo.status === 'synced') {
      const serverRes = await resetServerAccountApi(targetId);
      if (!serverRes.ok) {
        setResetModalOpen(false);
        setToast({
          id: `reset-err-${Date.now()}`,
          tone: 'sell',
          title: '伺服器重設帳戶失敗',
          detail: serverRes.error,
        });
        return;
      }
      const nextLedger = portfolioRepository.saveAccountUpdate(targetId, serverRes.account, {
        activeAccountId: targetId,
        hasEnteredWorkspace: true,
      });
      setLedger(nextLedger);
      setResetModalOpen(false);
      setOrderSide('BUY');
      setToast({
        id: `reset-${Date.now()}`,
        tone: 'info',
        title: `已重設「${activeProfile.name}」伺服器模擬帳戶`,
        detail: `可用現金已恢復至 USD ${formatUsd(STARTING_CASH_USD)}，其餘三個帳戶不受影響。`,
      });
      return;
    }

    setLedger((prev) => portfolioRepository.resetAccount(prev, prev.activeAccountId));
    setResetModalOpen(false);
    setOrderSide('BUY');
    setToast({
      id: `reset-${Date.now()}`,
      tone: 'info',
      title: `已重設「${activeProfile.name}」本機模擬帳戶`,
      detail: `可用現金已恢復至 USD ${formatUsd(STARTING_CASH_USD)}，其餘帳戶不受影響。`,
    });
  }

  if (view === 'hero') {
    return (
      <>
        <LandingHero
          accounts={ledger.accounts}
          quotes={quotes}
          quoteStatus={quoteStatus}
          invalidAccountParam={invalidAccountParam}
          onSelectAccount={handleEnterAccount}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  const desktopTab: Exclude<WorkspaceTab, 'trade'> =
    activeTab === 'trade' ? 'holdings' : activeTab;

  const statusPillClass =
    quoteStatus === 'live'
      ? 'is-live'
      : quoteStatus === 'loading'
        ? 'is-loading'
        : quoteStatus === 'partial'
          ? 'is-partial'
          : 'is-error';

  const statusLabel =
    quoteStatus === 'live'
      ? '延遲報價'
      : quoteStatus === 'loading'
        ? '載入報價中…'
        : quoteStatus === 'partial'
          ? '部分報價不可用'
          : '報價暫時不可用';

  const syncPillClass =
    syncInfo.status === 'synced'
      ? 'is-synced'
      : syncInfo.status === 'auth-required'
        ? 'is-auth-required'
        : '';

  const syncPillLabel =
    syncInfo.status === 'synced'
      ? syncInfo.backend === 'postgres'
        ? '雲端帳本已同步'
        : '伺服器帳本已同步'
      : syncInfo.status === 'auth-required'
        ? '連接伺服器帳本'
        : syncInfo.status === 'connecting'
          ? '同步帳本中…'
          : '帳本暫離線';

  return (
    <div className="workspace-shell">
      <div className="workspace-backdrop" aria-hidden="true" />

      <header className="ws-header">
        <div className="ws-header-left">
          <button
            type="button"
            className="ws-brand-btn"
            onClick={handleReturnToHero}
            title="返回四帳戶總覽首頁"
          >
            <span className="brand-seal brand-seal-sm" aria-hidden="true">
              紙
            </span>
            <span className="ws-brand-text">
              <span className="ws-brand-zh">紙盤</span>
              <span className="ws-brand-en">PAPERDESK</span>
            </span>
          </button>

          <span className="pill pill-sim hide-md">
            <ShieldAlert size={13} />
            虛擬投資／模擬交易
          </span>
        </div>

        <div className="ws-header-center">
          <AccountSwitcher
            activeAccountId={ledger.activeAccountId}
            accounts={ledger.accounts}
            quotes={quotes}
            isPersonaLocked={isPersonaLocked}
            onChange={handleSwitchAccount}
          />
        </div>

        <div className="ws-header-right">
          <button
            type="button"
            className={`sync-pill ${syncPillClass}`}
            onClick={() => setSyncModalOpen(true)}
            title="檢視或設定伺服器共享帳本與 Agent API 同步狀態"
          >
            {syncInfo.status === 'synced' ? <Cloud size={13} /> : <CloudOff size={13} />}
            <span>{syncPillLabel}</span>
          </button>

          <div
            className={`quote-status-pill ${statusPillClass}`}
            title={quoteError ?? '美股真實延遲市場報價'}
          >
            <span className="status-dot" />
            <span className="quote-status-text">{statusLabel}</span>
            {lastQuoteAt && quoteStatus !== 'unavailable' ? (
              <span className="quote-status-time mono hide-lg">
                {formatTimestampHk(lastQuoteAt).slice(-8)}
              </span>
            ) : null}
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              void refreshQuotes(trackedSymbols);
              if (syncInfo.status === 'synced') {
                void syncServerLedger({ silent: true });
              }
            }}
            disabled={isRefreshingQuotes || isSyncingLedger}
            title="刷新最新報價與伺服器帳本"
            aria-label="刷新最新報價與伺服器帳本"
          >
            <RefreshCw size={15} className={isRefreshingQuotes || isSyncingLedger ? 'spin' : ''} />
          </button>

          <button
            type="button"
            className="btn-ghost btn-sm hide-sm"
            onClick={handleReturnToHero}
          >
            <LayoutGrid size={14} />
            四席總覽
          </button>
        </div>
      </header>

      <div className="mobile-switcher-bar">
        <AccountSwitcher
          activeAccountId={ledger.activeAccountId}
          accounts={ledger.accounts}
          quotes={quotes}
          isPersonaLocked={isPersonaLocked}
          onChange={handleSwitchAccount}
        />
      </div>

      <main className="ws-main">
        {quoteStatus === 'unavailable' ? (
          <div className="quote-error-banner" role="alert">
            <div className="quote-error-banner-text">
              <AlertTriangle size={16} />
              <span>
                <strong>報價暫時不可用</strong>
                {quoteError
                  ? ` — ${quoteError}`
                  : ' — 無法從市場數據源取得即時／延遲報價，系統不會以虛假價格替代。'}
              </span>
            </div>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => void refreshQuotes(trackedSymbols)}
              disabled={isRefreshingQuotes}
            >
              <RefreshCw size={13} className={isRefreshingQuotes ? 'spin' : ''} />
              重新載入報價
            </button>
          </div>
        ) : null}

        <PortfolioSummary
          accountId={ledger.activeAccountId}
          valuation={valuation}
          fillCount={activeAccount.fills.length}
          isPersonaLocked={isPersonaLocked}
          onCopyDeepLink={() => void handleCopyDeepLink()}
          onToggleLock={handleToggleLock}
          onExportJson={handleExportJson}
          onImportJson={(raw) => void handleImportJson(raw)}
          onRequestReset={() => setResetModalOpen(true)}
        />

        {/* Mobile Tab Navigation */}
        <div className="mobile-tabs" role="tablist" aria-label="交易工作區分頁">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'holdings'}
            className={`mobile-tab ${activeTab === 'holdings' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('holdings')}
          >
            <BriefcaseBusiness size={15} />
            持倉 ({valuation.holdings.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'trade'}
            className={`mobile-tab ${activeTab === 'trade' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('trade')}
          >
            <CandlestickChart size={15} />
            下單交易
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'watchlist'}
            className={`mobile-tab ${activeTab === 'watchlist' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('watchlist')}
          >
            <TrendingUp size={15} />
            行情自選
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            className={`mobile-tab ${activeTab === 'history' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <History size={15} />
            紀錄 ({activeAccount.fills.length})
          </button>
        </div>

        <div className="desk-grid">
          <section
            className={`desk-primary ${activeTab === 'trade' ? 'hide-on-mobile' : ''}`}
            aria-label="投資組合與市場面板"
          >
            <div className="panel-card">
              <div className="panel-tabs" role="tablist" aria-label="主工作區分頁">
                <button
                  type="button"
                  role="tab"
                  aria-selected={desktopTab === 'holdings'}
                  className={`panel-tab ${desktopTab === 'holdings' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('holdings')}
                >
                  <BriefcaseBusiness size={15} />
                  持倉組合
                  <span className="tab-count mono">{valuation.holdings.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={desktopTab === 'watchlist'}
                  className={`panel-tab ${desktopTab === 'watchlist' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('watchlist')}
                >
                  <TrendingUp size={15} />
                  市場行情與自選
                  <span className="tab-count mono">{activeAccount.watchlist.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={desktopTab === 'history'}
                  className={`panel-tab ${desktopTab === 'history' ? 'is-active' : ''}`}
                  onClick={() => setActiveTab('history')}
                >
                  <History size={15} />
                  成交紀錄
                  <span className="tab-count mono">{activeAccount.fills.length}</span>
                </button>
              </div>

              <div className="panel-body">
                {desktopTab === 'holdings' ? (
                  <HoldingsTable
                    accountName={activeProfile.name}
                    availableCash={valuation.cash}
                    holdings={valuation.holdings}
                    quickSymbols={activeAccount.watchlist}
                    selectedSymbol={selectedSymbol}
                    isQuoteLoading={isRefreshingQuotes}
                    onQuickTrade={handleQuickTrade}
                  />
                ) : null}

                {desktopTab === 'watchlist' ? (
                  <WatchlistBoard
                    watchlist={activeAccount.watchlist}
                    quotes={quotes}
                    selectedSymbol={selectedSymbol}
                    isQuoteLoading={isRefreshingQuotes}
                    onSelectTrade={handleQuickTrade}
                    onToggleWatchlist={handleToggleWatchlist}
                  />
                ) : null}

                {desktopTab === 'history' ? (
                  <HistoryTable
                    accountName={activeProfile.name}
                    fills={activeAccount.fills}
                    onSelectSymbol={(sym) => handleQuickTrade(sym, 'BUY')}
                  />
                ) : null}
              </div>
            </div>
          </section>

          <section
            className={`desk-ticket ${activeTab !== 'trade' ? 'hide-on-mobile' : ''}`}
            aria-label="美股下單面板"
          >
            <TradeTicket
              accountName={activeProfile.name}
              account={activeAccount}
              selectedSymbol={selectedSymbol}
              side={orderSide}
              quote={selectedQuote}
              isQuoteLoading={isRefreshingQuotes}
              quoteError={quoteError}
              onRetryQuote={() => void refreshQuotes([selectedSymbol])}
              onSelectSymbol={handleSelectSymbol}
              onChangeSide={setOrderSide}
              onToggleWatchlist={handleToggleWatchlist}
              onSubmitOrder={handleSubmitOrder}
            />
          </section>
        </div>
      </main>

      <footer className="ws-footer">
        <span>
          紙盤 PaperDesk · 虛擬投資／模擬交易平台（非真實券商、無存款、無真實資金交易；按富途香港美股標準計費）
        </span>
        <span className="mono">
          {quoteStatus === 'unavailable'
            ? '市場數據：報價暫時不可用（絕不以虛假價格替代）'
            : '市場數據：美股真實延遲報價（CNBC / Yahoo / Nasdaq 多源備援）'}
        </span>
      </footer>

      <Toast toast={toast} onDismiss={() => setToast(null)} />

      <ResetModal
        accountName={activeProfile.name}
        open={resetModalOpen}
        onCancel={() => setResetModalOpen(false)}
        onConfirm={() => void handleConfirmReset()}
      />

      <ApiSyncModal
        open={syncModalOpen}
        syncInfo={syncInfo}
        hasCustomToken={hasCustomToken}
        isSyncing={isSyncingLedger}
        onClose={() => setSyncModalOpen(false)}
        onSyncNow={async () => {
          const res = await syncServerLedger();
          if (res.ok) {
            setToast({
              id: `manual-sync-${Date.now()}`,
              tone: 'info',
              title: '伺服器帳本已更新',
              detail: '已同步最新持倉、現金與 Agent 成交紀錄。',
            });
          }
        }}
        onConnectToken={handleConnectToken}
        onClearToken={handleClearToken}
      />
    </div>
  );
}

export default App;
