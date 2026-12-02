import { useState } from 'react';
import { Cloud, KeyRound, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { ACCOUNT_MAP } from '../data/accounts';
import { formatTimestampHk } from '../lib/tradingEngine';
import type { ServerSyncInfo } from '../types/trading';

interface ApiSyncModalProps {
  open: boolean;
  syncInfo: ServerSyncInfo;
  hasCustomToken: boolean;
  isSyncing: boolean;
  onClose: () => void;
  onSyncNow: () => Promise<void>;
  onConnectToken: (token: string) => Promise<{ ok: boolean; error?: string }>;
  onClearToken: () => Promise<void>;
}

export function ApiSyncModal({
  open,
  syncInfo,
  hasCustomToken,
  isSyncing,
  onClose,
  onSyncNow,
  onConnectToken,
  onClearToken,
}: ApiSyncModalProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const backendLabel =
    syncInfo.backend === 'postgres'
      ? 'Postgres 雲端帳本'
      : syncInfo.backend === 'pglite'
        ? '本機 PGlite 帳本'
        : '尚未連線';

  const authLabel =
    syncInfo.authMode === 'cursor_person'
      ? 'Cursor 登入身分驗證'
      : syncInfo.authMode === 'admin_token'
        ? '管理員 API 金鑰（全部四席）'
        : syncInfo.authMode === 'account_token' && syncInfo.boundAccountId
          ? `專屬席位金鑰（僅限 ${ACCOUNT_MAP[syncInfo.boundAccountId].name} · ${syncInfo.boundAccountId}）`
          : '未驗證';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setError('請輸入 PAPERDESK_ADMIN_TOKEN 或單一席位金鑰（例如 PAPERDESK_TOKEN_DUAN）。');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await onConnectToken(trimmed);
      if (result.ok) {
        setTokenInput('');
        onClose();
      } else {
        setError(result.error ?? '金鑰驗證失敗，請確認金鑰是否正確。');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-sync-modal-title"
    >
      <div className="modal-panel modal-panel-wide">
        <div className="modal-icon modal-icon-info">
          {syncInfo.status === 'synced' ? <ShieldCheck size={20} /> : <Cloud size={20} />}
        </div>

        <h2 id="api-sync-modal-title">伺服器共享帳本與 Agent API 同步</h2>

        <p>
          四個模擬席位（段永平、彼得・蒂爾、巴菲特、佩洛西）共用同一份伺服器端帳本。當 Cursor
          Project Agent 透過 <code className="mono">POST /api/trade</code>{' '}
          執行模擬下單時，本頁會自動每 15 秒同步最新持倉、現金與成交紀錄。
        </p>

        <div className="sync-status-box mono">
          <div className="sync-status-row">
            <span>同步狀態</span>
            <strong>
              {syncInfo.status === 'synced'
                ? '已同步'
                : syncInfo.status === 'auth-required'
                  ? '需驗證金鑰（目前僅顯示本機快取）'
                  : syncInfo.status === 'connecting'
                    ? '連線中…'
                    : '暫時離線'}
            </strong>
          </div>
          <div className="sync-status-row">
            <span>儲存後端</span>
            <span>{backendLabel}</span>
          </div>
          <div className="sync-status-row">
            <span>驗證方式</span>
            <span>{authLabel}</span>
          </div>
          {syncInfo.lastSyncedAt ? (
            <div className="sync-status-row">
              <span>最後同步</span>
              <span>{formatTimestampHk(syncInfo.lastSyncedAt)}</span>
            </div>
          ) : null}
        </div>

        <form className="sync-token-form" onSubmit={(e) => void handleSubmit(e)}>
          <label htmlFor="paperdesk-api-token-input" className="sync-token-label">
            <KeyRound size={13} />
            輸入 API 金鑰（僅暫存於本分頁 sessionStorage，關閉分頁即清除）
          </label>
          <input
            id="paperdesk-api-token-input"
            type="password"
            value={tokenInput}
            onChange={(e) => {
              setTokenInput(e.target.value);
              setError(null);
            }}
            placeholder="貼上 PAPERDESK_ADMIN_TOKEN 或 PAPERDESK_TOKEN_DUAN 等金鑰"
            className="sync-token-input mono"
            autoComplete="off"
          />

          {error || syncInfo.error ? (
            <div className="form-error" role="alert">
              {error ?? syncInfo.error}
            </div>
          ) : null}

          <div className="modal-actions">
            {hasCustomToken ? (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void onClearToken()}
                disabled={submitting || isSyncing}
              >
                <Trash2 size={14} />
                清除金鑰
              </button>
            ) : null}
            <button
              type="button"
              className="btn-ghost"
              onClick={() => void onSyncNow()}
              disabled={submitting || isSyncing}
            >
              <RefreshCw size={14} className={isSyncing ? 'spin' : ''} />
              立即同步
            </button>
            <button type="button" className="btn-ghost" onClick={onClose}>
              關閉
            </button>
            <button type="submit" className="btn-primary-brass" disabled={submitting}>
              {submitting ? '驗證中…' : '驗證並連線'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
