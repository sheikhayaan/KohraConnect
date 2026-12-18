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
      className="mt-3 border-t border-[var(--border-hairline)] pt-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px]">
        <span className="font-mono text-[10px] text-[var(--ink-muted)] uppercase">
          UI progress:
        </span>

        {NODES.map((node, idx) => {
          const isLit = activeStep >= node.id;
          const isCurrent = isRunning && activeStep === node.id;
          const isSns = node.id === 4;

          let dotClass = 'bg-[var(--border-strong)]';
          let labelClass = 'text-[var(--ink-muted)]';
          let suffix = '';

          if (isSns && isShieldBlocked) {
            dotClass = 'animate-shield-pulse bg-[var(--risk-amber)]';
            labelClass = 'font-semibold text-[var(--risk-amber-ink)]';
            suffix = ' · Shield Blocked';
          } else if (isSns && isDispatched) {
            dotClass = 'bg-[var(--risk-red)]';
            labelClass = 'font-semibold text-[var(--risk-red-ink)]';
            suffix = ' · Alert Sent';
          } else if (isLit) {
            dotClass = isCurrent ? 'animate-node-active bg-[var(--risk-green)]' : 'bg-[var(--risk-green)]';
            labelClass = 'font-medium text-[var(--ink-primary)]';
            if (isSns && !isRunning) suffix = ' · Standby';
          }

          return (
            <div key={node.id} className="flex items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 font-mono ${labelClass}`}>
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
                    activeStep > node.id ? 'bg-[var(--risk-green)]' : 'bg-[var(--border-hairline)]'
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
