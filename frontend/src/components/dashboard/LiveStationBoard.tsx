import { useEffect, useState } from 'react';
import { Radio, TrainFront } from 'lucide-react';
import type { LiveStationBoardResponse } from '../../types/contracts';
import { tripService } from '../../services/tripService';

interface LiveStationBoardProps {
  stationCode: string;
  initialData?: LiveStationBoardResponse | null;
}

function formatPlatformLabel(platform: string | null): string | null {
  if (!platform) return null;
  const trimmed = platform.trim();
  if (!trimmed) return null;
  return /^PF\s/i.test(trimmed) ? trimmed : `PF ${trimmed}`;
}

export function LiveStationBoard({ stationCode, initialData = null }: LiveStationBoardProps) {
  const [board, setBoard] = useState<LiveStationBoardResponse | null>(initialData);
  const [loading, setLoading] = useState<boolean>(initialData === null);

  useEffect(() => {
    if (initialData !== null) {
      setBoard(initialData);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    tripService
      .getLiveStationBoard(stationCode)
      .then((res) => {
        if (active) {
          setBoard(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setBoard({ status: 'unavailable', station_code: stationCode, trains: [] });
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [stationCode, initialData]);

  const isLive = board?.status === 'ok';

  return (
    <section
      aria-label={`Live station board for ${stationCode}`}
      data-testid="live-station-board"
      className="ruled-section space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio
            className={`h-3.5 w-3.5 ${isLive ? 'text-emerald-400' : 'text-[var(--ink-muted)]'}`}
            aria-hidden="true"
          />
          <h2 className="section-heading">Live station board · {stationCode}</h2>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
            isLive
              ? 'border-[var(--risk-green-border)] bg-[var(--risk-green-bg)] text-[var(--risk-green-ink)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${isLive ? 'bg-emerald-400' : 'bg-slate-400'}`}
            aria-hidden="true"
          />
          {loading ? 'Checking…' : isLive ? 'Live irctc.dev' : 'Key not set / Unavailable'}
        </span>
      </div>

      {loading ? (
        <p className="border-t border-[var(--border-hairline)] pt-2 text-xs text-[var(--ink-muted)]">
          Checking live arrivals and departures at {stationCode}...
        </p>
      ) : !isLive ? (
        <p className="border-t border-[var(--border-hairline)] pt-2 text-xs text-[var(--ink-secondary)]">
          {board?.status === 'disabled'
            ? 'Live rail board disabled (no API key configured on backend).'
            : 'Live rail board temporarily unavailable from irctc.dev.'}
        </p>
      ) : board.trains.length === 0 ? (
        <p className="border-t border-[var(--border-hairline)] pt-2 text-xs text-[var(--ink-secondary)]">
          No upcoming live trains returned for {stationCode} in the next 2 hours.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] text-xs">
          {board.trains.map((tr, idx) => {
            const pfLabel = formatPlatformLabel(tr.platform);
            const timeRange = tr.scheduled_time
              ? tr.expected_time && tr.expected_time !== tr.scheduled_time
                ? `${tr.scheduled_time} → ${tr.expected_time}`
                : tr.scheduled_time
              : tr.expected_time ?? '—';
            const isDelayed = tr.delay_min !== null && tr.delay_min > 15;
            const isOnTime = tr.delay_min === 0 || (tr.status_text?.toUpperCase() === 'ON_TIME');
            const badgeText =
              tr.delay_min !== null
                ? tr.delay_min === 0
                  ? 'ON_TIME'
                  : `+${tr.delay_min}m`
                : tr.status_text || 'LIVE';

            return (
              <li
                key={`${tr.train_no}-${idx}`}
                className="flex items-start justify-between gap-2 py-2 sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--ink-primary)] tabular-nums">
                    <TrainFront className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                    <span className="shrink-0">{tr.train_no}</span>
                    {tr.train_name && (
                      <span className="truncate font-sans font-normal text-[var(--ink-secondary)]">
                        {tr.train_name}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">
                    <span>{timeRange}</span>
                    {pfLabel && <span>· {pfLabel}</span>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                      isDelayed
                        ? 'border-[var(--risk-amber-border)] bg-[var(--risk-amber-bg)] text-[var(--risk-amber-ink)]'
                        : isOnTime
                          ? 'border-[var(--risk-green-border)] bg-[var(--risk-green-bg)] text-[var(--risk-green-ink)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {badgeText}
                  </span>
                  {tr.delay_min !== null && tr.delay_min > 0 && tr.status_text && (
                    <span className="font-mono text-[9px] uppercase tracking-wide text-[var(--ink-muted)]">
                      {tr.status_text}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
