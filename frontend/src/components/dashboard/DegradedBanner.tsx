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
      className={`relative overflow-hidden rounded-[var(--radius-panel)] border border-l-4 px-4 py-3 backdrop-blur-md ${
        isUnavailable
          ? 'border-[var(--risk-red-border)] border-l-[var(--risk-red)] bg-[var(--risk-red-bg)] text-[var(--risk-red-ink)]'
          : 'border-[var(--risk-amber-border)] border-l-[var(--risk-amber)] bg-[var(--risk-amber-bg)] text-[var(--risk-amber-ink)]'
      }`}
    >
      {/* Subtle GPU-light shimmer sweep */}
      <div
        aria-hidden="true"
        className="animate-shimmer-sweep pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent"
      />

      <div className="relative z-10 flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-0.5 text-xs">
          <p className="font-semibold tracking-wide uppercase">
            {isUnavailable
              ? 'Upstream telemetry unavailable — uncertainty widened'
              : 'Degraded / stale telemetry — uncertainty widened'}
          </p>
          <p className="text-[var(--ink-primary)]/85">
            Missing or stale readings are never defaulted to 0 delay. Confidence halo has been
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
