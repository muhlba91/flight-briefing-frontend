import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  Calendar,
  ChevronRight,
  Compass,
  Gauge,
  RefreshCw,
  Route,
  Settings,
  WifiOff,
} from "lucide-react";
import { useEffect, useRef } from "react";

import {
  type FlightDetail,
  type FlightList,
  type FlightSummary,
  listFlights,
  type NotCheckedItem,
} from "@/api";
import { BeforeYouGoCard } from "@/components/aviation/before-you-go-card";
import { FlightListRow } from "@/components/aviation/flight-list-row";
import { DEFAULT_LATER_NOT_CHECKED, NotCheckedCard } from "@/components/aviation/not-checked-card";
import { useDeviceClock } from "@/components/aviation/staleness";
import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { Button } from "@/components/ui/button";
import { isApiErrorStatus, unwrapApiResult } from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import { nextReadNumber, receiveFlightList } from "@/lib/briefing-runs";
import {
  clearListFailure,
  isOfflineNetworkFailure,
  markListRetrying,
  recordListOnlineFailure,
  resolveListTrust,
  stopListRetrying,
  useListFailureState,
} from "@/lib/briefing-trust";
import { groupFlightsByDate } from "@/lib/flights";
import { focusAlertIfSafe } from "@/lib/focus";
import { useIsOffline } from "@/lib/online";
import { LIST_RETRY_DELAY_MS, shouldRetryListQuery } from "@/lib/query";
import { FLIGHTS_QUERY_KEY, flightDetailQueryKey } from "@/lib/query-keys";
import { formatSeedDate, resolveSeedStatus, seedStatusBadgeLabel } from "@/lib/seed-status";
import { formatDataAge, type TimeDisplay } from "@/lib/time";
import { useSlowPendingNotice } from "@/lib/use-slow-pending";

const HOME_SLOW_LOADING_MS = 5_000;

interface FlightGroupSectionProps {
  label: string;
  flights: readonly FlightSummary[];
  deviceNow: Date;
  timeDisplay: TimeDisplay;
  forceStale?: boolean;
  isSessionExpired: boolean;
  getCachedDetail: (flightId: string) => FlightDetail | undefined;
}

function tryFormatCachedAge(timestampMs: number, deviceNow: Date): string | null {
  if (!timestampMs) {
    return null;
  }
  try {
    return formatDataAge(timestampMs, deviceNow);
  } catch {
    return null;
  }
}

function FlightGroupSection({
  label,
  flights,
  deviceNow,
  timeDisplay,
  forceStale = false,
  isSessionExpired,
  getCachedDetail,
}: FlightGroupSectionProps) {
  if (flights.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="px-1 text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </h3>
      <ul className="divide-y divide-border-soft overflow-hidden rounded-lg border border-border-soft">
        {flights.map((flight) => (
          <FlightListRow
            key={flight.id}
            flight={flight}
            deviceNow={deviceNow}
            timeDisplay={timeDisplay}
            cachedDetail={getCachedDetail(flight.id)}
            forceStale={forceStale}
            isSessionExpired={isSessionExpired}
          />
        ))}
      </ul>
    </div>
  );
}

