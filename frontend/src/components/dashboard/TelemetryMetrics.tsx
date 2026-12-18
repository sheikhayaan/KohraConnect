import type { TripResponse } from '../../types/contracts';
import { describeVisibility, formatSignedMinutes } from '../../utils/formatters';

/**
 * Frosted glassmorphic 4-column departure-board readout:
 * DELAY 5 min | BUFFER 18 min | NET MARGIN +22 min | VISIBILITY 900 m
 */
export function TelemetryMetrics({ trip }: { trip: TripResponse }) {
  const { risk, telemetry_health } = trip;
  const visInfo = describeVisibility(telemetry_health.fog_visibility_m);
  const isNegativeMargin = risk.net_margin_min < 0;

  return (
    <section
      aria-label="Departure board telemetry readout"
      className="surface-panel grid grid-cols-2 divide-y divide-[var(--border-hairline)] overflow-hidden sm:grid-cols-4 sm:divide-x sm:divide-y-0"
    >
      <div className="px-4 py-3">
        <span className="block text-[11px] font-medium tracking-wide text-[var(--ink-secondary)] uppercase">
          Delay
        </span>
        <span className="mt-0.5 block font-mono text-base font-semibold text-[var(--ink-primary)] tabular-nums">
          {risk.predicted_leg1_delay_min} min
        </span>
      </div>

      <div className="border-l border-[var(--border-hairline)] px-4 py-3 sm:border-l-0">
        <span className="block text-[11px] font-medium tracking-wide text-[var(--ink-secondary)] uppercase">
          Buffer
        </span>
        <span className="mt-0.5 block font-mono text-base font-semibold text-[var(--ink-primary)] tabular-nums">
          {risk.estimated_transfer_buffer_min} min
        </span>
      </div>

      <div className="px-4 py-3">
        <span className="block text-[11px] font-medium tracking-wide text-[var(--ink-secondary)] uppercase">
          Net Margin
        </span>
        <span
          className={`mt-0.5 block font-mono text-lg font-bold tabular-nums ${
            isNegativeMargin ? 'text-[var(--risk-red-ink)]' : 'text-[var(--risk-green-ink)]'
          }`}
        >
          {formatSignedMinutes(risk.net_margin_min)}
        </span>
      </div>

      <div className="border-l border-[var(--border-hairline)] px-4 py-3 sm:border-l-0">
        <span className="block text-[11px] font-medium tracking-wide text-[var(--ink-secondary)] uppercase">
          Visibility
        </span>
        <span
          className={`mt-0.5 block font-mono text-base font-semibold tabular-nums ${
            visInfo.severity === 'dense' || visInfo.severity === 'unavailable'
              ? 'text-[var(--risk-red-ink)]'
              : visInfo.severity === 'moderate'
                ? 'text-[var(--risk-amber-ink)]'
                : 'text-[var(--ink-primary)]'
          }`}
        >
          {telemetry_health.fog_visibility_m !== null
            ? `${telemetry_health.fog_visibility_m} m`
            : 'N/A'}
        </span>
      </div>
    </section>
  );
}
