import { AlertTriangle, CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import type { RiskBand, TelemetryStatus } from '../../types/contracts';

interface BandBadgeProps {
  band: RiskBand;
  size?: 'sm' | 'lg';
}

const BAND_CONFIG: Record<
  RiskBand,
  { label: string; bg: string; ink: string; border: string; Icon: typeof CheckCircle2 }
> = {
  GREEN: {
    label: 'GREEN · Likely Safe',
    bg: 'bg-[var(--risk-green-bg)]',
    ink: 'text-[var(--risk-green-ink)]',
    border: 'border-[var(--risk-green-border)]',
    Icon: CheckCircle2,
  },
  AMBER: {
    label: 'AMBER · At Risk',
    bg: 'bg-[var(--risk-amber-bg)]',
    ink: 'text-[var(--risk-amber-ink)]',
    border: 'border-[var(--risk-amber-border)]',
    Icon: AlertTriangle,
  },
  RED: {
    label: 'RED · Critical Risk',
    bg: 'bg-[var(--risk-red-bg)]',
    ink: 'text-[var(--risk-red-ink)]',
    border: 'border-[var(--risk-red-border)]',
    Icon: ShieldAlert,
  },
};

export function RiskBandBadge({ band, size = 'sm' }: BandBadgeProps) {
  const { label, bg, ink, border, Icon } = BAND_CONFIG[band];
  const padding = size === 'lg' ? 'px-2.5 py-1 text-xs' : 'px-2 py-0.5 text-[11px]';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border font-semibold tracking-wide uppercase ${bg} ${ink} ${border} ${padding}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export type FreshnessLevel = 'FRESH' | 'STALE' | 'MISSING';

export function deriveFreshnessLevel(
  ageSec: number | null,
  status: TelemetryStatus,
  valuePresent = true,
): FreshnessLevel {
  if (!valuePresent) {
    return 'MISSING';
  }
  if (ageSec === null) {
    return status === 'UPSTREAM_UNAVAILABLE' ? 'MISSING' : 'STALE';
  }
  if (ageSec > 900) {
    return 'STALE';
  }
  return 'FRESH';
}

const FRESHNESS_STYLE: Record<
  FreshnessLevel,
  { label: string; bg: string; ink: string; border: string; Icon: typeof CheckCircle2 }
> = {
  FRESH: {
    label: 'FRESH',
    bg: 'bg-[var(--risk-green-bg)]',
    ink: 'text-[var(--risk-green-ink)]',
    border: 'border-[var(--risk-green-border)]',
    Icon: CheckCircle2,
  },
  STALE: {
    label: 'STALE',
    bg: 'bg-[var(--risk-amber-bg)]',
    ink: 'text-[var(--risk-amber-ink)]',
    border: 'border-dashed border-[var(--risk-amber)]',
    Icon: Clock,
  },
  MISSING: {
    label: 'MISSING',
    bg: 'bg-[var(--risk-red-bg)]',
    ink: 'text-[var(--risk-red-ink)]',
    border: 'border-[var(--risk-red-border)]',
    Icon: XCircle,
  },
};

export function FreshnessTag({ level }: { level: FreshnessLevel }) {
  const { label, bg, ink, border, Icon } = FRESHNESS_STYLE[level];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[var(--radius-control)] border px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase ${bg} ${ink} ${border}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
