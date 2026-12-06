export function SkeletonBlock({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-lg bg-white/[0.06] ${className}`}
    />
  );
}

export function CompactListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2 py-2" role="status" aria-label="Loading items">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-black/40 px-3 py-2.5"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <SkeletonBlock className="h-4 w-28 shrink-0" />
            <SkeletonBlock className="h-3.5 w-44 max-w-full" />
          </div>
          <SkeletonBlock className="h-6 w-16 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function CustomerWorkspaceSkeleton() {
  return (
    <div
      className="flex min-h-screen flex-col bg-[#000000] text-zinc-100 lg:flex-row"
      role="status"
      aria-label="Loading workspace"
    >
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-white/10 bg-[#070a09] p-5 lg:flex">
        <div className="space-y-6">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="Ultimate Bot" className="h-9 w-9 rounded-xl" />
            <div className="space-y-1.5">
              <SkeletonBlock className="h-4 w-24" />
              <SkeletonBlock className="h-3 w-28" />
            </div>
          </div>
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <SkeletonBlock key={i} className="h-9 w-full rounded-xl" />
            ))}
          </div>
        </div>
        <div className="space-y-2.5 border-t border-white/10 pt-4">
          <SkeletonBlock className="h-4 w-32" />
          <SkeletonBlock className="h-8 w-full rounded-xl" />
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between border-b border-white/10 bg-[#070a09]/90 px-4 py-3 sm:px-6 sm:py-4">
          <SkeletonBlock className="h-5 w-40" />
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-7 w-24" />
            <SkeletonBlock className="h-7 w-28" />
          </div>
        </header>

        <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                <SkeletonBlock className="h-3 w-20" />
                <SkeletonBlock className="mt-2 h-4 w-28" />
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <SkeletonBlock className="h-5 w-48" />
              <SkeletonBlock className="h-8 w-28" />
            </div>
            <CompactListSkeleton rows={4} />
          </div>
        </main>
      </div>
    </div>
  );
}

export function AdminWorkspaceSkeleton() {
  return (
    <div
      className="min-h-screen bg-[#000000] text-zinc-100"
      role="status"
      aria-label="Loading Admin Console"
    >
      <header className="border-b border-white/10 bg-[#070a09]/90 px-4 py-2.5 sm:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="Ultimate Bot" className="h-8 w-8 rounded-lg" />
            <span className="font-display text-sm font-semibold text-white sm:text-base">
              Ultimate Bot Admin
            </span>
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            {Array.from({ length: 5 }).map((_, i) => (
              <SkeletonBlock key={i} className="h-7 w-24" />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-8 w-8" />
            <SkeletonBlock className="h-8 w-20" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
              <SkeletonBlock className="h-3 w-24" />
              <SkeletonBlock className="mt-2 h-7 w-20" />
              <SkeletonBlock className="mt-2 h-3 w-32" />
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <SkeletonBlock className="h-5 w-44" />
            <SkeletonBlock className="h-8 w-56" />
          </div>
          <CompactListSkeleton rows={6} />
        </div>
      </main>
    </div>
  );
}
