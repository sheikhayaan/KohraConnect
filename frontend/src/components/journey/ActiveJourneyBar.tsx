import type { StoredTripContext } from '../../hooks/useStoredTripContext';
import { TRANSFER_PROFILE_META, type TripResponse } from '../../types/contracts';
import { formatIstTime } from '../../utils/formatters';

interface ActiveJourneyBarProps {
  trip: TripResponse;
  tripContext: StoredTripContext | null;
  onEditNewTrip: () => void;
}

export function ActiveJourneyBar({ trip, tripContext, onEditNewTrip }: ActiveJourneyBarProps) {
  return (
    <section
      aria-label="Active monitored journey"
      className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1.5 border-b border-[var(--border-hairline)] pb-3 text-xs"
    >
      {tripContext ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-[var(--ink-primary)] tabular-nums">
          <span className="font-semibold">
            {tripContext.leg1.train_no} ({tripContext.leg1.origin} → {tripContext.leg1.destination})
          </span>
          <span className="text-[var(--ink-secondary)]">
            Arr {formatIstTime(tripContext.leg1.scheduled_arrival_ist)}
          </span>
          <span className="text-[var(--ink-muted)]" aria-hidden="true">
            |
          </span>
          <span className="font-semibold">
            {tripContext.leg2.train_no} ({tripContext.leg2.origin} → {tripContext.leg2.destination})
          </span>
          <span className="text-[var(--ink-secondary)]">
            Dep {formatIstTime(tripContext.leg2.scheduled_departure_ist)}
          </span>
          <span className="text-[var(--ink-muted)]" aria-hidden="true">
            |
          </span>
          <span className="font-sans text-[var(--ink-secondary)]">
            {tripContext.travelerName} · {TRANSFER_PROFILE_META[tripContext.transferProfile].label}
          </span>
        </div>
      ) : (
        <div className="font-mono text-[var(--ink-primary)] tabular-nums">
          Trip <span className="font-semibold">{trip.trip_id}</span>
        </div>
      )}

      <div className="flex flex-wrap items-baseline gap-4">
        <span className="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums">
          {trip.trip_id} · {trip.trace_id}
        </span>
        <button
          type="button"
          onClick={onEditNewTrip}
          className="text-xs font-medium text-[var(--ink-primary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:decoration-[var(--ink-primary)]"
        >
          Edit trip
        </button>
      </div>
    </section>
  );
}
