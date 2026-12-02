import { RotateCcw } from 'lucide-react';
import { ACCOUNT_MAP } from '../data/accounts';
import { formatPercent, formatUsd } from '../lib/tradingEngine';
import type { AccountId, AccountValuation } from '../types/trading';

interface PortfolioSummaryProps {
  accountId: AccountId;
  valuation: AccountValuation;
  fillCount: number;
  onRequestReset: () => void;
}

export function PortfolioSummary({
  accountId,
  valuation,
  fillCount,
  onRequestReset,
}: PortfolioSummaryProps) {
  const profile = ACCOUNT_MAP[accountId];
  const equityPct =
    valuation.totalEquity > 0
      ? Math.min(100, Math.max(0, (valuation.marketValue / valuation.totalEquity) * 100))
      : 0;
  const cashPct = Math.max(0, 100 - equityPct);

  const totalPnlClass =
    valuation.totalPnl > 0 ? 'text-up' : valuation.totalPnl < 0 ? 'text-down' : '';
  const unrealizedClass =
    valuation.unrealizedPnl > 0
      ? 'text-up'
      : valuation.unrealizedPnl < 0
        ? 'text-down'
        : 'text-muted';
  const realizedClass =
    valuation.realizedPnl > 0
      ? 'text-up'
      : valuation.realizedPnl < 0
        ? 'text-down'
        : 'text-muted';

  return (
    <section
      className="summary-strip"
      style={{ '--seat-accent': profile.accentColor } as React.CSSProperties}
      aria-label={`${profile.name} 投資組合概覽`}
    >
      <div className="summary-head">
        <div className="summary-investor">
          <div className="summary-monogram">{profile.monogram}</div>
          <div>
            <div className="summary-name-row">
              <h1 className="summary-name">{profile.name}</h1>
              <span className="summary-badge">{profile.focusLabel}</span>
              <span className="summary-sim-tag">獨立模擬帳戶</span>
            </div>
            <p className="summary-tagline">{profile.tagline}</p>
          </div>
        </div>

        <button
          type="button"
          className="btn-ghost btn-sm"
          onClick={onRequestReset}
          title="將此帳戶重設回 USD $1,000,000 模擬本金"
        >
          <RotateCcw size={14} />
          重設帳戶
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card kpi-primary">
          <span className="kpi-label">總資產淨值 (USD)</span>
          <span className="kpi-value mono">{formatUsd(valuation.totalEquity)}</span>
          <span className="kpi-meta mono">
            起始本金 {formatUsd(valuation.startingCash)} · {fillCount} 筆成交
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">可用現金</span>
          <span className="kpi-value mono">{formatUsd(valuation.cash)}</span>
          <span className="kpi-meta mono">佔總資產 {cashPct.toFixed(1)}%</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">持倉市值</span>
          <span className="kpi-value mono">{formatUsd(valuation.marketValue)}</span>
          <span className="kpi-meta mono">
            {valuation.holdings.length} 隻美股 · 倉位 {equityPct.toFixed(1)}%
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">累計總盈虧</span>
          <span className={`kpi-value mono ${totalPnlClass}`}>
            {formatUsd(valuation.totalPnl, { signed: true })}
            <span className="kpi-pct">{formatPercent(valuation.totalPnlPercent)}</span>
          </span>
          <span className="kpi-meta mono">
            未實現{' '}
            <strong className={unrealizedClass}>
              {formatUsd(valuation.unrealizedPnl, { signed: true })}
            </strong>
            {' · '}已實現{' '}
            <strong className={realizedClass}>
              {formatUsd(valuation.realizedPnl, { signed: true })}
            </strong>
          </span>
        </div>
      </div>

      <div className="allocation-bar-wrap" aria-label="資金配置比例">
        <div className="allocation-track">
          <div className="allocation-equity" style={{ width: `${equityPct}%` }} />
        </div>
        <div className="allocation-legend mono">
          <span>美股持倉 {equityPct.toFixed(1)}%</span>
          <span>現金儲備 {cashPct.toFixed(1)}%</span>
        </div>
      </div>
    </section>
  );
}
