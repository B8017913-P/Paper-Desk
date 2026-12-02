import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
} from 'lucide-react';
import { STOCK_CATALOG_MAP } from '../data/symbols';
import { formatQuoteSourceLabel, searchLocalCatalog, searchSymbolsHybrid } from '../lib/marketData';
import {
  calculateFutuUsOrderFees,
  computeMaxAffordableBuyShares,
  formatPercent,
  formatShares,
  formatUsd,
  normalizeTicker,
  roundMoney,
} from '../lib/tradingEngine';
import type {
  AccountState,
  OrderSide,
  SearchSuggestion,
  StockQuote,
} from '../types/trading';
import { Sparkline } from './Sparkline';

interface TradeTicketProps {
  accountName: string;
  account: AccountState;
  selectedSymbol: string;
  side: OrderSide;
  quote: StockQuote | null;
  isQuoteLoading: boolean;
  quoteError: string | null;
  onRetryQuote: () => void;
  onSelectSymbol: (symbol: string) => void;
  onChangeSide: (side: OrderSide) => void;
  onToggleWatchlist: (symbol: string) => void;
  onSubmitOrder: (side: OrderSide, shares: number) => Promise<{ ok: boolean; error?: string }>;
}

type InputMode = 'shares' | 'amount';

export function TradeTicket({
  accountName,
  account,
  selectedSymbol,
  side,
  quote,
  isQuoteLoading,
  quoteError,
  onRetryQuote,
  onSelectSymbol,
  onChangeSide,
  onToggleWatchlist,
  onSubmitOrder,
}: TradeTicketProps) {
  const [searchText, setSearchText] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>(() => searchLocalCatalog(''));
  const [inputMode, setInputMode] = useState<InputMode>('shares');
  const [rawInput, setRawInput] = useState('1');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const position = account.positions[selectedSymbol];
  const heldShares = position?.shares ?? 0;
  const isWatched = account.watchlist.includes(selectedSymbol);
  const meta = STOCK_CATALOG_MAP[selectedSymbol];
  const quotePrice = quote?.price ?? 0;

  useEffect(() => {
    setSubmitError(null);
  }, [selectedSymbol, side, account.id, rawInput, inputMode]);

  useEffect(() => {
    const trimmed = searchText.trim();
    setSuggestions(searchLocalCatalog(trimmed));
    if (!trimmed) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const results = await searchSymbolsHybrid(trimmed);
      if (!cancelled) {
        setSuggestions(results);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchText]);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (searchWrapRef.current && !searchWrapRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const numericValue = useMemo(() => {
    const parsed = Number.parseFloat(rawInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [rawInput]);

  const computedShares = useMemo(() => {
    if (numericValue <= 0 || quotePrice <= 0) return 0;
    if (inputMode === 'shares') {
      return Math.round(numericValue * 10000) / 10000;
    }
    return Math.floor((numericValue / quotePrice) * 10000) / 10000;
  }, [numericValue, inputMode, quotePrice]);

  const estimatedNotional = useMemo(() => {
    if (quotePrice <= 0) return 0;
    return roundMoney(computedShares * roundMoney(quotePrice));
  }, [computedShares, quotePrice]);

  const estimatedFees = useMemo(() => {
    if (quotePrice <= 0 || computedShares <= 0) return null;
    return calculateFutuUsOrderFees({
      side,
      shares: computedShares,
      price: roundMoney(quotePrice),
    });
  }, [side, computedShares, quotePrice]);

  const estimatedTotalFees = estimatedFees?.total ?? 0;

  const estimatedCashImpact = useMemo(() => {
    if (quotePrice <= 0 || computedShares <= 0) return 0;
    return side === 'BUY'
      ? roundMoney(estimatedNotional + estimatedTotalFees)
      : roundMoney(estimatedNotional - estimatedTotalFees);
  }, [side, quotePrice, computedShares, estimatedNotional, estimatedTotalFees]);

  const maxBuyWholeShares = useMemo(() => {
    if (quotePrice <= 0) return 0;
    return computeMaxAffordableBuyShares({
      cash: account.cash,
      price: quotePrice,
      wholeSharesOnly: true,
    });
  }, [account.cash, quotePrice]);

  const validationError = useMemo(() => {
    if (!quote || quote.price <= 0) {
      return isQuoteLoading
        ? `正在取得 ${selectedSymbol} 最新報價…`
        : `${selectedSymbol} 報價暫時不可用，暫停模擬下單，請刷新重試。`;
    }
    if (side === 'SELL' && heldShares <= 0) {
      return `${accountName} 目前未持有 ${selectedSymbol}，請先買入或切換持倉股。`;
    }
    if (computedShares <= 0) {
      return '請輸入有效股數或金額。';
    }
    if (side === 'BUY' && estimatedCashImpact > account.cash + 0.0001) {
      return `可用現金不足（成交 ${formatUsd(estimatedNotional)} + 手續費 ${formatUsd(estimatedTotalFees)} = 需付 ${formatUsd(estimatedCashImpact)}，可用 ${formatUsd(account.cash)}）。`;
    }
    if (side === 'SELL' && computedShares > heldShares + 0.00001) {
      return `超出可沽持倉（最多可沽 ${formatShares(heldShares)} 股）。`;
    }
    if (side === 'SELL' && account.cash + estimatedCashImpact < -0.0001) {
      return `沽出金額不足以支付交易費用（手續費 ${formatUsd(estimatedTotalFees)}），且帳戶可用現金不足。`;
    }
    return null;
  }, [
    quote,
    isQuoteLoading,
    side,
    heldShares,
    accountName,
    selectedSymbol,
    computedShares,
    estimatedNotional,
    estimatedTotalFees,
    estimatedCashImpact,
    account.cash,
  ]);

  const postTradeCash =
    side === 'BUY'
      ? roundMoney(Math.max(0, account.cash - estimatedCashImpact))
      : roundMoney(Math.max(0, account.cash + estimatedCashImpact));

  const positive = (quote?.changePercent ?? 0) >= 0;

  function pickSymbol(sym: string) {
    const clean = normalizeTicker(sym);
    if (!clean) return;
    onSelectSymbol(clean);
    setSearchText('');
    setDropdownOpen(false);
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (suggestions.length > 0 && searchText.trim() !== '') {
        pickSymbol(suggestions[0].symbol);
      } else {
        const direct = normalizeTicker(searchText);
        if (/^[A-Z]{1,5}(\.[A-Z]{1,2})?$/.test(direct)) {
          pickSymbol(direct);
        }
      }
    } else if (e.key === 'Escape') {
      setDropdownOpen(false);
    }
  }

  function applyBuyPreset(preset: { shares?: number; cashRatio?: number }) {
    setInputMode('shares');
    if (preset.shares !== undefined) {
      setRawInput(String(preset.shares));
      return;
    }
    if (preset.cashRatio !== undefined && quotePrice > 0 && account.cash > 0) {
      const targetBudget = roundMoney(account.cash * preset.cashRatio);
      const wholeShares = computeMaxAffordableBuyShares({
        cash: targetBudget,
        price: quotePrice,
        wholeSharesOnly: true,
      });
      const qty =
        wholeShares >= 1
          ? Math.min(wholeShares, maxBuyWholeShares)
          : computeMaxAffordableBuyShares({
              cash: targetBudget,
              price: quotePrice,
              wholeSharesOnly: false,
            });
      if (qty > 0) {
        setRawInput(String(Number.isInteger(qty) ? qty : Number(qty.toFixed(4))));
      }
    }
  }

  function applySellRatio(ratio: number) {
    if (heldShares <= 0) return;
    setInputMode('shares');
    const qty =
      ratio >= 1
        ? heldShares
        : Math.max(0.0001, Math.floor(heldShares * ratio * 10000) / 10000);
    setRawInput(String(Number.isInteger(qty) ? qty : Number(qty.toFixed(4))));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;
    if (validationError) {
      setSubmitError(validationError);
      return;
    }
    setIsSubmitting(true);
    try {
      const result = await onSubmitOrder(side, computedShares);
      if (!result.ok) {
        setSubmitError(result.error ?? '下單失敗，請檢查輸入。');
      } else {
        setSubmitError(null);
        if (side === 'SELL' && computedShares >= heldShares - 0.00001) {
          setRawInput('1');
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const displayName = quote
    ? meta?.zhName
      ? `${meta.zhName} · ${quote.name}`
      : quote.name
    : meta
      ? `${meta.zhName} · ${meta.name}`
      : selectedSymbol;

  const displayExchange = quote?.exchange ?? meta?.exchange ?? 'US';

  return (
    <aside className="ticket-card" aria-label="模擬下單面板">
      <div className="ticket-top">
        <div>
          <span className="ticket-kicker">MARKET ORDER · 市價下單</span>
          <h2 className="ticket-heading">{accountName} 下單席</h2>
        </div>
        <span
          className="ticket-sim-pill ticket-fee-pill"
          title="參考富途證券(香港)美股固定式費率：佣金 $0.0049/股（最低 $0.99）+ 平台費 $0.005/股（最低 $1.00）+ 交收費 $0.003/股 + 沽出 SEC 規費 0.00206%（最低 $0.01）"
        >
          富途美股費率
        </span>
      </div>

      {/* Ticker Search */}
      <div className="search-wrap" ref={searchWrapRef}>
        <label className="sr-only" htmlFor="ticker-search-input">
          搜尋美股代號或公司名稱
        </label>
        <div className="search-input-box">
          <Search size={15} className="search-icon" />
          <input
            id="ticker-search-input"
            type="text"
            value={searchText}
            onFocus={() => setDropdownOpen(true)}
            onChange={(e) => {
              setSearchText(e.target.value);
              setDropdownOpen(true);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="搜尋美股代號或名稱（如 AAPL、NVDA、BRK.B）"
            autoComplete="off"
          />
          {searchText ? (
            <button
              type="button"
              className="search-clear"
              onClick={() => setSearchText('')}
              aria-label="清除搜尋"
            >
              ×
            </button>
          ) : null}
        </div>

        {dropdownOpen ? (
          <div className="search-dropdown" role="listbox" aria-label="股票搜尋結果">
            {suggestions.map((item) => (
              <button
                key={item.symbol}
                type="button"
                className="search-option"
                onClick={() => pickSymbol(item.symbol)}
              >
                <div>
                  <span className="search-opt-sym mono">{item.symbol}</span>
                  <span className="search-opt-name">
                    {item.zhName ? `${item.zhName} · ${item.name}` : item.name}
                  </span>
                </div>
                <span className="search-opt-exch mono">{item.exchange}</span>
              </button>
            ))}

            {searchText.trim() !== '' &&
            /^[A-Za-z]{1,5}([.-][A-Za-z]{1,2})?$/.test(searchText.trim()) &&
            !suggestions.some(
              (s) => s.symbol === normalizeTicker(searchText),
            ) ? (
              <button
                type="button"
                className="search-option is-direct"
                onClick={() => pickSymbol(searchText)}
              >
                <div>
                  <span className="search-opt-sym mono">{normalizeTicker(searchText)}</span>
                  <span className="search-opt-name">直接查詢並載入此美股代號</span>
                </div>
                <span className="search-opt-exch mono">US</span>
              </button>
            ) : null}

            {suggestions.length === 0 &&
            !/^[A-Za-z]{1,5}([.-][A-Za-z]{1,2})?$/.test(searchText.trim()) ? (
              <div className="search-empty">找不到相關美股，請輸入有效美股代號（如 MSFT）。</div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Selected Quote Header */}
      <div className="quote-box">
        <div className="quote-box-head">
          <div>
            <div className="quote-symbol-row">
              <span className="quote-symbol mono">{selectedSymbol}</span>
              <span className="quote-exchange mono">{displayExchange}</span>
              <span className={`quote-source-tag ${!quote && !isQuoteLoading ? 'is-error' : ''}`}>
                {quote
                  ? formatQuoteSourceLabel(quote.source)
                  : isQuoteLoading
                    ? '載入報價中…'
                    : '報價暫時不可用'}
              </span>
            </div>
            <div className="quote-company">{displayName}</div>
          </div>

          <button
            type="button"
            className={`star-btn ${isWatched ? 'is-starred' : ''}`}
            onClick={() => onToggleWatchlist(selectedSymbol)}
            aria-label={isWatched ? '移出自選股' : '加入自選股'}
            title={isWatched ? '移出自選股' : '加入自選股'}
          >
            <Star size={16} fill={isWatched ? 'currentColor' : 'none'} />
          </button>
        </div>

        {quote ? (
          <>
            <div className="quote-price-row">
              <div>
                <div className={`quote-price mono ${isQuoteLoading ? 'is-pulse' : ''}`}>
                  {formatUsd(quote.price)}
                </div>
                <div className={`quote-change mono ${positive ? 'text-up' : 'text-down'}`}>
                  {positive ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                  {formatUsd(quote.change, { signed: true })} ({formatPercent(quote.changePercent)})
                </div>
              </div>
              <Sparkline points={quote.sparkline} positive={positive} width={96} height={36} />
            </div>

            <div className="quote-stats mono">
              <span>日高 {formatUsd(quote.dayHigh)}</span>
              <span>日低 {formatUsd(quote.dayLow)}</span>
              <span>昨收 {formatUsd(quote.previousClose)}</span>
            </div>
          </>
        ) : (
          <div className="quote-unavailable-box" role="status">
            <div className="quote-unavailable-head">
              <AlertTriangle size={16} />
              <span>{isQuoteLoading ? '正在連線取得最新報價…' : '報價暫時不可用'}</span>
            </div>
            {!isQuoteLoading ? (
              <>
                <p className="quote-unavailable-desc">
                  {quoteError ?? '無法從上游市場數據源取得此美股價格，系統不會以虛假模擬價替代。'}
                </p>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={onRetryQuote}
                >
                  <RefreshCw size={13} />
                  重新取得報價
                </button>
              </>
            ) : null}
          </div>
        )}

        {position ? (
          <div className="quote-holding-banner">
            <span>{accountName} 現有持倉</span>
            <span className="mono">
              {formatShares(position.shares)} 股 · 均價 {formatUsd(position.avgCost)}
            </span>
          </div>
        ) : null}
      </div>

      {/* Order Form */}
      <form className="order-form" onSubmit={(e) => void handleSubmit(e)}>
        <div className="side-toggle" role="group" aria-label="選擇買入或沽出">
          <button
            type="button"
            className={`side-btn ${side === 'BUY' ? 'is-buy-active' : ''}`}
            onClick={() => onChangeSide('BUY')}
          >
            買入 BUY
          </button>
          <button
            type="button"
            className={`side-btn ${side === 'SELL' ? 'is-sell-active' : ''}`}
            onClick={() => onChangeSide('SELL')}
          >
            沽出 SELL
          </button>
        </div>

        <div className="input-label-row">
          <label htmlFor="order-qty-input">
            {inputMode === 'shares' ? '交易股數 (Shares)' : '交易金額 (USD)'}
          </label>
          <div className="mode-switch">
            <button
              type="button"
              className={inputMode === 'shares' ? 'is-active' : ''}
              onClick={() => {
                if (inputMode !== 'shares') {
                  setInputMode('shares');
                  setRawInput(computedShares > 0 ? String(computedShares) : '1');
                }
              }}
            >
              按股數
            </button>
            <button
              type="button"
              className={inputMode === 'amount' ? 'is-active' : ''}
              onClick={() => {
                if (inputMode !== 'amount') {
                  setInputMode('amount');
                  setRawInput(estimatedNotional > 0 ? String(Math.round(estimatedNotional)) : '500');
                }
              }}
            >
              按金額
            </button>
          </div>
        </div>

        <div className="qty-input-wrap">
          {inputMode === 'amount' ? <span className="input-prefix mono">$</span> : null}
          <input
            id="order-qty-input"
            type="number"
            min="0"
            step={inputMode === 'shares' ? 'any' : '50'}
            value={rawInput}
            onChange={(e) => setRawInput(e.target.value)}
            className="mono"
            placeholder={inputMode === 'shares' ? '輸入股數' : '輸入金額'}
          />
          <span className="input-suffix mono">
            {inputMode === 'shares' ? '股' : 'USD'}
          </span>
        </div>

        {side === 'BUY' ? (
          <div className="preset-row">
            <button type="button" className="preset-chip" onClick={() => applyBuyPreset({ shares: 1 })}>
              1 股
            </button>
            <button type="button" className="preset-chip" onClick={() => applyBuyPreset({ shares: 5 })}>
              5 股
            </button>
            <button type="button" className="preset-chip" onClick={() => applyBuyPreset({ shares: 10 })}>
              10 股
            </button>
            <button
              type="button"
              className="preset-chip"
              onClick={() => applyBuyPreset({ cashRatio: 0.25 })}
              disabled={quotePrice <= 0 || account.cash <= 0}
            >
              25% 現金
            </button>
            <button
              type="button"
              className="preset-chip"
              onClick={() => applyBuyPreset({ cashRatio: 0.5 })}
              disabled={quotePrice <= 0 || account.cash <= 0}
            >
              50% 現金
            </button>
            <button
              type="button"
              className="preset-chip"
              onClick={() => applyBuyPreset({ cashRatio: 1 })}
              disabled={quotePrice <= 0 || account.cash <= 0}
            >
              全倉
            </button>
          </div>
        ) : (
          <div className="preset-row">
            <button
              type="button"
              className="preset-chip"
              onClick={() => applySellRatio(0.25)}
              disabled={heldShares <= 0}
            >
              沽 25%
            </button>
            <button
              type="button"
              className="preset-chip"
              onClick={() => applySellRatio(0.5)}
              disabled={heldShares <= 0}
            >
              沽 50%
            </button>
            <button
              type="button"
              className="preset-chip"
              onClick={() => applySellRatio(0.75)}
              disabled={heldShares <= 0}
            >
              沽 75%
            </button>
            <button
              type="button"
              className="preset-chip"
              onClick={() => applySellRatio(1)}
              disabled={heldShares <= 0}
            >
              全部清倉
            </button>
          </div>
        )}

        <div className="order-summary">
          <div className="summary-row">
            <span>盤口類型</span>
            <span className="mono">市價盤 (即時模擬成交)</span>
          </div>
          <div className="summary-row">
            <span>預計成交股數</span>
            <span className="mono">{quote ? `${formatShares(computedShares)} 股` : '—'}</span>
          </div>
          <div className="summary-row">
            <span>最新參考價</span>
            <span className="mono">{quote ? formatUsd(quote.price) : '報價暫時不可用'}</span>
          </div>
          <div className="summary-row">
            <span>預計成交金額</span>
            <span className="mono">{quote ? formatUsd(estimatedNotional) : '—'}</span>
          </div>

          <div className="fee-breakdown-box" aria-label="預估富途美股交易費用明細">
            <div className="summary-row fee-breakdown-head">
              <span>預估交易費用（富途香港標準）</span>
              <span className="mono fee-total-val">
                {estimatedFees ? formatUsd(estimatedFees.total) : '—'}
              </span>
            </div>
            {estimatedFees ? (
              <div className="fee-breakdown-items mono">
                <div className="fee-item-row">
                  <span>佣金（$0.0049/股，最低$0.99）</span>
                  <span>{formatUsd(estimatedFees.commission)}</span>
                </div>
                <div className="fee-item-row">
                  <span>平台使用費（固定式 $0.005/股，最低$1）</span>
                  <span>{formatUsd(estimatedFees.platformFee)}</span>
                </div>
                <div className="fee-item-row">
                  <span>交收費（$0.003/股）</span>
                  <span>{formatUsd(estimatedFees.settlementFee)}</span>
                </div>
                {side === 'SELL' ? (
                  <>
                    <div className="fee-item-row">
                      <span>SEC 證監會規費（0.00206%，最低$0.01）</span>
                      <span>{formatUsd(estimatedFees.secFee)}</span>
                    </div>
                    <div className="fee-item-row is-muted">
                      <span>FINRA 交易活動費（2026 Q4 暫免）</span>
                      <span>{formatUsd(estimatedFees.tafFee)}</span>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="summary-row summary-row-total">
            <span>{side === 'BUY' ? '預計扣減現金（含費用）' : '預計實收現金（扣費用）'}</span>
            <span className="mono">{quote ? formatUsd(estimatedCashImpact) : '—'}</span>
          </div>
          <div className="summary-row">
            <span>成交後可用現金</span>
            <span className="mono">{quote ? formatUsd(postTradeCash) : formatUsd(account.cash)}</span>
          </div>
        </div>

        {submitError || validationError ? (
          <div className="form-error" role="alert">
            {submitError ?? validationError}
          </div>
        ) : null}

        <button
          type="submit"
          className={`btn-submit ${side === 'BUY' ? 'is-buy' : 'is-sell'}`}
          disabled={Boolean(validationError) || isSubmitting}
        >
          {isSubmitting
            ? '撮合下單中…'
            : side === 'BUY'
              ? `確認模擬買入 ${selectedSymbol}`
              : `確認模擬沽出 ${selectedSymbol}`}
        </button>

        <p className="ticket-disclaimer">
          <ShieldAlert size={13} />
          此為虛擬證券模擬下單，以最新市場報價即時撮合並按富途香港美股標準計費，不涉及真實資金或真實券商交收。
        </p>
      </form>
    </aside>
  );
}
