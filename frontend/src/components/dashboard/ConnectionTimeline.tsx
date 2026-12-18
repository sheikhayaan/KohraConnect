import type { StoredTripContext } from '../../hooks/useStoredTripContext';
import type { TripResponse } from '../../types/contracts';
import {
  computeScheduledWindowMin,
  formatIstTime,
  formatSignedMinutes,
} from '../../utils/formatters';

interface ConnectionTimelineProps {
  trip: TripResponse;
  tripContext: StoredTripContext | null;
}

/**
 * Animated corridor transit line + live net-margin runway bar inside a frosted glass panel.
 */
export function ConnectionTimeline({ trip, tripContext }: ConnectionTimelineProps) {
  const { risk, telemetry_health } = trip;
  const scheduledWindowMin = tripContext
    ? computeScheduledWindowMin(
        tripContext.leg1.scheduled_arrival_ist,
        tripContext.leg2.scheduled_departure_ist,
      )
    : Math.max(
        0,
        risk.predicted_leg1_delay_min +
          risk.estimated_transfer_buffer_min +
          risk.net_margin_min,
      );

  const requiredWindow = risk.predicted_leg1_delay_min + risk.estimated_transfer_buffer_min;
  const totalSpan = Math.max(scheduledWindowMin, requiredWindow, 1);

  const delayPct = Math.min(100, (risk.predicted_leg1_delay_min / totalSpan) * 100);
  const bufferPct = Math.min(
    100 - delayPct,
    (risk.estimated_transfer_buffer_min / totalSpan) * 100,
  );
  const cutoffPct = Math.min(100, (scheduledWindowMin / totalSpan) * 100);
  const isNegativeMargin = risk.net_margin_min < 0;
  const positiveMarginPct =
    !isNegativeMargin && cutoffPct > delayPct + bufferPct
      ? cutoffPct - (delayPct + bufferPct)
      : 0;

  const leg1Code = tripContext?.leg1.origin ?? 'NDLS';
  const transferCode = tripContext?.leg1.destination ?? 'CNB';
  const leg2Code = tripContext?.leg2.destination ?? 'BSB';

  const vis = telemetry_health.fog_visibility_m;
  const isDenseCrawl = (vis !== null && vis <= 150) || risk.band === 'RED';
  const isFogCaution = !isDenseCrawl && ((vis !== null && vis < 500) || risk.band === 'AMBER');

  const glideDurationSec = isDenseCrawl ? 18 : isFogCaution ? 9.5 : 4.2;
  const corridorPaceLabel = isDenseCrawl
    ? 'Dense fog crawl'
    : isFogCaution
      ? 'Fog caution'
      : 'Normal speed';

  const dotColor = isDenseCrawl
    ? 'var(--risk-red)'
    : isFogCaution
      ? 'var(--risk-amber)'
      : 'var(--risk-green)';

  const dotGlow = isDenseCrawl
    ? '0 0 12px rgba(244, 63, 94, 0.9)'
    : isFogCaution
      ? '0 0 12px rgba(245, 158, 11, 0.9)'
      : '0 0 12px rgba(16, 185, 129, 0.9)';

  return (
    <section aria-labelledby="timeline-heading" className="ruled-section space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="timeline-heading" className="section-heading">
          Corridor &amp; transfer runway
        </h2>
        <span className="font-mono text-xs text-[var(--ink-secondary)] tabular-nums">
          Scheduled window: {scheduledWindowMin} min · {corridorPaceLabel}
        </span>
      </div>

      {/* Animated Corridor Transit Line */}
      <div
        data-testid="corridor-transit-line"
        data-glide-duration={glideDurationSec}
        className="space-y-1.5"
      >
        <div className="relative flex h-7 items-center">
          <svg
            viewBox="0 0 600 28"
            className="h-7 w-full overflow-visible"
            role="img"
            aria-label={`Corridor line ${leg1Code} to ${transferCode} to ${leg2Code}. ${corridorPaceLabel}.`}
          >
            <line
              x1="12"
              y1="14"
              x2="588"
              y2="14"
              stroke="rgba(148, 163, 184, 0.3)"
              strokeWidth="1.75"
              strokeDasharray="5 4"
            />
            <line
              x1="12"
              y1="14"
              x2="300"
              y2="14"
              stroke={dotColor}
              strokeWidth="2.5"
              strokeOpacity="0.75"
            />
            <circle cx="12" cy="14" r="4.5" fill="#0f151d" stroke="#f1f5f9" strokeWidth="2" />
            <circle cx="300" cy="14" r="5.5" fill="#0f151d" stroke={dotColor} strokeWidth="2.5" />
            <circle cx="588" cy="14" r="4.5" fill="#0f151d" stroke="#f1f5f9" strokeWidth="2" />
          </svg>

          <span
            aria-hidden="true"
            className="animate-corridor-glide pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              width: '10px',
              height: '10px',
              backgroundColor: dotColor,
              boxShadow: dotGlow,
              animationDuration: `${glideDurationSec}s`,
            }}
          />
        </div>

        <div className="flex items-baseline justify-between gap-2 font-mono text-[11px] text-[var(--ink-secondary)] tabular-nums">
          <span>
            <strong className="text-[var(--ink-primary)]">{leg1Code}</strong>{' '}
            {tripContext ? 'Dep' : 'Leg 1'}
          </span>
          <span className="text-center">
            <strong className="text-[var(--ink-primary)]">{transferCode}</strong>{' '}
            {tripContext ? `Arr ${formatIstTime(tripContext.leg1.scheduled_arrival_ist)}` : 'Transfer'}
          </span>
          <span className="text-right">
            <strong className="text-[var(--ink-primary)]">{leg2Code}</strong>{' '}
            {tripContext ? `Leg 2 Dep ${formatIstTime(tripContext.leg2.scheduled_departure_ist)}` : 'Dest'}
          </span>
        </div>
      </div>

      {/* Aligned Net-Margin Runway Bar */}
      <div className="space-y-1.5" data-testid="net-margin-runway">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
          <span className="text-[var(--ink-secondary)]">
            Delay ({risk.predicted_leg1_delay_min}m) + Transfer buffer (
            {risk.estimated_transfer_buffer_min}m) vs. {scheduledWindowMin}m cutoff
          </span>
          <span
            className={`font-mono font-semibold tabular-nums ${
              isNegativeMargin ? 'text-[var(--risk-red-ink)]' : 'text-[var(--risk-green-ink)]'
            }`}
          >
            {isNegativeMargin
              ? `Crossed 0m (${formatSignedMinutes(risk.net_margin_min)} deficit)`
              : `${formatSignedMinutes(risk.net_margin_min)} runway remaining`}
          </span>
        </div>

        <div
          className={`relative h-7 w-full overflow-hidden rounded-[var(--radius-control)] border bg-slate-950/75 ${
            isNegativeMargin ? 'border-[var(--risk-red)]' : 'border-[var(--border-hairline)]'
          }`}
        >
          {/* Predicted Leg 1 Delay */}
          {risk.predicted_leg1_delay_min > 0 && (
            <div
              className={`absolute top-0 bottom-0 left-0 flex items-center justify-center overflow-hidden px-1 font-mono text-[10px] font-semibold whitespace-nowrap text-white transition-all duration-500 tabular-nums ${
                isNegativeMargin ? 'bg-rose-500/85' : 'bg-amber-500/85 text-slate-950'
              }`}
              style={{ width: `${Math.max(delayPct, 4)}%` }}
              title={`Predicted Leg 1 Delay: ${risk.predicted_leg1_delay_min} min`}
            >
              {delayPct >= 22
                ? `+${risk.predicted_leg1_delay_min}m delay`
                : delayPct >= 11
                  ? `+${risk.predicted_leg1_delay_min}m`
                  : null}
            </div>
          )}

          {/* Transfer Buffer */}
          <div
            className={`absolute top-0 bottom-0 flex items-center justify-center overflow-hidden border-l border-white/25 px-1 font-mono text-[10px] font-semibold whitespace-nowrap text-white transition-all duration-500 tabular-nums ${
              isNegativeMargin ? 'bg-rose-900/90' : 'bg-slate-700/90'
            }`}
            style={{
              left: `${delayPct}%`,
              width: `${Math.max(bufferPct, 4)}%`,
            }}
            title={`Transfer Buffer: ${risk.estimated_transfer_buffer_min} min`}
          >
            {bufferPct >= 16 ? `${risk.estimated_transfer_buffer_min}m buf` : null}
          </div>

          {/* Remaining Positive Runway */}
          {positiveMarginPct > 4 && (
            <div
              className="absolute top-0 bottom-0 flex items-center justify-center overflow-hidden border-l border-white/20 bg-emerald-500/25 px-1 font-mono text-[10px] font-semibold whitespace-nowrap text-emerald-200 transition-all duration-500 tabular-nums"
              style={{
                left: `${delayPct + bufferPct}%`,
                width: `${positiveMarginPct}%`,
              }}
            >
              {positiveMarginPct >= 14 ? `+${risk.net_margin_min}m` : null}
            </div>
          )}

          {/* Cutoff Marker (0m Margin Line) */}
          <div
            className={`absolute top-0 bottom-0 z-10 w-0.5 ${
              isNegativeMargin
                ? 'bg-[var(--risk-red)] shadow-[0_0_8px_rgba(244,63,94,0.9)]'
                : 'bg-white'
            }`}
            style={{ left: `${cutoffPct}%` }}
            title="Leg 2 Scheduled Departure (0m Margin)"
          />
        </div>
      </div>
    </section>
  );
}
