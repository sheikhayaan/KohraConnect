import type { AuditEventType } from '../../types/contracts';

interface PipelineMicroTrackerProps {
  activeStep: number; // 0 = idle/baseline, 1..4 = sequential lit stages
  latestEvent: AuditEventType | null;
  isRunning: boolean;
}

const NODES = [
  { id: 1, label: 'API' },
  { id: 2, label: 'EventBridge' },
  { id: 3, label: 'Lambda/DDB' },
  { id: 4, label: 'SNS' },
] as const;

export function PipelineMicroTracker({
  activeStep,
  latestEvent,
  isRunning,
}: PipelineMicroTrackerProps) {
  const isShieldBlocked = !isRunning && activeStep >= 4 && latestEvent === 'DUPLICATE_SUPPRESSED';
  const isDispatched = !isRunning && activeStep >= 4 && latestEvent === 'ALERT_DISPATCHED';

  return (
    <div
      aria-label="Pipeline progress indicator"
      data-testid="pipeline-micro-tracker"
      className="mt-3 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-slate-950/60 px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px]">
        <span className="font-mono text-[10px] text-[var(--ink-muted)] uppercase">
          Pipeline:
        </span>

        {NODES.map((node, idx) => {
          const isLit = activeStep >= node.id;
          const isCurrent = isRunning && activeStep === node.id;
          const isSns = node.id === 4;

          let dotClass = 'bg-slate-600';
          let pillClass = 'border-transparent text-[var(--ink-muted)]';
          let suffix = '';

          if (isSns && isShieldBlocked) {
            dotClass = 'bg-amber-400';
            pillClass =
              'animate-shield-pulse rounded-full border border-[var(--risk-amber-border)] bg-[var(--risk-amber-bg)] px-2 py-0.5 font-semibold text-[var(--risk-amber-ink)]';
            suffix = ' · Shield Blocked';
          } else if (isSns && isDispatched) {
            dotClass = 'bg-rose-400 shadow-[0_0_8px_rgba(244,63,94,0.85)]';
            pillClass =
              'rounded-full border border-[var(--risk-red-border)] bg-[var(--risk-red-bg)] px-2 py-0.5 font-semibold text-[var(--risk-red-ink)]';
            suffix = ' · Alert Sent';
          } else if (isLit) {
            dotClass = isCurrent
              ? 'animate-node-active bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.85)]'
              : 'bg-emerald-400';
            pillClass = 'font-medium text-[var(--ink-primary)]';
            if (isSns && !isRunning) suffix = ' · Standby';
          }

          return (
            <div key={node.id} className="flex items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 font-mono ${pillClass}`}>
                <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden="true" />
                <span>
                  {node.label}
                  {suffix}
                </span>
              </span>

              {idx < NODES.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`h-px w-4 ${
                    activeStep > node.id ? 'bg-emerald-400/70' : 'bg-white/15'
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
