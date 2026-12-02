import { CheckCircle2, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  title: string;
  detail: string;
  tone: 'buy' | 'sell' | 'info';
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  if (!toast) return null;

  return (
    <div className={`toast-banner tone-${toast.tone}`} role="status" aria-live="polite">
      <CheckCircle2 size={18} className="toast-icon" />
      <div className="toast-body">
        <div className="toast-title">{toast.title}</div>
        <div className="toast-detail mono">{toast.detail}</div>
      </div>
      <button type="button" className="toast-close" onClick={onDismiss} aria-label="關閉通知">
        <X size={15} />
      </button>
    </div>
  );
}
