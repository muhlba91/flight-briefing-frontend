import { cn } from "cn";

export interface BriefingSkeletonProps {
  className?: string;
}

export function BriefingSkeleton({ className }: BriefingSkeletonProps) {
  return (
    <div
      role="status"
      aria-label="Loading briefing"
      data-slot="briefing-skeleton"
      className={cn("flex flex-col gap-4", className)}
    >
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border-soft bg-card px-4 py-3 shadow-card">
        <div className="h-5 w-44 animate-pulse rounded-md bg-skeleton" />
        <div className="flex items-center gap-2">
          <div className="h-7 w-24 animate-pulse rounded-full bg-skeleton" />
          <div className="h-9 w-20 animate-pulse rounded-lg bg-skeleton" />
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-border-soft bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <div className="h-9 w-36 animate-pulse rounded-full bg-skeleton" />
          <div className="h-6 w-24 animate-pulse rounded-full bg-skeleton" />
          <div className="h-6 w-20 animate-pulse rounded-full bg-skeleton" />
        </div>
        <div className="h-4 w-3/4 animate-pulse rounded bg-skeleton" />
        <div className="h-3.5 w-2/3 animate-pulse rounded bg-skeleton" />
        <div className="h-3.5 w-1/2 animate-pulse rounded bg-skeleton" />
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-border-soft bg-card p-4 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <div className="h-5 w-32 animate-pulse rounded bg-skeleton" />
          <div className="h-6 w-20 animate-pulse rounded-full bg-skeleton" />
        </div>
        <div className="h-32 w-full animate-pulse rounded-xl bg-skeleton" />
        <div className="space-y-2 border-t border-border-soft pt-3">
          <div className="h-10 w-full animate-pulse rounded-lg bg-skeleton" />
          <div className="h-10 w-full animate-pulse rounded-lg bg-skeleton" />
          <div className="h-10 w-full animate-pulse rounded-lg bg-skeleton" />
        </div>
      </div>

      <span className="sr-only">Loading briefing...</span>
    </div>
  );
}
