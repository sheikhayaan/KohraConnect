export type MobileDashboardTab = 'overview' | 'intelligence' | 'backups' | 'alerts';

interface MobileSectionTabsProps {
  activeTab: MobileDashboardTab;
  onSelectTab: (tab: MobileDashboardTab) => void;
  backupCount: number;
  suppressedCount: number;
}

export function MobileSectionTabs({
  activeTab,
  onSelectTab,
  backupCount,
  suppressedCount,
}: MobileSectionTabsProps) {
  const tabs: Array<{ id: MobileDashboardTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'intelligence', label: 'Freshness & evidence' },
    { id: 'backups', label: `Backups (${backupCount})` },
    { id: 'alerts', label: suppressedCount > 0 ? `Alerts (${suppressedCount})` : 'Alerts & log' },
  ];

  return (
    <nav
      aria-label="Dashboard sections"
      className="flex gap-4 overflow-x-auto border-b border-[var(--border-hairline)] md:hidden"
    >
      {tabs.map((tab) => {
        const selected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelectTab(tab.id)}
            className={`shrink-0 border-b-2 pb-2 text-xs font-medium transition-colors tabular-nums ${
              selected
                ? 'border-[var(--ink-primary)] font-semibold text-[var(--ink-primary)]'
                : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}
