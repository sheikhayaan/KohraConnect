import type { StoredTripContext } from '../../hooks/useStoredTripContext';
import type { TripResponse } from '../../types/contracts';

interface AlertStatePanelProps {
  trip: TripResponse;
  tripContext: StoredTripContext | null;
}

export function AlertStatePanel({ trip, tripContext }: AlertStatePanelProps) {
  const { alert_state, risk } = trip;
  const suppressedCount = alert_state.duplicate_suppressed_count;

  const snsStatusText = alert_state.alert_sent
    ? 'Dispatched'
    : alert_state.last_alerted_band === 'RED'
      ? 'Locked (suppressed)'
      : 'Armed (standby)';

  return (
    <section aria-labelledby="alert-state-heading" className="ruled-section space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="alert-state-heading" className="section-heading">
          Alert dispatch &amp; lock
        </h2>
        <span
          aria-label={`Duplicates Suppressed: ${suppressedCount}`}
          className={`font-mono text-xs tabular-nums ${
            suppressedCount > 0
              ? 'font-semibold text-[var(--risk-amber-ink)]'
              : 'text-[var(--ink-secondary)]'
          }`}
        >
          Duplicates suppressed:{' '}
          <strong
            key={suppressedCount}
            data-testid="suppressed-counter-value"
            className="animate-counter-roll text-[var(--ink-primary)]"
          >
            {suppressedCount}
          </strong>
        </span>
      </div>

      <dl className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)] text-xs">
        {tripContext && (
          <div className="flex items-baseline justify-between gap-2 py-1.5">
            <dt className="text-[var(--ink-secondary)]">Channel</dt>
            <dd className="font-mono text-[var(--ink-primary)]">
              {tripContext.alertChannelType.toUpperCase()} · {tripContext.maskedDestination}
            </dd>
          </div>
        )}

        <div className="flex items-baseline justify-between gap-2 py-1.5">
          <dt className="text-[var(--ink-secondary)]">SNS status</dt>
          <dd className="font-medium text-[var(--ink-primary)]">{snsStatusText}</dd>
        </div>

        <div className="flex items-baseline justify-between gap-2 py-1.5">
          <dt className="text-[var(--ink-secondary)]">Last alerted band / epoch</dt>
          <dd className="font-mono text-[var(--ink-primary)] tabular-nums">
            {alert_state.last_alerted_band} · #{alert_state.alert_epoch}
          </dd>
        </div>

        <div className="flex items-baseline justify-between gap-2 py-1.5">
          <dt className="text-[var(--ink-secondary)]">Reset threshold</dt>
          <dd className="font-mono text-[var(--ink-primary)] tabular-nums">
            ≥ {Math.round(risk.hysteresis_reset_threshold * 100)}%
          </dd>
        </div>

        {alert_state.sns_message_id && (
          <div className="flex items-baseline justify-between gap-2 py-1.5">
            <dt className="shrink-0 text-[var(--ink-secondary)]">Message ID</dt>
            <dd className="truncate font-mono text-[11px] text-[var(--risk-green-ink)]">
              {alert_state.sns_message_id}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
