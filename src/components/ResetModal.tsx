import { AlertTriangle } from 'lucide-react';
import { STARTING_CASH_USD } from '../data/accounts';
import { formatUsd } from '../lib/tradingEngine';

interface ResetModalProps {
  accountName: string;
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ResetModal({ accountName, open, onCancel, onConfirm }: ResetModalProps) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="reset-modal-title">
      <div className="modal-panel">
        <div className="modal-icon">
          <AlertTriangle size={20} />
        </div>
        <h2 id="reset-modal-title">重設「{accountName}」模擬帳戶？</h2>
        <p>
          此操作只會重設 <strong>{accountName}</strong> 的持倉與成交紀錄，並將可用現金恢復至{' '}
          <span className="mono">USD {formatUsd(STARTING_CASH_USD)}</span>
          ；其餘三個帳戶的資產與紀錄將完全保留。
        </p>
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onCancel}>
            取消
          </button>
          <button type="button" className="btn-danger" onClick={onConfirm}>
            確認重設此帳戶
          </button>
        </div>
      </div>
    </div>
  );
}
