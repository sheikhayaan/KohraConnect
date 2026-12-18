import { isMockMode } from '../../services/tripService';

interface TopBarProps {
  hasActiveTrip: boolean;
  onNewJourney: () => void;
}

export function TopBar({ hasActiveTrip, onNewJourney }: TopBarProps) {
  const mockMode = isMockMode();

  return (
    <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-baseline justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-baseline gap-3">
          <span className="text-base font-bold tracking-tight text-[var(--ink-primary)]">
            KohraConnect
          </span>
          <span className="text-xs text-[var(--ink-secondary)]">
            North India rail connection monitor
          </span>
          <span className="font-mono text-[11px] text-[var(--ink-muted)]">
            · {mockMode ? 'Mock mode' : 'Live AWS ap-south-1'}
          </span>
        </div>

        {hasActiveTrip && (
          <button
            type="button"
            onClick={onNewJourney}
            className="text-xs font-medium text-[var(--ink-primary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:decoration-[var(--ink-primary)]"
          >
            New trip
          </button>
        )}
      </div>
    </header>
  );
}
