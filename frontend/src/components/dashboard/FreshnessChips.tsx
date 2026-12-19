import type { TelemetryHealth } from '../../types/contracts';
import { formatAgeSeconds } from '../../utils/formatters';
import { FreshnessTag, deriveFreshnessLevel } from '../ui/StatusBadge';

function formatReadingAge(
  ageSec: number | null,
  status: TelemetryHealth['status'],
  valuePresent: boolean,
): string {
  if (ageSec === null) {
    if (!valuePresent) return 'Unavailable';
    return status === 'HEALTHY' ? 'Simulated baseline' : 'Age unknown';
  }
  const primary = formatAgeSeconds(ageSec);
  return ageSec >= 60 ? `${primary} (${ageSec}s)` : primary;
}

export function FreshnessChips({
  telemetryHealth,
  hasLiveIrctc = false,
}: {
  telemetryHealth: TelemetryHealth;
  hasLiveIrctc?: boolean;
}) {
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
              ·{' '}
              {formatReadingAge(
                telemetryHealth.fog_reading_age_sec,
                telemetryHealth.status,
                telemetryHealth.fog_visibility_m !== null,
              )}
            </span>
          </div>
          <FreshnessTag level={fogLevel} />
        </div>

        <div className="flex items-center justify-between gap-2 pt-2.5">
          <div className="min-w-0">
            <span className="font-medium text-[var(--ink-primary)]">
              {hasLiveIrctc ? 'Live irctc.dev' : 'Leg 1 GPS ping'}
            </span>
            <span className="ml-2 font-mono text-[var(--ink-secondary)] tabular-nums">
              {formatReadingAge(
                telemetryHealth.train_ping_age_sec,
                telemetryHealth.status,
                telemetryHealth.train_ping_age_sec !== null,
              )}
            </span>
          </div>
          <FreshnessTag level={trainLevel} />
        </div>
      </div>
    </section>
  );
}
