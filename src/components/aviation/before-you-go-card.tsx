import { cn } from "cn";
import { ExternalLink, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatDataAge } from "@/lib/time";

export const OFFICIAL_BRIEFING_URL = "https://www.austrocontrol.at/flugwetter";

export interface BeforeYouGoCardProps {
  oldestInputAt?: string | null;
  etdUtc?: string | null;
  deviceNow: Date;
  isStale?: boolean;
  isOffline?: boolean;
  isSessionExpired?: boolean;
  isRefreshing?: boolean;
  isRefreshDisabled?: boolean;
  onRefresh?: () => void;
  className?: string;
}

// above the default TAF cache time of the backend, 40 min, so that a refresh ends the hint
const STALE_CUE_THRESHOLD_MS = 45 * 60 * 1000;

function computeStaleCue(
  oldestInputAt: string | null | undefined,
  etdUtc: string | null | undefined,
  deviceNow: Date,
  isStale: boolean,
): string | null {
  if (etdUtc) {
    const etdDate = new Date(etdUtc);
    if (!Number.isNaN(etdDate.getTime()) && deviceNow.getTime() >= etdDate.getTime()) {
      return "Planned departure time has passed. Refresh weather before flying.";
    }
  }

  if (isStale) {
    return "Weather data has passed its freshness window. Refresh before departure.";
  }

  if (oldestInputAt) {
    const oldestDate = new Date(oldestInputAt);
    if (
      !Number.isNaN(oldestDate.getTime()) &&
      deviceNow.getTime() - oldestDate.getTime() >= STALE_CUE_THRESHOLD_MS
    ) {
      return `Oldest weather input fetched ${formatDataAge(oldestDate, deviceNow)}. Consider refreshing before departure.`;
    }
  }

  return null;
}

export function BeforeYouGoCard({
  oldestInputAt = null,
  etdUtc = null,
  deviceNow,
  isStale = false,
  isOffline = false,
  isSessionExpired = false,
  isRefreshing = false,
  isRefreshDisabled = false,
  onRefresh,
  className,
}: BeforeYouGoCardProps) {
  const staleCue = computeStaleCue(oldestInputAt, etdUtc, deviceNow, isStale);
  const refreshDisabled = isOffline || isSessionExpired || isRefreshing || isRefreshDisabled;
  const disabledHint = isOffline
    ? "Offline: refreshing weather requires an internet connection."
    : isSessionExpired
      ? "Sign in again to refresh weather."
      : null;

  return (
    <section
      data-slot="before-you-go-card"
      aria-label="Before you go"
      className={cn(
        "space-y-3 rounded-xl border border-border-soft bg-info-bg p-4 shadow-card",
        className,
      )}
    >
      <div className="space-y-1">
        <h2 className="text-[11px] font-bold tracking-[0.08em] text-note-heading uppercase">
          Before you go
        </h2>
        <p className="text-sm text-foreground">
          Check the official Austro Control briefing for MET, NOTAMs, GAFOR, Low-Level SWC and
          AUP/UUP before flight.
        </p>
      </div>

      {staleCue ? (
        <p
          role="status"
          className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground"
        >
          {staleCue}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <a
          href={OFFICIAL_BRIEFING_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 text-sm font-semibold text-primary transition-colors visited:text-primary hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring active:text-primary"
        >
          <span>Austro Control Flugwetter</span>
          <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
        </a>

        {onRefresh ? (
          <Button
            type="button"
            variant="outline"
            disabled={refreshDisabled}
            onClick={onRefresh}
            className="min-h-11 gap-1.5 px-3.5 text-sm font-semibold"
          >
            <RefreshCw
              className={cn(
                "size-4 shrink-0",
                isRefreshing && "animate-spin motion-reduce:animate-none",
              )}
              aria-hidden="true"
            />
            <span>{isRefreshing ? "Refreshing..." : "Refresh weather"}</span>
          </Button>
        ) : null}
      </div>

      {disabledHint && onRefresh ? (
        <p className="text-xs text-muted-foreground">{disabledHint}</p>
      ) : null}
    </section>
  );
}
