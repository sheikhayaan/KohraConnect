import type { AlertChannelType } from '../types/contracts';

export function formatPercent(prob: number): string {
  if (prob >= 0.995) return '99%';
  if (prob <= 0.005) return '1%';
  return `${Math.round(prob * 100)}%`;
}

export function formatSignedMinutes(min: number): string {
  if (min > 0) return `+${min} min`;
  if (min < 0) return `${min} min`;
  return '0 min';
}

export function formatIstTime(istIso: string): string {
  const match = istIso.match(/T(\d{2}:\d{2})/);
  return match?.[1] ? `${match[1]} IST` : istIso;
}

export function formatIstTimeWithSeconds(istIso: string): string {
  const match = istIso.match(/T(\d{2}:\d{2}:\d{2})/);
  return match?.[1] ? `${match[1]} IST` : istIso;
}

export function formatIstDateTimeShort(istIso: string): string {
  const datePart = istIso.slice(0, 10);
  const timePart = istIso.slice(11, 16);
  if (!datePart || !timePart) return istIso;
  const [, month, day] = datePart.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number(month) - 1;
  const monthName = months[monthIdx] ?? month;
  return `${day} ${monthName}, ${timePart} IST`;
}

export function formatAgeSeconds(ageSec: number | null): string {
  if (ageSec === null) return 'Unavailable';
  if (ageSec < 60) return `${ageSec}s ago`;
  const mins = Math.floor(ageSec / 60);
  const remSec = ageSec % 60;
  if (mins < 60) {
    return remSec > 0 && mins < 5 ? `${mins}m ${remSec}s ago` : `${mins}m ago`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m ago` : `${hrs}h ago`;
}

export function describeVisibility(meters: number | null): {
  label: string;
  severity: 'clear' | 'moderate' | 'dense' | 'unavailable';
} {
  if (meters === null) return { label: 'Visibility Unavailable', severity: 'unavailable' };
  if (meters >= 500) return { label: 'Clear Corridor', severity: 'clear' };
  if (meters >= 150) return { label: 'Moderate Fog', severity: 'moderate' };
  return { label: 'Dense Winter Fog', severity: 'dense' };
}

/** Matches backend PII redaction in integration/logging_utils.py */
export function maskDestination(type: AlertChannelType, destination: string): string {
  const trimmed = destination.trim();
  if (!trimmed) return '';
  if (type === 'email') {
    const [local, domain] = trimmed.split('@');
    if (!local || !domain) return '***';
    return `${local[0]}***@${domain}`;
  }
  try {
    const url = new URL(trimmed);
    return `${url.protocol}//${url.host}`;
  } catch {
    return '[REDACTED_URL]';
  }
}

export function computeScheduledWindowMin(arrivalIst: string, departureIst: string): number {
  const diffMs = new Date(departureIst).getTime() - new Date(arrivalIst).getTime();
  if (!Number.isFinite(diffMs)) return 0;
  return Math.max(0, Math.round(diffMs / 60000));
}
