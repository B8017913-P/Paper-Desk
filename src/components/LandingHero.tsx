import { AlertTriangle, ArrowRight, ShieldAlert } from 'lucide-react';
import { ACCOUNT_PROFILES, STARTING_CASH_USD } from '../data/accounts';
import { evaluateAccount, formatPercent, formatUsd } from '../lib/tradingEngine';
import type { AccountId, AccountState, QuoteStatus, StockQuote } from '../types/trading';

interface LandingHeroProps {
  accounts: Record<AccountId, AccountState>;
  quotes: Record<string, StockQuote>;
  quoteStatus: QuoteStatus;
  invalidAccountParam?: string | null;
  onSelectAccount: (id: AccountId) => void;
}

export function LandingHero({
  accounts,
  quotes,
  quoteStatus,
  invalidAccountParam,
  onSelectAccount,
}: LandingHeroProps) {
  const pillClass =
    quoteStatus === 'live'
      ? 'pill-live'
      : quoteStatus === 'loading'
        ? 'pill-loading'
        : quoteStatus === 'partial'
          ? 'pill-partial'
          : 'pill-error';

  const pillText =
    quoteStatus === 'live'
      ? '美股延遲報價'
      : quoteStatus === 'loading'
        ? '載入報價中…'
        : quoteStatus === 'partial'
          ? '部分報價暫時不可用'
          : '報價暫時不可用';

  const startingCashLabel = `USD $${STARTING_CASH_USD.toLocaleString('en-US')}`;

  return (
    <div className="hero-shell">
      <div className="hero-backdrop" aria-hidden="true" />
      <header className="hero-topbar">
        <div className="brand-lockup">
          <div className="brand-seal" aria-hidden="true">
            紙
          </div>
          <div>
            <div className="brand-title">
              紙盤 <span className="brand-en">PAPERDESK</span>
            </div>
            <div className="brand-sub">美股虛擬證券 · 獨立帳戶模擬台</div>
          </div>
        </div>

        <div className="hero-pills">
          <span className="pill pill-sim">
            <ShieldAlert size={13} />
            虛擬投資／模擬交易
          </span>
          <span className={`pill ${pillClass}`}>
            <span className="status-dot" />
            {pillText}
          </span>
        </div>
      </header>

      <main className="hero-main">
        {invalidAccountParam ? (
          <div className="quote-error-banner" role="alert">
            <div className="quote-error-banner-text">
              <AlertTriangle size={16} />
              <span>
                <strong>找不到帳戶代碼「{invalidAccountParam}」</strong> — 為免誤入錯誤帳戶，系統已停留於四席總覽。支援代碼：
                <span className="mono"> duan / thiel (til) / buffett / pelosi</span>
              </span>
            </div>
          </div>
        ) : null}

        <section className="hero-intro">
          <p className="hero-kicker">
            US EQUITIES PAPER TRADING DESK · {startingCashLabel} PER SEAT
          </p>
          <h1 className="hero-headline">
            四席獨立操盤，
            <br />
            美股紙上實戰。
          </h1>
          <p className="hero-lead">
            選擇任一虛擬投資席位即可入座，或透過專屬連結 <span className="mono">?account=duan</span>{' '}
            直達指定帳戶。四個帳戶各自擁有獨立 {startingCashLabel}{' '}
            模擬本金、持倉組合與成交紀錄，全程無真實資金、無需開戶或存款。
          </p>
        </section>

        <section className="hero-accounts" aria-label="選擇虛擬帳戶">
          <div className="hero-accounts-label">
            <span>選擇交易帳戶</span>
            <span className="mono-note">4 FIXED SEATS · DEEP-LINK READY · LOCAL PERSISTENCE</span>
          </div>

          <div className="hero-account-grid">
            {ACCOUNT_PROFILES.map((profile) => {
              const state = accounts[profile.id];
              const valuation = evaluateAccount(state, quotes);
              const positionCount = valuation.holdings.length;
              const fillCount = state.fills.length;
              const pnlClass =
                valuation.totalPnl > 0
                  ? 'text-up'
                  : valuation.totalPnl < 0
                    ? 'text-down'
                    : 'text-muted';

              return (
                <button
                  key={profile.id}
                  type="button"
                  className="seat-card"
                  style={{ '--seat-accent': profile.accentColor } as React.CSSProperties}
                  onClick={() => onSelectAccount(profile.id)}
                  data-account-id={profile.id}
                >
                  <div className="seat-card-top">
                    <div className="seat-monogram">{profile.monogram}</div>
                    <span className="seat-focus">{profile.focusLabel}</span>
                  </div>

                  <div className="seat-identity">
                    <div className="seat-identity-row">
                      <h2 className="seat-name">{profile.name}</h2>
                      <span className="seat-id-badge mono">?account={profile.id}</span>
                    </div>
                    <span className="seat-en">{profile.englishName}</span>
                  </div>

                  <p className="seat-tagline">{profile.tagline}</p>

                  <div className="seat-metrics">
                    <div>
                      <span className="seat-metric-label">總資產淨值</span>
                      <span className="seat-metric-value mono">
                        {formatUsd(valuation.totalEquity)}
                      </span>
                    </div>
                    <div className="seat-metric-right">
                      <span className="seat-metric-label">累計回報</span>
                      <span className={`seat-metric-sub mono ${pnlClass}`}>
                        {formatPercent(valuation.totalPnlPercent)}
                      </span>
                    </div>
                  </div>

                  <div className="seat-card-footer">
                    <span className="seat-meta mono">
                      {positionCount > 0 || fillCount > 0
                        ? `${positionCount} 隻持倉 · ${fillCount} 筆成交`
                        : `待開倉 · ${formatUsd(state.cash)} 可用現金`}
                    </span>
                    <span className="seat-enter">
                      進入交易席
                      <ArrowRight size={15} />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="hero-footer">
        <span>聲明：本平台僅供虛擬投資與模擬交易練習，非持牌券商，不涉及真實資金或存款。</span>
        <span className="mono">數據儲存於本機瀏覽器 localStorage · 真實美股延遲報價</span>
      </footer>
    </div>
  );
}
