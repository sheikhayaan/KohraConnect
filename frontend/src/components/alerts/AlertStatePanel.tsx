import type { StoredTripContext } from '../../hooks/useStoredTripContext';
import type { TripResponse } from '../../types/contracts';

interface AlertStatePanelProps {
  trip: TripResponse;
  tripContext: StoredTripContext | null;
}

function extractSubscriptionHint(timeline: TripResponse['audit_timeline']): string {
  for (const row of timeline) {
    if (row.event === 'EVALUATED' && row.detail.includes('SNS ')) {
      const idx = row.detail.indexOf('SNS ');
      return row.detail.slice(idx).trim();
    }
  }
  return 'Local/mock mode — no external SNS subscription created.';
}

export function AlertStatePanel({ trip, tripContext }: AlertStatePanelProps) {
  const { alert_state, risk, audit_timeline } = trip;
  const suppressedCount = alert_state.duplicate_suppressed_count;
  const subscriptionHint = extractSubscriptionHint(audit_timeline);

  const latestEvent = audit_timeline[audit_timeline.length - 1]?.event;
  const snsStatusText =
    latestEvent === 'DUPLICATE_SUPPRESSED'
      ? 'Locked (suppressed)'
      : alert_state.alert_sent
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
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-xs tabular-nums ${
            suppressedCount > 0
              ? 'border-[var(--risk-amber-border)] bg-[var(--risk-amber-bg)] font-semibold text-[var(--risk-amber-ink)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
          }`}
        >
          <span>Duplicates suppressed:</span>
          <strong
            key={suppressedCount}
            data-testid="suppressed-counter-value"
            className="animate-counter-roll text-[var(--ink-primary)]"
          >
            {suppressedCount}
          </strong>
        </span>
      </div>

      <p
        data-testid="sns-subscription-hint"
        className="text-[11px] leading-relaxed text-[var(--ink-secondary)]"
      >
        {subscriptionHint}
      </p>

      <dl className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] text-xs">
        {tripContext && (
          <div className="flex items-baseline justify-between gap-2 py-2">
            <dt className="text-[var(--ink-secondary)]">Channel</dt>
            <dd className="font-mono text-[var(--ink-primary)]">
              {tripContext.alertChannelType.toUpperCase()} · {tripContext.maskedDestination}
            </dd>
          </div>
        )}

        <div className="flex items-baseline justify-between gap-2 py-2">
          <dt className="text-[var(--ink-secondary)]">SNS status</dt>
          <dd className="font-medium text-[var(--ink-primary)]">{snsStatusText}</dd>
        </div>

        <div className="flex items-baseline justify-between gap-2 py-2">
          <dt className="text-[var(--ink-secondary)]">Last alerted band / epoch</dt>
          <dd className="font-mono text-[var(--ink-primary)] tabular-nums">
            {alert_state.last_alerted_band} · #{alert_state.alert_epoch}
          </dd>
        </div>

        <div className="flex items-baseline justify-between gap-2 py-2">
          <dt className="text-[var(--ink-secondary)]">Reset threshold</dt>
          <dd className="font-mono text-[var(--ink-primary)] tabular-nums">
            ≥ {Math.round(risk.hysteresis_reset_threshold * 100)}%
          </dd>
        </div>

        {alert_state.sns_message_id && (
          <div className="flex items-baseline justify-between gap-2 pt-2">
            <dt className="shrink-0 text-[var(--ink-secondary)]">
              Last message ID{alert_state.alert_epoch > 0 ? ` (epoch #${alert_state.alert_epoch})` : ''}
            </dt>
            <dd className="truncate font-mono text-[11px] text-[var(--risk-green-ink)]">
              {alert_state.sns_message_id}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
