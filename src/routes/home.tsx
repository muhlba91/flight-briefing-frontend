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

import type { FlightDetail, FlightSummary } from "@/api";
import { BeforeYouGoCard } from "@/components/aviation/before-you-go-card";
import { FlightListRow } from "@/components/aviation/flight-list-row";
import { DEFAULT_LATER_NOT_CHECKED, NotCheckedCard } from "@/components/aviation/not-checked-card";
import { useDeviceClock } from "@/components/aviation/staleness";
import type { AppNotCheckedItem } from "@/components/aviation/types";
import { REVIEW_ANY } from "@/components/profiles/aircraft-status";
import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { RetryButton } from "@/components/retry-button";
import {
  describeLoadFailure,
  isApiErrorCode,
  latestNowMs,
  serverNow,
  toServerTimeMs,
} from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import {
  markListRetrying,
  resolveListState,
  resolveListTrust,
  useListFailureState,
} from "@/lib/briefing-trust";
import { groupFlightsByDate } from "@/lib/flights";
import { focusAlertIfSafe } from "@/lib/focus";
import { useIsOffline } from "@/lib/online";
import { flightsQueryOptions } from "@/lib/queries";
import { flightDetailQueryKey } from "@/lib/query-keys";
import {
  formatSeedDate,
  resolveSeedStatus,
  seedEndWarning,
  seedStatusBadgeLabel,
} from "@/lib/seed-status";
import { formatDataAge, type TimeDisplay } from "@/lib/time";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useLoadError } from "@/lib/use-load-error";
import { useSlowPendingNotice } from "@/lib/use-slow-pending";

const HOME_SLOW_LOADING_MS = 5_000;

interface FlightGroupSectionProps {
  label: string;
  flights: readonly FlightSummary[];
  deviceNow: Date;
  timeDisplay: TimeDisplay;
  defaultAfterMin?: number | null;
  forceStale?: boolean;
  isSessionExpired: boolean;
  getCachedDetail: (flightId: string) => FlightDetail | undefined;
}

function tryFormatCachedAge(timestampMs: number, deviceNow: Date): string | null {
  if (!timestampMs) {
    return null;
  }
  try {
    return formatDataAge(toServerTimeMs(timestampMs), serverNow(deviceNow));
  } catch {
    return null;
  }
}

function FlightGroupSection({
  label,
  flights,
  deviceNow,
  timeDisplay,
  defaultAfterMin,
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
            defaultAfterMin={defaultAfterMin}
            forceStale={forceStale}
            isSessionExpired={isSessionExpired}
          />
        ))}
      </ul>
    </div>
  );
}

