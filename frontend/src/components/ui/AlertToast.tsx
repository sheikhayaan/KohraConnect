import { BellRing, ShieldCheck, X } from 'lucide-react';

export interface AlertToastPayload {
  id: string;
  kind: 'suppressed' | 'dispatched';
  title: string;
  detail: string;
}

interface AlertToastProps {
  toast: AlertToastPayload | null;
  onDismiss: () => void;
}

export function AlertToast({ toast, onDismiss }: AlertToastProps) {
  if (!toast) return null;

  const isSuppressed = toast.kind === 'suppressed';
  const Icon = isSuppressed ? ShieldCheck : BellRing;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-4 bottom-4 z-50 max-w-sm sm:right-6 sm:bottom-6"
    >
      <div
        key={toast.id}
        className={`animate-toast-enter flex items-start gap-3 rounded-[var(--radius-panel)] border px-4 py-3 ${
          isSuppressed
            ? 'border-[var(--risk-amber-border)] bg-[var(--risk-amber-bg)] text-[var(--risk-amber-ink)]'
            : 'border-[var(--risk-red-border)] bg-[var(--risk-red-bg)] text-[var(--risk-red-ink)]'
        }`}
      >
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold">{toast.title}</p>
          <p className="mt-0.5 text-[11px] opacity-90">{toast.detail}</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="rounded-[var(--radius-control)] p-0.5 opacity-75 transition-opacity hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
