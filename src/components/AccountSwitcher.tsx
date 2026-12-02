import { Lock } from 'lucide-react';
import { ACCOUNT_PROFILES } from '../data/accounts';
import { evaluateAccount, formatPercent, formatUsd } from '../lib/tradingEngine';
import type { AccountId, AccountState, StockQuote } from '../types/trading';

interface AccountSwitcherProps {
  activeAccountId: AccountId;
  accounts: Record<AccountId, AccountState>;
  quotes: Record<string, StockQuote>;
  isPersonaLocked?: boolean;
  onChange: (id: AccountId) => void;
}

export function AccountSwitcher({
  activeAccountId,
  accounts,
  quotes,
  isPersonaLocked = false,
  onChange,
}: AccountSwitcherProps) {
  return (
    <nav className="account-switcher" aria-label="切換模擬帳戶">
      {ACCOUNT_PROFILES.map((profile) => {
        const isActive = profile.id === activeAccountId;
        const isLockedOut = isPersonaLocked && !isActive;
        const valuation = evaluateAccount(accounts[profile.id], quotes);
        const pnlClass =
          valuation.totalPnl > 0 ? 'text-up' : valuation.totalPnl < 0 ? 'text-down' : 'text-muted';

        return (
          <button
            key={profile.id}
            type="button"
            className={`switcher-pill ${isActive ? 'is-active' : ''} ${isLockedOut ? 'is-locked-out' : ''}`}
            style={{ '--seat-accent': profile.accentColor } as React.CSSProperties}
            onClick={() => onChange(profile.id)}
            aria-current={isActive ? 'page' : undefined}
            aria-disabled={isLockedOut || undefined}
            title={
              isLockedOut
                ? '此連結已鎖定專屬帳戶（lock=1），避免誤切換至其他席位'
                : `${profile.name} (?account=${profile.id})`
            }
            data-account-id={profile.id}
          >
            <span className="switcher-monogram">{profile.monogram}</span>
            <span className="switcher-text">
              <span className="switcher-name">
                {profile.name}
                {isActive && isPersonaLocked ? (
                  <Lock size={11} className="switcher-lock-icon" aria-label="已鎖定席位" />
                ) : null}
              </span>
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
