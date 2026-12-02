import { useMemo, useState } from 'react';
import { Star } from 'lucide-react';
import { STOCK_CATALOG_MAP, US_STOCK_CATALOG } from '../data/symbols';
import { formatPercent, formatUsd } from '../lib/tradingEngine';
import type { OrderSide, StockQuote } from '../types/trading';
import { Sparkline } from './Sparkline';

interface WatchlistBoardProps {
  watchlist: string[];
  quotes: Record<string, StockQuote>;
  selectedSymbol: string;
  isQuoteLoading: boolean;
  onSelectTrade: (symbol: string, side: OrderSide) => void;
  onToggleWatchlist: (symbol: string) => void;
}

type BoardMode = 'watchlist' | 'popular';

export function WatchlistBoard({
  watchlist,
  quotes,
  selectedSymbol,
  isQuoteLoading,
  onSelectTrade,
  onToggleWatchlist,
}: WatchlistBoardProps) {
  const [mode, setMode] = useState<BoardMode>('watchlist');

  const symbols = useMemo(() => {
    if (mode === 'watchlist') {
      return watchlist;
    }
    return US_STOCK_CATALOG.slice(0, 18).map((item) => item.symbol);
  }, [mode, watchlist]);

  const watchSet = useMemo(() => new Set(watchlist), [watchlist]);

  return (
    <div className="watchlist-section">
      <div className="subtoolbar">
        <div className="filter-pills" role="group" aria-label="行情列表切換">
          <button
            type="button"
            className={`filter-pill ${mode === 'watchlist' ? 'is-active' : ''}`}
            onClick={() => setMode('watchlist')}
          >
            帳戶自選 ({watchlist.length})
          </button>
          <button
            type="button"
            className={`filter-pill ${mode === 'popular' ? 'is-active' : ''}`}
            onClick={() => setMode('popular')}
          >
            熱門美股 ({Math.min(18, US_STOCK_CATALOG.length)})
          </button>
        </div>
        <span className="subtoolbar-note">點選任何股票即可載入右側下單面板</span>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: 38 }} aria-label="自選" />
              <th>股票</th>
              <th className="hide-sm">板塊</th>
              <th className="num hide-xs">走勢</th>
              <th className="num">最新價</th>
              <th className="num">漲跌幅</th>
              <th className="num">下單</th>
            </tr>
          </thead>
          <tbody>
            {symbols.map((sym) => {
              const quote = quotes[sym] ?? null;
              const meta = STOCK_CATALOG_MAP[sym];
              const isWatched = watchSet.has(sym);
              const isSelected = selectedSymbol === sym;
              const positive = (quote?.changePercent ?? 0) >= 0;
              const displayName = quote
                ? meta?.zhName
                  ? `${meta.zhName} · ${quote.name}`
                  : quote.name
                : meta
                  ? `${meta.zhName} · ${meta.name}`
                  : sym;

              return (
                <tr
                  key={sym}
                  className={isSelected ? 'is-selected' : ''}
                  onClick={() => onSelectTrade(sym, 'BUY')}
                >
                  <td
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  >
                    <button
                      type="button"
                      className={`star-btn ${isWatched ? 'is-starred' : ''}`}
                      onClick={() => onToggleWatchlist(sym)}
                      aria-label={isWatched ? `從自選移除 ${sym}` : `加入自選 ${sym}`}
                      title={isWatched ? '移出自選股' : '加入自選股'}
                    >
                      <Star size={14} fill={isWatched ? 'currentColor' : 'none'} />
                    </button>
                  </td>
                  <td>
                    <div className="cell-symbol">
                      <span className="ticker-code mono">{sym}</span>
                      <span className="ticker-name">{displayName}</span>
                    </div>
                  </td>
                  <td className="hide-sm muted-cell">{meta?.sector ?? quote?.exchange ?? 'US'}</td>
                  <td className="num hide-xs">
                    {quote ? (
                      <Sparkline points={quote.sparkline} positive={positive} width={76} height={24} />
                    ) : (
                      <span className="text-muted mono">—</span>
                    )}
                  </td>
                  <td className="num mono strong">
                    {quote ? (
                      formatUsd(quote.price)
                    ) : (
                      <span className="quote-na-label">
                        {isQuoteLoading ? '載入中…' : '報價暫時不可用'}
                      </span>
                    )}
                  </td>
                  <td className={`num mono ${quote ? (positive ? 'text-up' : 'text-down') : 'text-muted'}`}>
                    {quote ? (
                      <>
                        <div>{formatPercent(quote.changePercent)}</div>
                        <div className="sub-num">{formatUsd(quote.change, { signed: true })}</div>
                      </>
                    ) : (
                      <span>—</span>
                    )}
                  </td>
                  <td
                    className="num"
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  >
                    <button
                      type="button"
                      className="btn-action-buy"
                      onClick={() => onSelectTrade(sym, 'BUY')}
                    >
                      交易
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
