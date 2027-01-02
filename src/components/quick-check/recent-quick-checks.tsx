import { AlertCircle, WifiOff } from "lucide-react";
import { useEffect, useRef } from "react";

import type { FlightDetail, FlightSummary } from "@/api";
import { FlightListRow } from "@/components/aviation/flight-list-row";
import { RetryButton } from "@/components/retry-button";
import { describeLoadFailure, isApiErrorCode, serverNow, toServerTimeMs } from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import { type OnlineFailureState, resolveListState, resolveListTrust } from "@/lib/briefing-trust";
import { focusAlertIfSafe, focusMain } from "@/lib/focus";
import { formatDataAge, type TimeDisplay } from "@/lib/time";

interface RecentQuickChecksProps {
  // undefined while the list was never read
  flights: readonly FlightSummary[] | undefined;
  loadError?: unknown;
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
  isFetching?: boolean;
  isPaused?: boolean;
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
  flights: readFlights,
  loadError = null,
  hasMore = false,
  deviceNow,
  timeDisplay,
  getCachedDetail,
  deleteDisabled,
  onDelete,
  listFailure = null,
  isOffline = false,
  isSessionExpired = false,
  isFetching = false,
  isPaused = false,
  lastUpdatedAt,
  onRetry,
}: RecentQuickChecksProps) {
  const auth = useAuth();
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

  const listState = resolveListState(
    readFlights?.length,
    loadError,
    listTrust,
    isPaused,
    isFetching && !isSessionExpired,
  );
  const flights = readFlights ?? [];

  useEffect(() => {
    if (!userRetryRef.current) {
      return;
    }
    if (isFetching) {
      focusAlertIfSafe(errorBannerRef.current);
      return;
    }
    userRetryRef.current = false;
    if (listTrust.bannerMode === "refresh_failed") {
      focusAlertIfSafe(errorBannerRef.current);
    } else if (listTrust.bannerMode === "offline") {
      focusAlertIfSafe(offlineBannerRef.current);
    } else {
      // the section goes away when the retry finds no quick check
      if (!focusAlertIfSafe(headingRef.current)) {
        focusMain();
      }
    }
  }, [isFetching, listTrust.bannerMode]);

  if (listState === "empty" && !hasMore) {
    return null;
  }

  const isRetrying = listTrust.isRetrying || isFetching;
  const isUnread = readFlights === undefined;
  const hasFailed =
    listState === "failed" || (!isUnread && listTrust.bannerMode === "refresh_failed");
  const cachedAge = tryFormatCachedAge(lastUpdatedAt, deviceNow);

  // trying again does not help a refused account
  const refusal = isApiErrorCode(loadError, "account_not_allowed")
    ? describeLoadFailure(loadError, "recent quick checks", isSessionExpired).text
    : null;
  const failure = refusal ?? "Could not load recent quick checks.";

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

      {listState === "loading" ? (
        <div role="status" className="space-y-2.5">
          <span className="sr-only">Loading recent quick checks...</span>
          <div className="h-14 w-full animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none" />
          <div className="h-14 w-full animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none" />
        </div>
      ) : null}

      {listState === "unavailable" ? (
        <p role="status" className="text-xs font-semibold text-muted-foreground">
          {isOffline || listTrust.bannerMode !== "session_expired"
            ? "Recent quick checks are not available offline."
            : "Recent quick checks are not available, as your session expired."}
        </p>
      ) : null}

      {hasFailed ? (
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
                    ? `${failure} Showing cached data from ${cachedAge}; cached GREEN ratings read "was GREEN".`
                    : `${failure} Showing cached data; cached GREEN ratings read "was GREEN".`
                  : failure}
              </p>
            </div>
          </div>
          {onRetry && !refusal ? (
            <RetryButton
              isRetrying={isRetrying}
              onClick={handleRetry}
              className="shrink-0 bg-background text-foreground"
            />
          ) : null}
        </div>
      ) : null}

      {listTrust.bannerMode === "offline" && listState !== "unavailable" && !isUnread ? (
        <div
          ref={offlineBannerRef}
          tabIndex={-1}
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-dashed border-info-border bg-info-bg px-3.5 py-2.5 text-xs font-semibold text-foreground focus:outline-2 focus:outline-ring"
        >
          <WifiOff className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
          <span>
            {flights.length === 0
              ? `Offline${listTrust.asOfLabel ? `, as of ${listTrust.asOfLabel}` : ""}. Reconnect to update the list.`
              : listTrust.hasPriorOnlineFailure
                ? listTrust.asOfLabel
                  ? `Offline, as of ${listTrust.asOfLabel}. The last load of the list failed, so cached GREEN ratings read "was GREEN" until you reconnect.`
                  : 'Offline. The last load of the list failed, so cached GREEN ratings read "was GREEN" until you reconnect.'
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
              defaultAfterMin={auth.settings?.etd_after_min_default}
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
