import type { TelemetryHealth } from '../../types/contracts';
import { formatAgeSeconds } from '../../utils/formatters';
import { FreshnessTag, deriveFreshnessLevel } from '../ui/StatusBadge';

export function FreshnessChips({ telemetryHealth }: { telemetryHealth: TelemetryHealth }) {
  const fogLevel = deriveFreshnessLevel(
    telemetryHealth.fog_reading_age_sec,
    telemetryHealth.status,
    telemetryHealth.fog_visibility_m !== null,
  );
  const trainLevel = deriveFreshnessLevel(
    telemetryHealth.train_ping_age_sec,
    telemetryHealth.status,
    telemetryHealth.train_ping_age_sec !== null,
  );

  return (
    <section aria-label="Telemetry freshness" className="ruled-section space-y-2.5">
      <div className="flex items-baseline justify-between">
        <h2 className="section-heading">Telemetry freshness</h2>
        <span className="font-mono text-[11px] text-[var(--ink-muted)]">Stale &gt; 15m</span>
      </div>

      <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] text-xs">
        <div className="flex items-center justify-between gap-2 py-2.5">
          <div className="min-w-0">
            <span className="font-medium text-[var(--ink-primary)]">Fog visibility</span>
            <span className="ml-2 font-mono text-[var(--ink-secondary)] tabular-nums">
              {telemetryHealth.fog_visibility_m !== null
                ? `${telemetryHealth.fog_visibility_m} m`
                : 'N/A'}{' '}
              · {formatAgeSeconds(telemetryHealth.fog_reading_age_sec)}
              {telemetryHealth.fog_reading_age_sec !== null &&
                ` (${telemetryHealth.fog_reading_age_sec}s)`}
            </span>
          </div>
          <FreshnessTag level={fogLevel} />
        </div>

        <div className="flex items-center justify-between gap-2 pt-2.5">
          <div className="min-w-0">
            <span className="font-medium text-[var(--ink-primary)]">Leg 1 GPS ping</span>
            <span className="ml-2 font-mono text-[var(--ink-secondary)] tabular-nums">
              {formatAgeSeconds(telemetryHealth.train_ping_age_sec)}
              {telemetryHealth.train_ping_age_sec !== null &&
                ` (${telemetryHealth.train_ping_age_sec}s)`}
            </span>
          </div>
          <FreshnessTag level={trainLevel} />
        </div>
      </div>
    </section>
  );
}
