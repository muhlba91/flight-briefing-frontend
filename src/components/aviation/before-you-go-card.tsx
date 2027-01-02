import { cn } from "cn";
import { RefreshCw } from "lucide-react";

import { isHttpsUrl, OfficialBriefingLink } from "@/components/official-briefing-link";
import { Button } from "@/components/ui/button";
import { serverNow } from "@/lib/api-client";
import { formatDataAge } from "@/lib/time";

interface BeforeYouGoCardProps {
  officialBriefingUrl?: string | null;
  oldestInputAt?: string | null;
  etdUtc?: string | null;
  deviceNow: Date;
  isStale?: boolean;
  isOffline?: boolean;
  isSessionExpired?: boolean;
  isRefreshing?: boolean;
  isRefreshDisabled?: boolean;
  isRunActive?: boolean;
  cooldownSeconds?: number | null;
  onRefresh?: () => void;
  // an outdated briefing is being replaced by the newer one
  isReplacing?: boolean;
  // given once the departure window has ended, when only another departure time helps
  onEditDeparture?: () => void;
  isEditDisabled?: boolean;
  className?: string;
}

export const WINDOW_ENDED_ADVICE = "Change the departure time to check again";

// above the default TAF cache time of the backend, 40 min, so that a refresh ends the hint
const STALE_CUE_THRESHOLD_MS = 45 * 60 * 1000;

function computeStaleCue(
  oldestInputAt: string | null | undefined,
  etdUtc: string | null | undefined,
  now: Date,
  isStale: boolean,
): string | null {
  if (etdUtc) {
    const etdDate = new Date(etdUtc);
    if (!Number.isNaN(etdDate.getTime()) && now.getTime() >= etdDate.getTime()) {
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
      now.getTime() - oldestDate.getTime() >= STALE_CUE_THRESHOLD_MS
    ) {
      return `Oldest weather input fetched ${formatDataAge(oldestDate, now)}. Consider refreshing before departure.`;
    }
  }

  return null;
}

export function BeforeYouGoCard({
  officialBriefingUrl,
  oldestInputAt = null,
  etdUtc = null,
  deviceNow,
  isStale = false,
  isOffline = false,
  isSessionExpired = false,
  isRefreshing = false,
  isRefreshDisabled = false,
  isRunActive = false,
  cooldownSeconds = null,
  onRefresh,
  isReplacing = false,
  onEditDeparture,
  isEditDisabled = false,
  className,
}: BeforeYouGoCardProps) {
  const staleCue = onEditDeparture
    ? WINDOW_ENDED_ADVICE
    : computeStaleCue(oldestInputAt, etdUtc, serverNow(deviceNow), isStale);
  const hasLink = isHttpsUrl(officialBriefingUrl);
  const refreshDisabled = isOffline || isSessionExpired || isRefreshing || isRefreshDisabled;
  const disabledHint = isOffline
    ? "Offline: refreshing weather requires an internet connection."
    : isSessionExpired
      ? "Sign in again to refresh weather."
      : isRunActive
        ? "A check is already running."
        : isReplacing
          ? "Loading the newer briefing."
          : cooldownSeconds !== null
            ? `Refresh is possible again in ${cooldownSeconds} s.`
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
          Check the official briefing for MET, NOTAMs, GAFOR, Low-Level SWC and AUP/UUP before
          flight.
          {hasLink ? null : " This app does not replace the official, legally required briefing."}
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

      {hasLink || onRefresh || onEditDeparture ? (
        <div className="flex flex-wrap items-center gap-2">
          <OfficialBriefingLink url={officialBriefingUrl} />

          {onEditDeparture ? (
            <Button
              type="button"
              disabled={isEditDisabled}
              onClick={onEditDeparture}
              className="min-h-11 px-3.5 text-sm font-semibold"
            >
              Edit
            </Button>
          ) : null}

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
      ) : null}

      {disabledHint && onRefresh ? (
        <p className="text-xs text-muted-foreground">{disabledHint}</p>
      ) : null}
    </section>
  );
}