export function HomePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const deviceNow = useDeviceClock(30_000);
  const listFailure = useListFailureState();
  const sectionHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const offlineBannerRef = useRef<HTMLDivElement | null>(null);
  const userRetryRef = useRef(false);

  const timeDisplay: TimeDisplay = auth.settings?.time_display ?? "utc";
  const isSessionExpired = auth.status === "session-expired";
  const hasSeed = Boolean(auth.seed.edition);
  const seedStatus = resolveSeedStatus(auth.seed.status, auth.seed.validFrom, auth.seed.validTo);
  const seedStatusLabel = seedStatusBadgeLabel(seedStatus);

  const flightsQuery = useQuery<FlightList>({
    queryKey: FLIGHTS_QUERY_KEY,
    networkMode: "always",
    retry: shouldRetryListQuery,
    retryDelay: LIST_RETRY_DELAY_MS,
    queryFn: async ({ signal }) => {
      const readNumber = nextReadNumber();
      try {
        const data = unwrapApiResult(await listFlights({ signal }));
        clearListFailure();
        return receiveFlightList(queryClient, data, readNumber);
      } catch (error) {
        if (!signal.aborted) {
          console.error("Failed to load flights:", error);
        }
        if (!signal.aborted && !isOfflineNetworkFailure(error)) {
          // at once, so that a retry which goes offline leaves the failure
          recordListOnlineFailure(
            "Could not load your flights.",
            isApiErrorStatus(error, 401) ? "unauthorized" : "error",
          );
        } else {
          stopListRetrying();
        }
        throw error;
      }
    },
  });

  const hasCachedFlights = flightsQuery.data !== undefined;
  const isUnavailableWithoutCache =
    !hasCachedFlights &&
    (flightsQuery.isError || isOffline || flightsQuery.fetchStatus === "paused");
  const isInitialFlightsPending = !isUnavailableWithoutCache && flightsQuery.isPending;
  const isInitialFlightsSlow = useSlowPendingNotice(isInitialFlightsPending, HOME_SLOW_LOADING_MS);
  const listTrust = resolveListTrust({
    nowMs: deviceNow.getTime(),
    isOffline,
    isSessionExpired,
    dataUpdatedAt: flightsQuery.dataUpdatedAt,
    timeDisplay,
    listFailure,
  });
  const isListRetrying = !isOffline && (listTrust.isRetrying || flightsQuery.isRefetching);
  const forceStale = listTrust.forceStale;
  const cachedAge = tryFormatCachedAge(flightsQuery.dataUpdatedAt, deviceNow);
  const handleRetryFlights = () => {
    userRetryRef.current = true;
    markListRetrying();
    void flightsQuery.refetch({ cancelRefetch: true });
  };

  useEffect(() => {
    if (!userRetryRef.current) {
      return;
    }
    if (flightsQuery.isRefetching) {
      focusAlertIfSafe(errorBannerRef.current);
      return;
    }
    userRetryRef.current = false;
    if (listTrust.bannerMode === "refresh_failed") {
      focusAlertIfSafe(errorBannerRef.current);
    } else if (listTrust.bannerMode === "offline") {
      focusAlertIfSafe(offlineBannerRef.current);
    } else {
      focusAlertIfSafe(sectionHeadingRef.current);
    }
  }, [flightsQuery.isRefetching, listTrust.bannerMode]);

  const flights = flightsQuery.data?.items ?? [];
  const grouped = groupFlightsByDate(flights, deviceNow);
  const getCachedDetail = (flightId: string) =>
    queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(flightId));

  const unavailableMessage = isOffline
    ? "Device is offline and no cached flights are stored."
    : "Could not load your flights. Please try again.";

  const unavailableNotChecked: NotCheckedItem[] = [
    {
      scope: "Briefing",
      item: "Flights, live weather, and all automated checks",
      reason: "missing",
      detail: unavailableMessage,
    },
    ...DEFAULT_LATER_NOT_CHECKED,
  ];

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Flights</h1>

        <div className="flex flex-wrap gap-2">
          <Link
            to="/quick-check"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 text-sm font-semibold text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Compass className="size-4" aria-hidden="true" />
            <span>New quick check</span>
          </Link>
          <Link
            to="/new-route"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Route className="size-4" aria-hidden="true" />
            <span>New route</span>
          </Link>
        </div>
      </header>

      {auth.hasUnverifiedAircraft ? (
        <UnverifiedBanner
          onReview={() => void navigate({ to: "/profiles" })}
          reviewLabel="Review"
        />
      ) : null}

      <section
        aria-label="Recent flights and quick checks"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            ref={sectionHeadingRef}
            tabIndex={-1}
            className="text-sm font-bold tracking-tight focus:outline-none"
          >
            Recent Flights & Quick Checks
          </h2>
          {flights.length > 0 ? (
            <span className="font-mono text-xs text-muted-foreground">{flights.length}</span>
          ) : null}
        </div>

        {isUnavailableWithoutCache ? (
          <div className="flex flex-col gap-4">
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
            >
              <div className="flex items-center gap-2">
                {isOffline ? (
                  <WifiOff className="size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                )}
                <span>{unavailableMessage}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={handleRetryFlights}
                className="min-h-11"
              >
                Retry
              </Button>
            </div>
            <NotCheckedCard items={unavailableNotChecked} timeDisplay={timeDisplay} />
            <BeforeYouGoCard
              deviceNow={deviceNow}
              isOffline={isOffline}
              isSessionExpired={isSessionExpired}
            />
          </div>
        ) : flightsQuery.isPending ? (
          <div role="status" className="space-y-2.5 py-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <RefreshCw
                className="size-3.5 shrink-0 animate-spin text-info-icon motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>
                {isInitialFlightsSlow
                  ? "Still loading flights, this can take up to 30 seconds."
                  : "Loading flights..."}
              </span>
            </div>
            <div className="h-14 w-full animate-pulse rounded-lg bg-skeleton" />
            <div className="h-14 w-full animate-pulse rounded-lg bg-skeleton" />
          </div>
        ) : flights.length === 0 ? (
          <div className="flex flex-col gap-3">
            {listTrust.bannerMode === "refresh_failed" ? (
              <div
                ref={errorBannerRef}
                tabIndex={-1}
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive focus:outline-2 focus:outline-ring"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                  <span>Could not load your flights. Please try again.</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isListRetrying || isOffline}
                  onClick={handleRetryFlights}
                  className="min-h-11 bg-background text-foreground"
                >
                  {isListRetrying ? "Retrying..." : "Retry"}
                </Button>
              </div>
            ) : null}
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface-subtle px-4 py-6 text-center">
              <Compass className="size-5 text-muted-foreground" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  No flights or quick checks yet
                </p>
                <p className="text-xs text-muted-foreground">
                  Start with a single-aerodrome quick check to inspect weather, runway crosswind and
                  daylight.
                </p>
              </div>
              <Link
                to="/quick-check"
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
              >
                Run your first quick check
              </Link>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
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
                      {cachedAge && cachedAge !== "device clock behind server"
                        ? `Could not load your flights. Showing cached flights from ${cachedAge}; cached GREEN ratings are shown as stale.`
                        : "Could not load your flights. Showing cached flights; cached GREEN ratings are shown as stale."}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isListRetrying || isOffline}
                  onClick={handleRetryFlights}
                  className="min-h-11 shrink-0 bg-background text-foreground"
                >
                  {isListRetrying ? "Retrying..." : "Retry"}
                </Button>
              </div>
            ) : null}
            {listTrust.bannerMode === "offline" ? (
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
                      ? `Offline, as of ${listTrust.asOfLabel}. The last load of the list failed, so cached flights are shown as stale until you reconnect.`
                      : "Offline. The last load of the list failed, so cached flights are shown as stale until you reconnect."
                    : listTrust.asOfLabel
                      ? `Offline, as of ${listTrust.asOfLabel}. Showing cached flights with live device clock.`
                      : "Offline. Showing cached flights with live device clock."}
                </span>
              </div>
            ) : null}

            <FlightGroupSection
              label="Today"
              flights={grouped.today}
              deviceNow={deviceNow}
              timeDisplay={timeDisplay}
              forceStale={forceStale}
              isSessionExpired={isSessionExpired}
              getCachedDetail={getCachedDetail}
            />
            <FlightGroupSection
              label="Upcoming"
              flights={grouped.upcoming}
              deviceNow={deviceNow}
              timeDisplay={timeDisplay}
              forceStale={forceStale}
              isSessionExpired={isSessionExpired}
              getCachedDetail={getCachedDetail}
            />
            <FlightGroupSection
              label="Earlier"
              flights={grouped.earlier}
              deviceNow={deviceNow}
              timeDisplay={timeDisplay}
              forceStale={forceStale}
              isSessionExpired={isSessionExpired}
              getCachedDetail={getCachedDetail}
            />
            {flightsQuery.data?.has_more ? (
              <p className="px-1 text-xs text-muted-foreground">
                Older flights and quick checks are not shown.
              </p>
            ) : null}
          </div>
        )}
      </section>

      <section aria-label="Workspace shortcuts" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link
          to="/profiles"
          className="group flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-card transition-colors outline-none hover:border-primary/50 hover:bg-surface-subtle focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Gauge className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold">Aircraft & Profiles</h2>
              <p className="truncate text-xs text-muted-foreground">
                Pilot profile, minima, aircraft data and imports.
              </p>
            </div>
          </div>
          <ChevronRight
            className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>

        <Link
          to="/settings"
          className="group flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-card transition-colors outline-none hover:border-primary/50 hover:bg-surface-subtle focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Settings className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold">Settings</h2>
              <p className="truncate text-xs text-muted-foreground">
                Theme, UTC/local display, units and preferred aircraft.
              </p>
            </div>
          </div>
          <ChevronRight
            className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </section>

      <section
        aria-label="Reference aerodrome seed"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-xs text-card-foreground shadow-card"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="font-semibold">Reference seed:</span>
          <span className="rounded-full border border-border-strong bg-surface-subtle px-2 py-0.5 font-mono font-semibold text-foreground">
            {auth.seed.edition ?? "No edition loaded"}
          </span>
          {seedStatusLabel ? (
            <span className="rounded-full border border-dashed border-muted-foreground bg-surface-subtle px-2 py-0.5 font-semibold text-foreground">
              {seedStatusLabel}
            </span>
          ) : null}
        </div>
        <span className="font-mono text-muted-foreground tabular-nums">
          {hasSeed
            ? `${formatSeedDate(auth.seed.validFrom)} to ${formatSeedDate(auth.seed.validTo)} UTC`
            : "Not available"}
        </span>
      </section>
    </div>
  );
}
