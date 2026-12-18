import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { AuditEventType, RiskBand, TripResponse } from '../../types/contracts';
import { formatIstTimeWithSeconds, formatPercent } from '../../utils/formatters';

interface AuditTimelineProps {
  timeline: TripResponse['audit_timeline'];
  currentTraceId?: string;
  traceMap?: Record<string, string>;
}

const EVENT_TEXT_TONE: Record<AuditEventType, string> = {
  EVALUATED: 'text-[var(--ink-primary)]',
  DEGRADED_DETECTED: 'text-[var(--risk-amber-ink)]',
  ALERT_DISPATCHED: 'text-[var(--risk-red-ink)]',
  DUPLICATE_SUPPRESSED: 'text-[var(--risk-green-ink)]',
};

const BAND_TEXT_TONE: Record<RiskBand, string> = {
  GREEN: 'text-[var(--risk-green-ink)]',
  AMBER: 'text-[var(--risk-amber-ink)]',
  RED: 'text-[var(--risk-red-ink)]',
};

export function buildAuditRowKey(row: TripResponse['audit_timeline'][number]): string {
  return `${row.timestamp_ist}|${row.event}|${row.prob}`;
}

export function AuditTimeline({
  timeline,
  currentTraceId,
  traceMap = {},
}: AuditTimelineProps) {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const toggleExpand = (rowId: string) => {
    setExpandedKeys((prev) => ({ ...prev, [rowId]: !prev[rowId] }));
  };

  return (
    <section aria-labelledby="audit-timeline-heading" className="ruled-section space-y-2.5">
      <div className="flex items-baseline justify-between">
        <h2 id="audit-timeline-heading" className="section-heading">
          Event log
        </h2>
        <span className="font-mono text-[11px] text-[var(--ink-muted)] tabular-nums">
          {timeline.length} {timeline.length === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      <ol className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
        {timeline.map((row, idx) => {
          const rowKey = `${buildAuditRowKey(row)}-${idx}`;
          const isLatest = idx === timeline.length - 1;
          const correlatedTraceId =
            traceMap[buildAuditRowKey(row)] ?? (isLatest ? currentTraceId : undefined);
          const isExpanded = Boolean(expandedKeys[rowKey]);

          return (
            <li
              key={rowKey}
              className="animate-timeline-entry py-2 text-xs"
              style={{ animationDelay: `${Math.min(idx, 5) * 40}ms` }}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
                <div className="flex flex-wrap items-baseline gap-2">
                  <time className="text-[var(--ink-muted)]">
                    {formatIstTimeWithSeconds(row.timestamp_ist)}
                  </time>
                  <span className="text-[var(--border-strong)]" aria-hidden="true">
                    |
                  </span>
                  <span className={`font-semibold ${EVENT_TEXT_TONE[row.event]}`}>{row.event}</span>
                  <span className="text-[var(--border-strong)]" aria-hidden="true">
                    |
                  </span>
                  <span className={`font-semibold ${BAND_TEXT_TONE[row.band]}`}>
                    {row.band} {formatPercent(row.prob)}
                  </span>
                </div>

                {correlatedTraceId && (
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpand(rowKey)}
                    className="inline-flex items-center gap-0.5 font-mono text-[10px] text-[var(--ink-secondary)] underline decoration-[var(--border-hairline)] underline-offset-2 hover:text-[var(--ink-primary)]"
                  >
                    <span>trace_id: {correlatedTraceId}</span>
                    {isExpanded ? (
                      <ChevronDown className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3 w-3" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>

              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                {row.detail}
              </p>

              {correlatedTraceId && isExpanded && (
                <div className="mt-1.5 border-l-2 border-[var(--border-strong)] pl-2.5 font-mono text-[10px] text-[var(--ink-secondary)] tabular-nums">
                  <div>trace_id: {correlatedTraceId}</div>
                  <div>timestamp_ist: {row.timestamp_ist}</div>
                  <div>
                    event: {row.event} ({row.band} · {formatPercent(row.prob)})
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
