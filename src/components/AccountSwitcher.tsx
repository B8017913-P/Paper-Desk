import { ACCOUNT_PROFILES } from '../data/accounts';
import { evaluateAccount, formatPercent, formatUsd } from '../lib/tradingEngine';
import type { AccountId, AccountState, StockQuote } from '../types/trading';

interface AccountSwitcherProps {
  activeAccountId: AccountId;
  accounts: Record<AccountId, AccountState>;
  quotes: Record<string, StockQuote>;
  onChange: (id: AccountId) => void;
}

export function AccountSwitcher({
  activeAccountId,
  accounts,
  quotes,
  onChange,
}: AccountSwitcherProps) {
  return (
    <nav className="account-switcher" aria-label="切換模擬帳戶">
      {ACCOUNT_PROFILES.map((profile) => {
        const isActive = profile.id === activeAccountId;
        const valuation = evaluateAccount(accounts[profile.id], quotes);
        const pnlClass =
          valuation.totalPnl > 0 ? 'text-up' : valuation.totalPnl < 0 ? 'text-down' : 'text-muted';

        return (
          <button
            key={profile.id}
            type="button"
            className={`switcher-pill ${isActive ? 'is-active' : ''}`}
            style={{ '--seat-accent': profile.accentColor } as React.CSSProperties}
            onClick={() => onChange(profile.id)}
            aria-current={isActive ? 'page' : undefined}
          >
            <span className="switcher-monogram">{profile.monogram}</span>
            <span className="switcher-text">
              <span className="switcher-name">{profile.name}</span>
              <span className="switcher-equity mono">
                {formatUsd(valuation.totalEquity, { compact: true })}
                <span className={`switcher-pct ${pnlClass}`}>
                  {valuation.totalPnl !== 0 ? ` ${formatPercent(valuation.totalPnlPercent)}` : ''}
                </span>
              </span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
