import { useRef } from 'react';
import { Download, Link2, Lock, RotateCcw, Unlock, Upload } from 'lucide-react';
import { ACCOUNT_MAP, STARTING_CASH_USD } from '../data/accounts';
import { formatPercent, formatUsd } from '../lib/tradingEngine';
import type { AccountId, AccountValuation } from '../types/trading';

interface PortfolioSummaryProps {
  accountId: AccountId;
  valuation: AccountValuation;
  fillCount: number;
  isPersonaLocked: boolean;
  onCopyDeepLink: () => void;
  onToggleLock: () => void;
  onExportJson: () => void;
  onImportJson: (rawJson: string) => void;
  onRequestReset: () => void;
}

export function PortfolioSummary({
  accountId,
  valuation,
  fillCount,
  isPersonaLocked,
  onCopyDeepLink,
  onToggleLock,
  onExportJson,
  onImportJson,
  onRequestReset,
}: PortfolioSummaryProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      onImportJson(text);
    } catch {
      onImportJson('');
    }
  }

  return (
    <section
      className="summary-strip"
      style={{ '--seat-accent': profile.accentColor } as React.CSSProperties}
      aria-label={`${profile.name} 投資組合概覽`}
      data-active-account={accountId}
    >
      <div className="summary-head">
        <div className="summary-investor">
          <div className="summary-monogram">{profile.monogram}</div>
          <div>
            <div className="summary-name-row">
              <h1 className="summary-name">{profile.name}</h1>
              <span className="summary-badge">{profile.focusLabel}</span>
              <span className="summary-id-tag mono">ID: {accountId}</span>
              {isPersonaLocked ? (
                <span className="summary-lock-tag">
                  <Lock size={11} />
                  專屬席位鎖定
                </span>
              ) : (
                <span className="summary-sim-tag">獨立模擬帳戶</span>
              )}
            </div>
            <p className="summary-tagline">{profile.tagline}</p>
          </div>
        </div>

        <div className="summary-actions">
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={onCopyDeepLink}
            title={`複製 ${profile.name} 專屬連結 (?account=${accountId})`}
          >
            <Link2 size={14} />
            複製連結
          </button>

          <button
            type="button"
            className={`btn-ghost btn-sm ${isPersonaLocked ? 'is-active-lock' : ''}`}
            onClick={onToggleLock}
            title={
              isPersonaLocked
                ? '解除專屬席位鎖定，允許切換至其他三個帳戶'
                : '鎖定為此專屬帳戶（?lock=1），防止誤切換到錯誤席位'
            }
          >
            {isPersonaLocked ? <Unlock size={14} /> : <Lock size={14} />}
            {isPersonaLocked ? '解除鎖定' : '鎖定席位'}
          </button>

          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={onExportJson}
            title={`匯出 ${profile.name} (${accountId}) 的 localStorage 相容 JSON 快照`}
          >
            <Download size={14} />
            匯出 JSON
          </button>

          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => fileInputRef.current?.click()}
            title={`匯入僅屬於 ${profile.name} (${accountId}) 的 JSON 快照`}
          >
            <Upload size={14} />
            匯入 JSON
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            aria-label={`匯入 ${profile.name} 帳戶 JSON`}
            onChange={(e) => void handleFileChange(e)}
          />

          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={onRequestReset}
            title={`將此帳戶重設回 USD $${STARTING_CASH_USD.toLocaleString('en-US')} 模擬本金`}
          >
            <RotateCcw size={14} />
            重設帳戶
          </button>
        </div>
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
            {' · '}累計費用{' '}
            <strong className="fee-accent">{formatUsd(valuation.totalFees)}</strong>
          </span>
        </div>
      </div>

      <div className="allocation-bar-wrap" aria-label="資金配置比例">
        <div className="allocation-track">
          <div className="allocation-equity" style={{ width: `${equityPct}%` }} />
        </div>
        <div className="allocation-legend mono">
          <span>美股持倉 {equityPct.toFixed(1)}%</span>
          <span
            className="portfolio-fee-summary"
            title="按富途香港美股標準計算：佣金 $0.0049/股（最低 $0.99）、固定平台費 $0.005/股（最低 $1.00）、交收費 $0.003/股、沽出 SEC 規費 0.00206%（最低 $0.01）、FINRA TAF 2026 Q4 暫免"
          >
            累計費用 {formatUsd(valuation.totalFees)}（佣金{' '}
            {formatUsd(valuation.feeBreakdown.commission)} · 平台費{' '}
            {formatUsd(valuation.feeBreakdown.platformFee)} · 交收{' '}
            {formatUsd(valuation.feeBreakdown.settlementFee)} · SEC{' '}
            {formatUsd(valuation.feeBreakdown.secFee)}）
          </span>
          <span>現金儲備 {cashPct.toFixed(1)}%</span>
        </div>
      </div>
    </section>
  );
}
