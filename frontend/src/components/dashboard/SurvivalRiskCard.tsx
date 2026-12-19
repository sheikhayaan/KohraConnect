import type { StoredTripContext } from '../../hooks/useStoredTripContext';
import type { RiskBand, TelemetryStatus, TripResponse } from '../../types/contracts';
import {
  formatIstTime,
  formatIstTimeWithSeconds,
  formatPercent,
  formatSignedMinutes,
} from '../../utils/formatters';
import { RiskBandBadge } from '../ui/StatusBadge';

interface SurvivalRiskCardProps {
  trip: TripResponse;
  tripContext?: StoredTripContext | null;
}

const BAND_ACCENT: Record<RiskBand, string> = {
  GREEN: 'bg-[var(--risk-green)]',
  AMBER: 'bg-[var(--risk-amber)]',
  RED: 'bg-[var(--risk-red)]',
};

const BAND_TINT: Record<RiskBand, string> = {
  GREEN: 'bg-[var(--risk-green)]/25 border-[var(--risk-green)]',
  AMBER: 'bg-[var(--risk-amber)]/28 border-[var(--risk-amber)]',
  RED: 'bg-[var(--risk-red)]/28 border-[var(--risk-red)]',
};

const BAND_STROKE: Record<RiskBand, string> = {
  GREEN: 'var(--risk-green)',
  AMBER: 'var(--risk-amber)',
  RED: 'var(--risk-red)',
};

const BAND_TOP_RULE: Record<RiskBand, string> = {
  GREEN: 'border-t-2 border-t-[var(--risk-green)] shadow-[0_-4px_24px_-8px_var(--risk-green-glow)]',
  AMBER: 'border-t-2 border-t-[var(--risk-amber)] shadow-[0_-4px_24px_-8px_var(--risk-amber-glow)]',
  RED: 'border-t-2 border-t-[var(--risk-red)] shadow-[0_-4px_24px_-8px_var(--risk-red-glow)]',
};

function telemetryQualifier(status: TelemetryStatus): string {
  if (status === 'HEALTHY') return 'Fresh telemetry';
  if (status === 'DEGRADED_STALE') return 'Widened band (stale telemetry)';
  return 'Safety floor active (upstream unavailable)';
}

function pointOnArc(pct: number, cx = 86, cy = 84, r = 64): { x: number; y: number } {
  const clamped = Math.max(0, Math.min(100, pct));
  const deg = 160 + (clamped / 100) * 220;
  const rad = (deg * Math.PI) / 180;
  return {
    x: Number((cx + r * Math.cos(rad)).toFixed(2)),
    y: Number((cy + r * Math.sin(rad)).toFixed(2)),
  };
}

function composePlainSummary(
  trip: TripResponse,
  tripContext: StoredTripContext | null | undefined,
): string {
  const { predicted_leg1_delay_min, net_margin_min } = trip.risk;
  const leg2Dep = tripContext
    ? formatIstTime(tripContext.leg2.scheduled_departure_ist)
    : 'Leg 2 departure';

  if (net_margin_min < 0) {
    return `Leg 1 projected ${predicted_leg1_delay_min} min late. Misses ${leg2Dep} by ${Math.abs(net_margin_min)} min.`;
  }
  if (net_margin_min <= 10) {
    return `Leg 1 projected ${predicted_leg1_delay_min} min late. Tight +${net_margin_min} min margin before ${leg2Dep}.`;
  }
  return `Leg 1 projected ${predicted_leg1_delay_min} min late. Clears ${leg2Dep} with +${net_margin_min} min margin.`;
}

