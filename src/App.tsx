import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BriefcaseBusiness,
  CandlestickChart,
  History,
  LayoutGrid,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { AccountSwitcher } from './components/AccountSwitcher';
import { HistoryTable } from './components/HistoryTable';
import { HoldingsTable } from './components/HoldingsTable';
import { LandingHero } from './components/LandingHero';
import { PortfolioSummary } from './components/PortfolioSummary';
import { ResetModal } from './components/ResetModal';
import { Toast, type ToastMessage } from './components/Toast';
import { TradeTicket } from './components/TradeTicket';
import { WatchlistBoard } from './components/WatchlistBoard';
import { ACCOUNT_MAP } from './data/accounts';
import { US_STOCK_CATALOG } from './data/symbols';
import { fetchLiveQuotes } from './lib/marketData';
import { STORAGE_KEY, portfolioRepository } from './lib/storage';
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
  OrderSide,
  PersistedLedgerState,
  QuoteStatus,
  StockQuote,
} from './types/trading';

type WorkspaceTab = 'holdings' | 'watchlist' | 'history' | 'trade';

export function App() {
  const [ledger, setLedger] = useState<PersistedLedgerState>(() => portfolioRepository.loadState());
  const [view, setView] = useState<'hero' | 'workspace'>(() =>
    ledger.hasEnteredWorkspace ? 'workspace' : 'hero',
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('holdings');
  const [selectedSymbol, setSelectedSymbol] = useState<string>(() => {
    const firstWatch = ledger.accounts[ledger.activeAccountId].watchlist[0];
    return firstWatch || 'AAPL';
  });
  const [orderSide, setOrderSide] = useState<OrderSide>('BUY');
  const [quotes, setQuotes] = useState<Record<string, StockQuote>>({});
  const [quoteStatus, setQuoteStatus] = useState<QuoteStatus>('loading');
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [lastQuoteAt, setLastQuoteAt] = useState<number | null>(null);
  const [isRefreshingQuotes, setIsRefreshingQuotes] = useState<boolean>(false);
  const [resetModalOpen, setResetModalOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const activeAccount = ledger.accounts[ledger.activeAccountId];
  const activeProfile = ACCOUNT_MAP[ledger.activeAccountId];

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

  // Cross-tab persistence sync
  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key === STORAGE_KEY) {
        setLedger(portfolioRepository.loadState());
      }
    }
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const persistLedger = useCallback((updater: (prev: PersistedLedgerState) => PersistedLedgerState) => {
    setLedger((prev) => {
      const next = updater(prev);
      portfolioRepository.saveState(next);
      return next;
    });
  }, []);

  const valuation = useMemo(
    () => evaluateAccount(activeAccount, quotes),
    [activeAccount, quotes],
  );

  const selectedQuote = quotes[selectedSymbol] ?? null;

  function handleEnterAccount(id: AccountId) {
    persistLedger((prev) => ({
      ...prev,
      activeAccountId: id,
      hasEnteredWorkspace: true,
    }));
    const firstHolding = Object.keys(ledger.accounts[id].positions)[0];
    const firstWatch = ledger.accounts[id].watchlist[0] || 'AAPL';
    setSelectedSymbol(firstHolding || firstWatch);
    setOrderSide('BUY');
    setView('workspace');
  }

  function handleSwitchAccount(id: AccountId) {
    if (id === ledger.activeAccountId) return;
    persistLedger((prev) => ({
      ...prev,
      activeAccountId: id,
      hasEnteredWorkspace: true,
    }));
    setOrderSide('BUY');
    const targetAcc = ledger.accounts[id];
    if (!targetAcc.positions[selectedSymbol] && !targetAcc.watchlist.includes(selectedSymbol)) {
      const nextSym = Object.keys(targetAcc.positions)[0] || targetAcc.watchlist[0] || 'AAPL';
      setSelectedSymbol(nextSym);
    }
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
    persistLedger((prev) => {
      const current = prev.accounts[prev.activeAccountId];
      const exists = current.watchlist.includes(clean);
      const nextWatchlist = exists
        ? current.watchlist.filter((item) => item !== clean)
        : [clean, ...current.watchlist];

      return {
        ...prev,
        accounts: {
          ...prev.accounts,
          [prev.activeAccountId]: {
            ...current,
            watchlist: nextWatchlist.length > 0 ? nextWatchlist : current.watchlist,
            updatedAt: Date.now(),
          },
        },
      };
    });
  }

  function handleSubmitOrder(side: OrderSide, shares: number): { ok: boolean; error?: string } {
    const result = executeMarketOrder({
      account: activeAccount,
      quote: selectedQuote,
      side,
      shares,
    });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    persistLedger((prev) => ({
      ...prev,
      accounts: {
        ...prev.accounts,
        [prev.activeAccountId]: result.account,
      },
    }));

    const fill = result.fill;
    setToast({
      id: fill.id,
      tone: fill.side === 'BUY' ? 'buy' : 'sell',
      title: `${activeProfile.name} · 模擬${fill.side === 'BUY' ? '買入' : '沽出'}成交`,
      detail: `${fill.symbol} ${formatShares(fill.shares)} 股 @ ${formatUsd(fill.price)}（總額 ${formatUsd(fill.total)}）`,
    });

    return { ok: true };
  }

  function handleConfirmReset() {
    setLedger((prev) => portfolioRepository.resetAccount(prev, prev.activeAccountId));
    setResetModalOpen(false);
    setOrderSide('BUY');
    setToast({
      id: `reset-${Date.now()}`,
      tone: 'info',
      title: `已重設「${activeProfile.name}」模擬帳戶`,
      detail: '可用現金已恢復至 USD $1,000,000.00，其餘帳戶不受影響。',
    });
  }

  if (view === 'hero') {
    return (
      <LandingHero
        accounts={ledger.accounts}
        quotes={quotes}
        quoteStatus={quoteStatus}
        onSelectAccount={handleEnterAccount}
      />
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

  return (
    <div className="workspace-shell">
      <div className="workspace-backdrop" aria-hidden="true" />

      <header className="ws-header">
        <div className="ws-header-left">
          <button
            type="button"
            className="ws-brand-btn"
            onClick={() => setView('hero')}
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
            onChange={handleSwitchAccount}
          />
        </div>

        <div className="ws-header-right">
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
            onClick={() => void refreshQuotes(trackedSymbols)}
            disabled={isRefreshingQuotes}
            title="刷新最新報價"
            aria-label="刷新最新報價"
          >
            <RefreshCw size={15} className={isRefreshingQuotes ? 'spin' : ''} />
          </button>

          <button
            type="button"
            className="btn-ghost btn-sm hide-sm"
            onClick={() => setView('hero')}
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
                {quoteError ? ` — ${quoteError}` : ' — 無法從市場數據源取得即時／延遲報價，系統不會以虛假價格替代。'}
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
          紙盤 PaperDesk · 虛擬投資／模擬交易平台（非真實券商、無存款、無真實資金交易）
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
        onConfirm={handleConfirmReset}
      />
    </div>
  );
}

export default App;
