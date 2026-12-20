import { isLocalApiMode, isMockMode } from '../../services/tripService';

interface TopBarProps {
  hasActiveTrip: boolean;
  onNewJourney: () => void;
  onShowIntro?: () => void;
}

export function TopBar({ hasActiveTrip, onNewJourney, onShowIntro }: TopBarProps) {
  const mockMode = isMockMode();
  const localApiMode = isLocalApiMode();
  const envLabel = mockMode
    ? 'Mock mode'
    : localApiMode
      ? 'Local E2E Mode'
      : 'Live AWS ap-south-1';
  const dotClass = mockMode ? 'bg-amber-400' : localApiMode ? 'bg-sky-400' : 'bg-emerald-400';

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[#0b0f14]/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-500/10 text-sky-300"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
                <path
                  d="M4 12H20"
                  stroke="currentColor"
                  strokeOpacity="0.45"
                  strokeWidth="1.75"
                  strokeDasharray="3 2"
                />
                <circle cx="6.5" cy="12" r="2.2" fill="#0b0f14" stroke="#38bdf8" strokeWidth="1.8" />
                <circle cx="12" cy="12" r="2.6" fill="#10b981" />
                <circle cx="17.5" cy="12" r="2.2" fill="#0b0f14" stroke="#94a3b8" strokeWidth="1.8" />
              </svg>
            </span>
            <span className="text-base font-bold tracking-tight text-[var(--ink-primary)]">
              KohraConnect
            </span>
          </div>

          <span className="hidden text-xs text-[var(--ink-secondary)] sm:inline">
            North India rail connection monitor
          </span>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)]">
            <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
            {envLabel}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {onShowIntro && (
            <button
              type="button"
              onClick={onShowIntro}
              className="cursor-pointer rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-transparent px-2.5 py-1.5 font-mono text-[11px] font-medium text-[var(--ink-secondary)] transition-colors hover:border-sky-400/45 hover:text-sky-300"
            >
              3D Intro
            </button>
          )}
          {hasActiveTrip && (
            <button
              type="button"
              onClick={onNewJourney}
              className="rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-slate-800"
            >
              New trip
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