export function SurvivalRiskCard({ trip, tripContext }: SurvivalRiskCardProps) {
  const { risk, telemetry_health } = trip;
  const probPct = Math.max(1, Math.min(99, Math.round(risk.survival_probability * 100)));
  const marginPct = Math.round(risk.confidence_margin * 100);
  const lowPct = Math.max(1, probPct - marginPct);
  const highPct = Math.min(99, probPct + marginPct);
  const haloSpan = Math.max(2, highPct - lowPct);
  const alertPct = Math.round(risk.alert_threshold * 100);
  const resetPct = Math.round(risk.hysteresis_reset_threshold * 100);

  const isWidened = telemetry_health.status !== 'HEALTHY' || marginPct >= 10;
  const isTailBounded =
    risk.survival_probability <= 0.1 || risk.survival_probability >= 0.9;
  const strokeColor = BAND_STROKE[risk.band];
  const arcPath = 'M 25.86 105.89 A 64 64 0 1 1 146.14 105.89';
  const probDot = pointOnArc(probPct);
  const alertInner = pointOnArc(alertPct, 86, 84, 56);
  const alertOuter = pointOnArc(alertPct, 86, 84, 72);

  return (
    <section
      aria-labelledby="survival-risk-heading"
      aria-live="polite"
      className={`surface-panel p-5 sm:p-6 ${BAND_TOP_RULE[risk.band]}`}
    >
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        {/* Dominant Probability Hero + Radial Gauge with Uncertainty Halo */}
        <div className="flex flex-wrap items-center gap-5">
          <div className="relative h-[120px] w-[172px] shrink-0">
            <svg
              viewBox="0 0 172 118"
              className="h-full w-full overflow-visible"
              role="img"
              aria-label={`Connection survival ${probPct}% plus or minus ${marginPct}%`}
            >
              {/* Dark track background */}
              <path
                d={arcPath}
                pathLength={100}
                fill="none"
                stroke="rgba(148, 163, 184, 0.16)"
                strokeWidth={9}
                strokeLinecap="round"
              />

              {/* Translucent Uncertainty Halo (±confidence_margin) */}
              <path
                d={arcPath}
                pathLength={100}
                fill="none"
                stroke={strokeColor}
                strokeOpacity={isWidened ? 0.36 : 0.22}
                strokeWidth={isWidened ? 22 : 16}
                strokeLinecap="butt"
                strokeDasharray={`${haloSpan} 200`}
                strokeDashoffset={-lowPct}
                data-testid="uncertainty-halo-arc"
                style={{
                  transition:
                    'stroke-dasharray 700ms cubic-bezier(0.22, 1, 0.36, 1), stroke-dashoffset 700ms cubic-bezier(0.22, 1, 0.36, 1), stroke-width 500ms ease, stroke 450ms ease',
                }}
              />

              {/* Main Survival Probability Arc */}
              <path
                d={arcPath}
                pathLength={100}
                fill="none"
                stroke={strokeColor}
                strokeWidth={8}
                strokeLinecap="round"
                strokeDasharray={`${probPct} 200`}
                strokeDashoffset={0}
                style={{
                  transition:
                    'stroke-dasharray 700ms cubic-bezier(0.22, 1, 0.36, 1), stroke 450ms ease',
                }}
              />

              {/* Alert Threshold Tick */}
              <line
                x1={alertInner.x}
                y1={alertInner.y}
                x2={alertOuter.x}
                y2={alertOuter.y}
                stroke="#f8fafc"
                strokeWidth={2}
              />

              {/* Endpoint Marker */}
              <circle
                cx={probDot.x}
                cy={probDot.y}
                r={4.5}
                fill="#0f151d"
                stroke={strokeColor}
                strokeWidth={2.5}
                style={{
                  transition:
                    'cx 700ms cubic-bezier(0.22, 1, 0.36, 1), cy 700ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              />
            </svg>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end pb-1.5">
              <span className="text-[40px] leading-none font-bold tracking-tight text-white tabular-nums">
                {formatPercent(risk.survival_probability)}
              </span>
              <span className="mt-1 font-mono text-[11px] font-medium text-[var(--ink-secondary)] tabular-nums">
                ±{marginPct}% halo
              </span>
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <p id="survival-risk-heading" className="eyebrow">
              Connection survival
            </p>
            <p className="text-sm font-semibold text-[var(--ink-primary)]">
              {composePlainSummary(trip, tripContext)}
            </p>
            <p className="font-mono text-xs text-[var(--ink-secondary)] tabular-nums">
              Range {lowPct}%–{highPct}% · ±{marginPct}%
              {isTailBounded ? ' (tail-bounded)' : ''} ·{' '}
              {telemetryQualifier(telemetry_health.status)}
            </p>
            <p className="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums">
              Updated {formatIstTimeWithSeconds(trip.evaluated_at_ist)} · {trip.mode}
            </p>
          </div>
        </div>

        {/* Band Badge & Net Margin */}
        <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
          <RiskBandBadge band={risk.band} size="lg" />
          <p className="font-mono text-xs text-[var(--ink-secondary)] tabular-nums">
            Net margin{' '}
            <strong
              className={
                risk.net_margin_min >= 0
                  ? 'text-[var(--risk-green-ink)]'
                  : 'text-[var(--risk-red-ink)]'
              }
            >
              {formatSignedMinutes(risk.net_margin_min)}
            </strong>
          </p>
        </div>
      </div>

      {/* Linear Uncertainty & Hysteresis Threshold Scale */}
      <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-secondary)] tabular-nums">
          <span>
            Confidence range:{' '}
            <strong className="font-mono text-[var(--ink-primary)]">
              {lowPct}%–{highPct}%
            </strong>
          </span>
          <span className="font-mono">
            Alert &lt; {alertPct}% · Reset ≥ {resetPct}%
          </span>
        </div>

        <div
          className="relative h-4 w-full overflow-hidden rounded-[var(--radius-control)] bg-slate-900/90 ring-1 ring-white/10"
          role="img"
          aria-label={`Survival probability ${probPct}% plus or minus ${marginPct}%. Alert threshold ${alertPct}%, reset ${resetPct}%.`}
        >
          {/* Uncertainty interval range */}
          <div
            className={`absolute top-0.5 bottom-0.5 border border-dashed transition-all duration-500 ${BAND_TINT[risk.band]}`}
            style={{
              left: `${lowPct}%`,
              width: `${haloSpan}%`,
            }}
          />

          {/* Point probability bar */}
          <div
            className={`absolute top-1 bottom-1 left-0 transition-all duration-500 ${BAND_ACCENT[risk.band]}`}
            style={{ width: `${probPct}%` }}
          />

          {/* Alert threshold marker */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-white"
            style={{ left: `${alertPct}%` }}
            title={`Alert trigger: ${alertPct}%`}
          />

          {/* Hysteresis reset marker */}
          <div
            className="absolute top-0 bottom-0 w-0.5 border-l border-dashed border-sky-300"
            style={{ left: `${resetPct}%` }}
            title={`Reset threshold: ${resetPct}%`}
          />
        </div>
      </div>
    </section>
  );
}
