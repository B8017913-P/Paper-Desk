import { BriefcaseBusiness } from 'lucide-react';
import { STOCK_CATALOG_MAP } from '../data/symbols';
import { formatPercent, formatShares, formatUsd } from '../lib/tradingEngine';
import type { OrderSide, PositionValuation } from '../types/trading';

interface HoldingsTableProps {
  accountName: string;
  availableCash: number;
  holdings: PositionValuation[];
  quickSymbols: string[];
  selectedSymbol: string;
  isQuoteLoading: boolean;
  onQuickTrade: (symbol: string, side: OrderSide) => void;
}

export function HoldingsTable({
  accountName,
  availableCash,
  holdings,
  quickSymbols,
  selectedSymbol,
  isQuoteLoading,
  onQuickTrade,
}: HoldingsTableProps) {
  if (holdings.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-icon">
          <BriefcaseBusiness size={22} />
        </div>
        <h3>{accountName} 暫時未有任何美股持倉</h3>
        <p>
          帳戶現有 USD {formatUsd(availableCash)} 模擬可用現金。你可以直接在右側下單面板搜尋任何美股代號，或點選下方焦點股票開倉：
        </p>
        <div className="empty-quick-picks">
          {quickSymbols.slice(0, 6).map((sym) => {
            const meta = STOCK_CATALOG_MAP[sym];
            return (
              <button
                key={sym}
                type="button"
                className="quick-pick-chip"
                onClick={() => onQuickTrade(sym, 'BUY')}
              >
                <span className="mono">{sym}</span>
                {meta?.zhName ? <span className="quick-pick-zh">{meta.zhName}</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>股票</th>
            <th className="num">股數</th>
            <th className="num" title="含買入佣金、平台費及交收費之攤薄每股成本">
              平均成本
            </th>
            <th className="num">最新價</th>
            <th className="num">持倉市值</th>
            <th className="num">未實現盈虧</th>
            <th className="num">倉位</th>
            <th className="num">快捷交易</th>
          </tr>
        </thead>
        <tbody>
          {holdings.map((item) => {
            const { position, quote } = item;
            const meta = STOCK_CATALOG_MAP[position.symbol];
            const pnlClass = !quote
              ? 'text-muted'
              : item.unrealizedPnl > 0
                ? 'text-up'
                : item.unrealizedPnl < 0
                  ? 'text-down'
                  : 'text-muted';
            const isSelected = selectedSymbol === position.symbol;

            return (
              <tr
                key={position.symbol}
                className={isSelected ? 'is-selected' : ''}
                onClick={() => onQuickTrade(position.symbol, 'BUY')}
              >
                <td>
                  <div className="cell-symbol">
                    <span className="ticker-code mono">{position.symbol}</span>
                    <span className="ticker-name">
                      {meta?.zhName ? `${meta.zhName} · ${position.name}` : position.name}
                    </span>
                  </div>
                </td>
                <td className="num mono">{formatShares(position.shares)}</td>
                <td className="num mono">{formatUsd(position.avgCost)}</td>
                <td className="num mono">
                  {quote ? (
                    <>
                      <div>{formatUsd(quote.price)}</div>
                      <div
                        className={`sub-num ${
                          quote.changePercent > 0
                            ? 'text-up'
                            : quote.changePercent < 0
                              ? 'text-down'
                              : 'text-muted'
                        }`}
                      >
                        {formatPercent(quote.changePercent)}
                      </div>
                    </>
                  ) : (
                    <span className="quote-na-label">
                      {isQuoteLoading ? '載入中…' : '報價暫時不可用'}
                    </span>
                  )}
                </td>
                <td className="num mono strong">
                  {formatUsd(item.marketValue)}
                  {!quote ? <div className="sub-num text-muted">成本估值</div> : null}
                </td>
                <td className={`num mono ${pnlClass}`}>
                  {quote ? (
                    <>
                      <div>{formatUsd(item.unrealizedPnl, { signed: true })}</div>
                      <div className="sub-num">{formatPercent(item.unrealizedPnlPercent)}</div>
                    </>
                  ) : (
                    <span>—</span>
                  )}
                </td>
                <td className="num mono">{item.weightPercent.toFixed(1)}%</td>
                <td
                  className="num"
                  onClick={(e) => {
                    e.stopPropagation();
                  }}
                >
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn-action-buy"
                      onClick={() => onQuickTrade(position.symbol, 'BUY')}
                    >
                      買入
                    </button>
                    <button
                      type="button"
                      className="btn-action-sell"
                      onClick={() => onQuickTrade(position.symbol, 'SELL')}
                    >
                      沽出
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
