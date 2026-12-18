export function LoadingSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading connection analysis">
      <div className="surface-panel p-6">
        <div className="h-3 w-40 animate-pulse rounded-[var(--radius-control)] bg-[var(--bg-subtle)]" />
        <div className="mt-4 h-12 w-32 animate-pulse rounded-[var(--radius-control)] bg-[var(--bg-subtle)]" />
        <div className="mt-4 h-6 w-full animate-pulse rounded-[var(--radius-control)] bg-[var(--bg-subtle)]" />
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="surface-panel h-48 animate-pulse p-6 lg:col-span-7" />
        <div className="surface-panel h-48 animate-pulse p-6 lg:col-span-5" />
      </div>
    </div>
  );
}