export function HomePage() {
  useDocumentTitle("Flights");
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
  const seedNow = new Date(latestNowMs(deviceNow.getTime()));
  const seedStatus = resolveSeedStatus(
    auth.seed.status,
    auth.seed.validFrom,
    auth.seed.validTo,
    seedNow,
  );
  const seedStatusLabel = seedStatusBadgeLabel(seedStatus);
  const seedWarning = hasSeed ? seedEndWarning(seedStatus, auth.seed.validTo, seedNow) : null;

  const flightsQuery = useQuery(flightsQueryOptions(queryClient));

  const loadError = useLoadError(flightsQuery);
  const listTrust = resolveListTrust({
    nowMs: deviceNow.getTime(),
    isOffline,
    isSessionExpired,
    dataUpdatedAt: flightsQuery.dataUpdatedAt,
    timeDisplay,
    listFailure,
  });
  const listState = resolveListState(
    flightsQuery.data?.items.length,
    loadError,
    listTrust,
    flightsQuery.fetchStatus === "paused",
    flightsQuery.isFetching && !isSessionExpired,
  );
  const isUnavailableWithoutCache = flightsQuery.data === undefined && listState !== "loading";
  const isInitialFlightsSlow = useSlowPendingNotice(listState === "loading", HOME_SLOW_LOADING_MS);
  const isListRetrying = listTrust.isRetrying || flightsQuery.isFetching;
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
    if (flightsQuery.isFetching) {
      focusAlertIfSafe(errorBannerRef.current);
      return;
    }
    userRetryRef.current = false;
    if (listTrust.bannerMode === "refresh_failed") {
      focusAlertIfSafe(errorBannerRef.current);
    } else if (listTrust.bannerMode === "offline") {
      focusAlertIfSafe(offlineBannerRef.current ?? errorBannerRef.current);
    } else {
      focusAlertIfSafe(sectionHeadingRef.current);
    }
  }, [flightsQuery.isFetching, listTrust.bannerMode]);

  const flights = flightsQuery.data?.items ?? [];
  const grouped = groupFlightsByDate(flights, serverNow(deviceNow));
  const getCachedDetail = (flightId: string) =>
    queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(flightId));

  const loadFailure = describeLoadFailure(loadError, "your flights", isSessionExpired);
  // trying again does not help a refused account
  const isRefused = isApiErrorCode(loadError, "account_not_allowed");
  const failure = isRefused ? loadFailure.text : "Could not load your flights.";
  const unavailableMessage = isOffline
    ? "Offline. Reconnect to load your flights."
    : loadFailure.text;

  const unavailableNotChecked: AppNotCheckedItem[] = [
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
          onReview={() => void navigate({ to: "/profiles", search: { review: REVIEW_ANY } })}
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
              ref={errorBannerRef}
              tabIndex={-1}
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive focus:outline-2 focus:outline-ring"
            >
              <div className="flex items-center gap-2">
                {isOffline ? (
                  <WifiOff className="size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                )}
                <span>{unavailableMessage}</span>
              </div>
              {loadFailure.canRetry ? (
                <RetryButton isRetrying={isListRetrying} onClick={handleRetryFlights} />
              ) : null}
            </div>
            <NotCheckedCard items={unavailableNotChecked} timeDisplay={timeDisplay} />
            <BeforeYouGoCard
              officialBriefingUrl={auth.settings?.official_briefing_url}
              deviceNow={deviceNow}
              isOffline={isOffline}
              isSessionExpired={isSessionExpired}
            />
          </div>
        ) : listState === "loading" ? (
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
                  <p className="font-semibold">
                    {flights.length === 0
                      ? loadFailure.text
                      : cachedAge && cachedAge !== "device clock behind server"
                        ? `${failure} Showing cached flights from ${cachedAge}; cached GREEN ratings read "was GREEN".`
                        : `${failure} Showing cached flights; cached GREEN ratings read "was GREEN".`}
                  </p>
                </div>
                {isRefused ? null : (
                  <RetryButton
                    isRetrying={isListRetrying}
                    onClick={handleRetryFlights}
                    className="shrink-0 bg-background text-foreground"
                  />
                )}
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
                  {flights.length === 0
                    ? listState === "unavailable"
                      ? "Offline. Reconnect to load your flights."
                      : `Offline${listTrust.asOfLabel ? `, as of ${listTrust.asOfLabel}` : ""}. Reconnect to update the list.`
                    : listTrust.hasPriorOnlineFailure
                      ? listTrust.asOfLabel
                        ? `Offline, as of ${listTrust.asOfLabel}. The last load of the list failed, so cached GREEN ratings read "was GREEN" until you reconnect.`
                        : 'Offline. The last load of the list failed, so cached GREEN ratings read "was GREEN" until you reconnect.'
                      : listTrust.asOfLabel
                        ? `Offline, as of ${listTrust.asOfLabel}. Showing cached flights with live device clock.`
                        : "Offline. Showing cached flights with live device clock."}
                </span>
              </div>
            ) : null}

            {/* an expired session has no banner here, so an unconfirmed empty list says why */}
            {listState === "unavailable" && listTrust.bannerMode === "session_expired" ? (
              <p role="status" className="text-sm text-muted-foreground">
                {loadFailure.text}
              </p>
            ) : null}

            {listState === "empty" ? (
              <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface-subtle px-4 py-6 text-center">
                <Compass className="size-5 text-muted-foreground" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    No flights or quick checks yet
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Start with a single-aerodrome quick check to inspect weather, runway crosswind
                    and daylight.
                  </p>
                </div>
                <Link
                  to="/quick-check"
                  className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  Run your first quick check
                </Link>
              </div>
            ) : null}
            <FlightGroupSection
              label="Today"
              flights={grouped.today}
              deviceNow={deviceNow}
              timeDisplay={timeDisplay}
              defaultAfterMin={auth.settings?.etd_after_min_default}
              forceStale={forceStale}
              isSessionExpired={isSessionExpired}
              getCachedDetail={getCachedDetail}
            />
            <FlightGroupSection
              label="Upcoming"
              flights={grouped.upcoming}
              deviceNow={deviceNow}
              timeDisplay={timeDisplay}
              defaultAfterMin={auth.settings?.etd_after_min_default}
              forceStale={forceStale}
              isSessionExpired={isSessionExpired}
              getCachedDetail={getCachedDetail}
            />
            <FlightGroupSection
              label="Earlier"
              flights={grouped.earlier}
              deviceNow={deviceNow}
              timeDisplay={timeDisplay}
              defaultAfterMin={auth.settings?.etd_after_min_default}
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
          {seedWarning ? (
            <span className="rounded-full border border-dashed border-muted-foreground bg-surface-subtle px-2 py-0.5 font-semibold text-foreground">
              {seedWarning.badge}
            </span>
          ) : null}
        </div>
        <span className="font-mono text-muted-foreground tabular-nums">
          {hasSeed
            ? `${formatSeedDate(auth.seed.validFrom)} to ${formatSeedDate(auth.seed.validTo)} UTC`
            : "Not available"}
        </span>
        {seedWarning ? <p className="w-full font-semibold">{seedWarning.detail}</p> : null}
      </section>
    </div>
  );
}
