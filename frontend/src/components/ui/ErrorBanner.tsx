import { AlertCircle, RefreshCw } from 'lucide-react';

interface ErrorBannerProps {
  title: string;
  message: string;
  details?: string[];
  traceId?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}

export function ErrorBanner({
  title,
  message,
  details = [],
  traceId,
  onRetry,
  onDismiss,
}: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className="rounded-[var(--radius-panel)] border border-[var(--risk-red-border)] bg-[var(--risk-red-bg)] px-4 py-3 text-sm text-[var(--risk-red-ink)] backdrop-blur-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">{title}</p>
            <p className="mt-0.5 text-xs leading-relaxed">{message}</p>
            {details.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs">
                {details.map((item, idx) => (
                  <li key={`${item}-${idx}`}>{item}</li>
                ))}
              </ul>
            )}
            {traceId && (
              <p className="mt-1 font-mono text-[11px] opacity-80 tabular-nums">
                Trace ID: {traceId}
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--risk-red-border)] bg-rose-950/50 px-2.5 py-1 text-xs font-medium text-[var(--risk-red-ink)] hover:bg-rose-900/60"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-[var(--radius-control)] px-2 py-1 text-xs font-medium underline hover:opacity-80"
            >
              Dismiss
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
