import { AlertTriangle, WifiOff } from 'lucide-react';
import type { TelemetryHealth } from '../../types/contracts';

type Props = {
  telemetryHealth: TelemetryHealth;
};

export function DegradedBanner({ telemetryHealth }: Props) {
  if (telemetryHealth.status === 'HEALTHY') {
    return null;
  }

  const isUnavailable = telemetryHealth.status === 'UPSTREAM_UNAVAILABLE';
  const Icon = isUnavailable ? WifiOff : AlertTriangle;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="degraded-warning-ribbon"
      className={`border-y border-l-4 px-4 py-2.5 ${
        isUnavailable
          ? 'border-y-[var(--risk-red-border)] border-l-[var(--risk-red)] bg-[var(--risk-red-bg)] text-[var(--risk-red-ink)]'
          : 'border-y-[var(--risk-amber-border)] border-l-[var(--risk-amber)] bg-[var(--risk-amber-bg)] text-[var(--risk-amber-ink)]'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-0.5 text-xs">
          <p className="font-semibold tracking-wide uppercase">
            {isUnavailable
              ? 'Upstream telemetry unavailable — uncertainty widened'
              : 'Degraded / stale telemetry — uncertainty widened'}
          </p>
          <p>
            Missing or stale readings are never defaulted to 0 delay. Confidence range has been
            widened to reflect input age.
          </p>
          {telemetryHealth.warnings.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 font-medium">
              {telemetryHealth.warnings.map((warning, idx) => (
                <li key={`${warning}-${idx}`}>{warning}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
