import { AlertCircle, WifiOff } from "lucide-react";
import { useEffect, useRef } from "react";

import type { FlightDetail, FlightSummary } from "@/api";
import { FlightListRow } from "@/components/aviation/flight-list-row";
import { Button } from "@/components/ui/button";
import { serverNow, toServerTimeMs } from "@/lib/api-client";
import { type OnlineFailureState, resolveListTrust } from "@/lib/briefing-trust";
import { focusAlertIfSafe } from "@/lib/focus";
import { formatDataAge, type TimeDisplay } from "@/lib/time";

export interface RecentQuickChecksProps {
  flights: readonly FlightSummary[];
  // the list of flights holds only the newest ones
  hasMore?: boolean;
  deviceNow: Date;
  timeDisplay: TimeDisplay;
  getCachedDetail: (flightId: string) => FlightDetail | undefined;
  deleteDisabled: boolean;
  onDelete: (flight: FlightSummary) => void;
  listFailure?: OnlineFailureState | null;
  isOffline?: boolean;
  isSessionExpired?: boolean;
  isRefetching?: boolean;
  lastUpdatedAt?: number;
  onRetry?: () => void;
}

function tryFormatCachedAge(timestampMs: number | undefined, deviceNow: Date): string | null {
  if (!timestampMs) {
    return null;
  }
  try {
    return formatDataAge(toServerTimeMs(timestampMs), serverNow(deviceNow));
  } catch {
    return null;
  }
}

export function RecentQuickChecks({
  flights,
  hasMore = false,
  deviceNow,
  timeDisplay,
  getCachedDetail,
  deleteDisabled,
  onDelete,
  listFailure = null,
  isOffline = false,
  isSessionExpired = false,
  isRefetching = false,
  lastUpdatedAt,
  onRetry,
}: RecentQuickChecksProps) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const offlineBannerRef = useRef<HTMLDivElement | null>(null);
  const userRetryRef = useRef(false);

  const listTrust = resolveListTrust({
    nowMs: deviceNow.getTime(),
    isOffline,
    isSessionExpired,
    dataUpdatedAt: lastUpdatedAt,
    timeDisplay,
    listFailure,
  });

  useEffect(() => {
    if (!userRetryRef.current) {
      return;
    }
    if (isRefetching) {
      focusAlertIfSafe(errorBannerRef.current);
      return;
    }
    userRetryRef.current = false;
    if (listTrust.bannerMode === "refresh_failed") {
      focusAlertIfSafe(errorBannerRef.current);
    } else if (listTrust.bannerMode === "offline") {
      focusAlertIfSafe(offlineBannerRef.current);
    } else {
      focusAlertIfSafe(headingRef.current);
    }
  }, [isRefetching, listTrust.bannerMode]);

  if (flights.length === 0 && !hasMore && listTrust.bannerMode !== "refresh_failed") {
    return null;
  }

  const isRetrying = !isOffline && (listTrust.isRetrying || isRefetching);
  const cachedAge = tryFormatCachedAge(lastUpdatedAt, deviceNow);

  const handleRetry = () => {
    userRetryRef.current = true;
    onRetry?.();
  };

  return (
    <section
      aria-label="Recent quick checks"
      className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
    >
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-sm font-bold tracking-tight focus:outline-none"
      >
        Recent quick checks
      </h2>

      {listTrust.bannerMode === "refresh_failed" ? (
        <div
          ref={errorBannerRef}
          tabIndex={-1}
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive focus:outline-2 focus:outline-ring"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                {flights.length > 0
                  ? cachedAge && cachedAge !== "device clock behind server"
                    ? `Could not load recent quick checks. Showing cached data from ${cachedAge}; cached GREEN ratings are shown as stale.`
                    : "Could not load recent quick checks. Showing cached data; cached GREEN ratings are shown as stale."
                  : "Could not load recent quick checks."}
              </p>
            </div>
          </div>
          {onRetry ? (
            <Button
              type="button"
              variant="outline"
              disabled={isRetrying || isOffline}
              onClick={handleRetry}
              className="min-h-11 shrink-0 bg-background text-foreground"
            >
              {isRetrying ? "Retrying..." : "Retry"}
            </Button>
          ) : null}
        </div>
      ) : null}

      {listTrust.bannerMode === "offline" && flights.length > 0 ? (
        <div
          ref={offlineBannerRef}
          tabIndex={-1}
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-dashed border-info-border bg-info-bg px-3.5 py-2.5 text-xs font-semibold text-foreground focus:outline-2 focus:outline-ring"
        >
          <WifiOff className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
          <span>
            {listTrust.hasPriorOnlineFailure
              ? listTrust.asOfLabel
                ? `Offline, as of ${listTrust.asOfLabel}. The last load of the list failed, so cached quick checks are shown as stale until you reconnect.`
                : "Offline. The last load of the list failed, so cached quick checks are shown as stale until you reconnect."
              : listTrust.asOfLabel
                ? `Offline, as of ${listTrust.asOfLabel}. Showing cached quick checks with live device clock.`
                : "Offline. Showing cached quick checks with live device clock."}
          </span>
        </div>
      ) : null}

      {flights.length > 0 ? (
        <ul className="divide-y divide-border-soft overflow-hidden rounded-lg border border-border-soft">
          {flights.map((flight) => (
            <FlightListRow
              key={flight.id}
              flight={flight}
              deviceNow={deviceNow}
              timeDisplay={timeDisplay}
              cachedDetail={getCachedDetail(flight.id)}
              forceStale={listTrust.forceStale}
              isSessionExpired={isSessionExpired}
              deleteDisabled={deleteDisabled}
              onDelete={onDelete}
            />
          ))}
        </ul>
      ) : null}

      {hasMore ? (
        <p className="text-xs text-muted-foreground">Older quick checks are not shown.</p>
      ) : null}
    </section>
  );
}
