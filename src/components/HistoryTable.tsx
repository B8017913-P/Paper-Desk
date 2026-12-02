import { useMemo, useState } from 'react';
import { History } from 'lucide-react';
import { STOCK_CATALOG_MAP } from '../data/symbols';
import { formatQuoteSourceLabel } from '../lib/marketData';
import { formatShares, formatTimestampHk, formatUsd } from '../lib/tradingEngine';
import type { OrderSide, TradeFill } from '../types/trading';

interface HistoryTableProps {
  accountName: string;
  fills: TradeFill[];
  onSelectSymbol: (symbol: string) => void;
}

type SideFilter = 'ALL' | OrderSide;

export function HistoryTable({ accountName, fills, onSelectSymbol }: HistoryTableProps) {
  const [filter, setFilter] = useState<SideFilter>('ALL');

  const filtered = useMemo(() => {
    if (filter === 'ALL') return fills;
    return fills.filter((item) => item.side === filter);
  }, [fills, filter]);

  if (fills.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-icon">
          <History size={22} />
        </div>
        <h3>{accountName} 暫無成交紀錄</h3>
        <p>當你或綁定的 Cursor Project Agent 執行模擬買入或沽出後，此帳戶的每筆成交將即時寫入共享帳本並顯示於此。</p>
      </div>
    );
  }

  return (
    <div className="history-section">
      <div className="subtoolbar">
        <div className="filter-pills" role="group" aria-label="篩選買賣方向">
          <button
            type="button"
            className={`filter-pill ${filter === 'ALL' ? 'is-active' : ''}`}
            onClick={() => setFilter('ALL')}
          >
            全部 ({fills.length})
          </button>
          <button
            type="button"
            className={`filter-pill ${filter === 'BUY' ? 'is-active' : ''}`}
            onClick={() => setFilter('BUY')}
          >
            買入 ({fills.filter((f) => f.side === 'BUY').length})
          </button>
          <button
            type="button"
            className={`filter-pill ${filter === 'SELL' ? 'is-active' : ''}`}
            onClick={() => setFilter('SELL')}
          >
            沽出 ({fills.filter((f) => f.side === 'SELL').length})
          </button>
        </div>
        <span className="subtoolbar-note mono">只顯示 {accountName} 獨立成交紀錄</span>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>成交時間</th>
              <th>方向</th>
              <th>股票</th>
              <th className="num">股數</th>
              <th className="num">成交價</th>
              <th className="num">成交金額</th>
              <th className="num">已實現盈虧</th>
              <th className="num">報價來源</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((fill) => {
              const meta = STOCK_CATALOG_MAP[fill.symbol];
              const realizedClass =
                fill.realizedPnl === null
                  ? 'text-muted'
                  : fill.realizedPnl > 0
                    ? 'text-up'
                    : fill.realizedPnl < 0
                      ? 'text-down'
                      : 'text-muted';

              return (
                <tr key={fill.id} onClick={() => onSelectSymbol(fill.symbol)}>
                  <td className="mono muted-cell">{formatTimestampHk(fill.executedAt)}</td>
                  <td>
                    <span className={`side-tag ${fill.side === 'BUY' ? 'is-buy' : 'is-sell'}`}>
                      {fill.side === 'BUY' ? '買入' : '沽出'}
                    </span>
                  </td>
                  <td>
                    <div className="cell-symbol">
                      <div className="cell-symbol-top">
                        <span className="ticker-code mono">{fill.symbol}</span>
                        {fill.actor?.startsWith('agent:') ? (
                          <span className="agent-fill-tag mono">API Agent</span>
                        ) : null}
                      </div>
                      <span className="ticker-name">
                        {meta?.zhName ? `${meta.zhName} · ${fill.name}` : fill.name}
                      </span>
                      {fill.note ? <span className="fill-note">{fill.note}</span> : null}
                    </div>
                  </td>
                  <td className="num mono">{formatShares(fill.shares)}</td>
                  <td className="num mono">{formatUsd(fill.price)}</td>
                  <td className="num mono strong">{formatUsd(fill.total)}</td>
                  <td className={`num mono ${realizedClass}`}>
                    {fill.realizedPnl === null
                      ? '—'
                      : formatUsd(fill.realizedPnl, { signed: true })}
                  </td>
                  <td className="num">
                    <span className="source-mini">{formatQuoteSourceLabel(fill.quoteSource)}</span>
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
