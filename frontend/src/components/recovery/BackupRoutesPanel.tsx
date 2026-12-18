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
        <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
          {backup_routes.map((route) => {
            const Icon = MODE_ICON[route.mode];
            const isTopRanked = route.rank === 1;

            return (
              <article
                key={`${route.rank}-${route.service_id}`}
                data-testid={`backup-card-rank-${route.rank}`}
                className={`px-3 py-3 transition-transform duration-150 hover:-translate-y-0.5 ${
                  isTopRanked
                    ? 'border-l-2 border-l-[var(--risk-green)] bg-[var(--bg-surface)]'
                    : 'bg-[var(--bg-surface)]/55 hover:bg-[var(--bg-surface)]'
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
                      className={`inline-flex items-center rounded-[var(--radius-control)] border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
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
