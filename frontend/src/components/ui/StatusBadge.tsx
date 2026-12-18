import { AlertTriangle, CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import type { RiskBand, TelemetryStatus } from '../../types/contracts';

interface BandBadgeProps {
  band: RiskBand;
  size?: 'sm' | 'lg';
}

const BAND_CONFIG: Record<
  RiskBand,
  { label: string; bg: string; ink: string; border: string; glow: string; Icon: typeof CheckCircle2 }
> = {
  GREEN: {
    label: 'GREEN · Likely Safe',
    bg: 'bg-[var(--risk-green-bg)]',
    ink: 'text-[var(--risk-green-ink)]',
    border: 'border-[var(--risk-green-border)]',
    glow: 'shadow-[0_0_16px_var(--risk-green-glow)]',
    Icon: CheckCircle2,
  },
  AMBER: {
    label: 'AMBER · At Risk',
    bg: 'bg-[var(--risk-amber-bg)]',
    ink: 'text-[var(--risk-amber-ink)]',
    border: 'border-[var(--risk-amber-border)]',
    glow: 'shadow-[0_0_16px_var(--risk-amber-glow)]',
    Icon: AlertTriangle,
  },
  RED: {
    label: 'RED · Critical Risk',
    bg: 'bg-[var(--risk-red-bg)]',
    ink: 'text-[var(--risk-red-ink)]',
    border: 'border-[var(--risk-red-border)]',
    glow: 'shadow-[0_0_18px_var(--risk-red-glow)]',
    Icon: ShieldAlert,
  },
};

export function RiskBandBadge({ band, size = 'sm' }: BandBadgeProps) {
  const { label, bg, ink, border, glow, Icon } = BAND_CONFIG[band];
  const padding = size === 'lg' ? 'px-3 py-1 text-xs' : 'px-2.5 py-0.5 text-[11px]';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold tracking-wide uppercase backdrop-blur-sm ${bg} ${ink} ${border} ${glow} ${padding}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export type FreshnessLevel = 'FRESH' | 'BASELINE' | 'STALE' | 'MISSING';

export function deriveFreshnessLevel(
  ageSec: number | null,
  status: TelemetryStatus,
  valuePresent = true,
): FreshnessLevel {
  if (!valuePresent) {
    return 'MISSING';
  }
  if (ageSec === null) {
    if (status === 'HEALTHY') {
      return 'BASELINE';
    }
    return status === 'UPSTREAM_UNAVAILABLE' ? 'MISSING' : 'STALE';
  }
  if (ageSec > 900) {
    return 'STALE';
  }
  return 'FRESH';
}

const FRESHNESS_STYLE: Record<
  FreshnessLevel,
  {
    label: string;
    bg: string;
    ink: string;
    border: string;
    pulseDotClass: string | null;
    Icon: typeof CheckCircle2;
  }
> = {
  FRESH: {
    label: 'FRESH',
    bg: 'bg-[var(--risk-green-bg)]',
    ink: 'text-[var(--risk-green-ink)]',
    border: 'border-[var(--risk-green-border)]',
    pulseDotClass: null,
    Icon: CheckCircle2,
  },
  BASELINE: {
    label: 'BASELINE',
    bg: 'bg-sky-500/10',
    ink: 'text-sky-200',
    border: 'border-sky-400/35',
    pulseDotClass: null,
    Icon: Clock,
  },
  STALE: {
    label: 'STALE',
    bg: 'bg-[var(--risk-amber-bg)]',
    ink: 'text-[var(--risk-amber-ink)]',
    border: 'border-dashed border-[var(--risk-amber)]',
    pulseDotClass: 'bg-amber-400',
    Icon: Clock,
  },
  MISSING: {
    label: 'MISSING',
    bg: 'bg-[var(--risk-red-bg)]',
    ink: 'text-[var(--risk-red-ink)]',
    border: 'border-[var(--risk-red-border)]',
    pulseDotClass: 'bg-rose-400',
    Icon: XCircle,
  },
};

export function FreshnessTag({ level }: { level: FreshnessLevel }) {
  const { label, bg, ink, border, pulseDotClass, Icon } = FRESHNESS_STYLE[level];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wider uppercase ${bg} ${ink} ${border}`}
    >
      {pulseDotClass ? (
        <span
          className={`animate-stale-dot h-1.5 w-1.5 rounded-full ${pulseDotClass}`}
          aria-hidden="true"
        />
      ) : (
        <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}
