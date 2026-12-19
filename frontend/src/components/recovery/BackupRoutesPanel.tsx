import { Bus, Car, TrainFront } from 'lucide-react';
import type { BackupMode, TripResponse } from '../../types/contracts';
import { formatIstDateTimeShort, formatSignedMinutes } from '../../utils/formatters';

const MODE_ICON: Record<BackupMode, typeof TrainFront> = {
  TRAIN: TrainFront,
  BUS: Bus,
  CAB: Car,
};

export function BackupRoutesPanel({ trip }: { trip: TripResponse }) {
  const { backup_routes, risk } = trip;
  const hasLiveBackups = backup_routes.some((r) =>
    r.recovery_note.toLowerCase().includes('irctc.dev'),
  );

  return (
    <section aria-labelledby="backups-heading" className="ruled-section space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 id="backups-heading" className="section-heading">
            Backup options
          </h2>
          <p className="text-xs text-[var(--ink-secondary)]">
            Schedule-verified onward connections ranked by transfer margin.
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
            {hasLiveBackups
              ? 'Includes live irctc.dev search results merged with curated 11-corridor reference timetable — verify live seats on IRCTC.'
              : 'Curated reference timetable (11 corridors) — verify running days and live seats on IRCTC before booking.'}
          </p>
        </div>
        <span className="font-mono text-xs text-[var(--ink-secondary)] tabular-nums">
          {backup_routes.length} {backup_routes.length === 1 ? 'option' : 'options'}
        </span>
      </div>

      {backup_routes.length === 0 ? (
        <p className="border-t border-[var(--border-hairline)] pt-2.5 text-xs text-[var(--ink-secondary)]">
          {risk.band === 'GREEN'
            ? 'No backup diversion required — primary connection is GREEN with a '
            : `No verified onward backup found for this corridor — primary connection is ${risk.band} with a `}
          <span className="font-mono font-medium text-[var(--ink-primary)] tabular-nums">
            {formatSignedMinutes(risk.net_margin_min)}
          </span>{' '}
          net margin.
        </p>
      ) : (
        <div className="space-y-2.5">
          {backup_routes.map((route) => {
            const Icon = MODE_ICON[route.mode];
            const isTopRanked = route.rank === 1;

            return (
              <article
                key={`${route.rank}-${route.service_id}`}
                data-testid={`backup-card-rank-${route.rank}`}
                className={`rounded-[var(--radius-panel)] border px-3.5 py-3 backdrop-blur-md transition-all duration-150 hover:-translate-y-0.5 ${
                  isTopRanked
                    ? 'border-emerald-400/45 bg-emerald-950/20 shadow-[0_0_24px_-10px_rgba(16,185,129,0.45)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                  <div className="flex items-center gap-2.5 sm:col-span-4">
                    <span
                      className={`font-mono text-xs font-bold tabular-nums ${
                        isTopRanked ? 'text-[var(--risk-green-ink)]' : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      #{route.rank}
                    </span>
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--ink-primary)]" aria-hidden="true" />
                    <h3 className="font-mono text-xs font-semibold text-[var(--ink-primary)] tabular-nums">
                      {route.mode} {route.service_id}
                    </h3>
                  </div>

                  <div className="font-mono text-xs text-[var(--ink-secondary)] tabular-nums sm:col-span-5">
                    {formatIstDateTimeShort(route.departure_ist)} →{' '}
                    {formatIstDateTimeShort(route.arrival_ist)}
                  </div>

                  <div className="flex sm:col-span-3 sm:justify-end">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                        isTopRanked
                          ? 'border-[var(--risk-green-border)] bg-[var(--risk-green-bg)] text-[var(--risk-green-ink)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                      }`}
                    >
                      +{route.verified_margin_min} min safe
                    </span>
                  </div>
                </div>

                <p className="mt-1.5 text-xs text-[var(--ink-secondary)]">{route.recovery_note}</p>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
