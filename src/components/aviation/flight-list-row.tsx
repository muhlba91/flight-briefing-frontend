import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronRight, Clock, RefreshCw, Trash2 } from "lucide-react";

import type { ChangedProfile, FlightDetail, FlightSummary } from "@/api";
import { Button } from "@/components/ui/button";
import { serverNowMs } from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import {
  isRunFollowed,
  resultUnknownReason,
  useBriefingRun,
  withoutReplaced,
} from "@/lib/briefing-runs";
import {
  isActiveRun,
  isFailedRun,
  type ResolvedFlightTrust,
  resolveSummaryTrust,
  useFlightFailureState,
  useListFailureState,
} from "@/lib/briefing-trust";
import { formatFlightTitle, formatRouteEnds, windowEndMs } from "@/lib/flights";
import { useIsOffline } from "@/lib/online";
import {
  type TimeDisplay,
  tryFormatAviationDateTime,
  tryFormatAviationTime,
  tryFormatFlightTime,
} from "@/lib/time";

import { DirectionChip } from "./rating-chip";
import { RefreshFailureRowNote } from "./refresh-failure-note";

interface FlightListRowProps {
  flight: FlightSummary;
  deviceNow: Date;
  timeDisplay: TimeDisplay;
  cachedDetail?: FlightDetail;
  // the user's default for the end of the departure window
  defaultAfterMin?: number | null;
  forceStale?: boolean;
  isSessionExpired?: boolean;
  onDelete?: (flight: FlightSummary) => void;
  deleteDisabled?: boolean;
}

const CHANGED_LABELS = {
  personal_minima: "Minima changed",
  aircraft: "Aircraft changed",
  reference_data: "Reference data changed",
  cruise_settings: "Cruise settings differ",
} as const satisfies Record<ChangedProfile, string>;

// what is wrong with the briefing of a flight without an active run; the flight page says what to do
function describeStaleness(
  trust: ResolvedFlightTrust,
  hasReadFailed: boolean,
  isOffline: boolean,
): string | null {
  // an unconfirmed failure or a run in doubt
  if (trust.failureSource === "refresh") {
    return "Refresh failed";
  }
  if (hasReadFailed) {
    return "Could not update";
  }
  const [changed, ...others] = trust.changedProfiles;
  if (changed) {
    // a newer server may list an entry which this app does not know
    return others.length > 0 ? "Data changed" : (CHANGED_LABELS[changed] ?? "Data changed");
  }
  if (trust.isReadDue && trust.bannerMode !== "session_expired") {
    return isOffline ? "Changes not checked" : "Checking changes";
  }
  // changed data is named first
  return trust.refreshFailure ? "Refresh failed" : null;
}

// what a past flight still says of its briefing: its rating as text, never as a pill
function describePast(flight: FlightSummary, isOutdatedByChange: boolean): string {
  switch (flight.auto_direction?.rating) {
    case "green":
      if (isOutdatedByChange) {
        return "Past";
      }
      return flight.checked_in_time ? "Past · was GREEN" : "Past · checked early";
    case "amber":
      return "Past · was AMBER";
    case "red":
      return "Past · was RED";
    default:
      return "Past";
  }
}

export function FlightListRow({
  flight: listed,
  deviceNow,
  timeDisplay,
  cachedDetail: cached,
  defaultAfterMin,
  forceStale = false,
  isSessionExpired = false,
  onDelete,
  deleteDisabled = false,
}: FlightListRowProps) {
  const flightFailure = useFlightFailureState(listed.id);
  const listFailure = useListFailureState();
  const isOffline = useIsOffline();
  const run = useBriefingRun(listed.id, listed);
  const flight = withoutReplaced(listed);
  const cachedDetail = cached && withoutReplaced(cached);
  const { trust, effective } = resolveSummaryTrust(flight, deviceNow, {
    report: run.report,
    isInDoubt: run.doubt !== null,
    isOffline: run.isOffline,
    cachedDetail,
    forceStale,
    isSessionExpired,
    flightFailure,
    listFailure,
  });
  // changed elsewhere, and not read since
  const isUnread = flight !== listed;
  // after a save, the list read is the one which would bring the answer
  const hasReadFailed =
    flightFailure?.kind === "error" || (trust.isReadDue && listFailure?.kind === "error");
  const isPast = serverNowMs(deviceNow.getTime()) >= windowEndMs(flight, defaultAfterMin);
  let runLabel: string | null = null;
  // of a past flight only a running check and a pending read are still said
  let isRunShown = true;
  // a succeeded run without a briefing yet is one which is still being read
  if (
    trust.isOutdated ||
    (!effective && (run.job?.state === "succeeded" || (isUnread && !run.job)))
  ) {
    runLabel =
      isOffline || trust.bannerMode === "session_expired"
        ? "Changes not checked"
        : flightFailure?.kind === "error" || listFailure?.kind === "error"
          ? "Could not update"
          : "Loading new briefing";
  } else if (isActiveRun(run.job)) {
    runLabel = resultUnknownReason(run, trust)
      ? "Result unknown"
      : effective
        ? "Refreshing"
        : "Checking";
  } else if (effective) {
    isRunShown = false;
    runLabel = describeStaleness(trust, hasReadFailed, isOffline);
  } else if (run.job?.state === "canceled") {
    isRunShown = false;
    runLabel = "Canceled";
  } else if (isFailedRun(run.job)) {
    isRunShown = false;
    runLabel = "Could not check";
  }
  if (isPast && !isRunShown) {
    runLabel = null;
  }
  // "Expired" only for weather data which has passed its end; whatever else ends a rating asks for a refresh
  let expiryLabel: string | null = null;
  if (effective && !isPast) {
    if (effective.expiredAt && effective.isCheckedInTime) {
      expiryLabel = `Expired ${tryFormatFlightTime(effective.expiredAt, flight.etd_utc, timeDisplay)}`;
    } else if (
      effective.expiredAt ||
      effective.isEndUnknown ||
      trust.forceStale ||
      forceStale ||
      effective.subType === "stale"
    ) {
      expiryLabel = "Refresh needed";
    }
  }
  const pastLabel = isPast
    ? describePast(flight, trust.changedProfiles.length > 0 || trust.isReadDue)
    : null;
  const pill = isPast ? null : effective;
  const isSpinning = (runLabel === "Checking" || runLabel === "Refreshing") && !run.paused;
  // what did not work out stands out by weight, without a rating color
  const isProblem =
    runLabel === "Refresh failed" ||
    runLabel === "Could not update" ||
    runLabel === "Could not check" ||
    runLabel === "Result unknown";
  const refreshFailure =
    isPast || isRunFollowed(run, trust.isRunInDoubt) ? null : trust.refreshFailure;
  const title = formatFlightTitle(flight);
  const etdLabel = tryFormatAviationDateTime(flight.etd_utc, timeDisplay);
  const routeEnds = formatRouteEnds(flight);

  const linkContent = (
    <Link
      to="/flights/$flightId"
      params={{ flightId: flight.id }}
      className="group block min-w-0 flex-1 bg-card transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="flex min-h-14 items-center gap-3 px-3 py-2.5">
        {pill ? (
          <span
            className="rating-rail shrink-0 self-stretch"
            data-rating={pill.rating}
            data-sub-type={pill.subType ?? undefined}
            aria-hidden="true"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <p dir="auto" className="text-sm font-semibold wrap-anywhere text-foreground">
            {title}
          </p>
          <p className="mt-0.5 font-mono text-xs wrap-anywhere text-muted-foreground">
            {(routeEnds ? [routeEnds, etdLabel] : [etdLabel, isolate(flight.registration ?? "")])
              .filter(Boolean)
              .join(" · ")}
          </p>
          {effective?.isClockBehind ? (
            <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-destructive">
              <Clock className="size-3 shrink-0" aria-hidden="true" />
              <span>Device clock behind server</span>
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex flex-col items-end gap-0.5">
            {pastLabel ? (
              <span data-slot="past-label" className="text-xs text-muted-foreground">
                {pastLabel}
              </span>
            ) : pill ? (
              <DirectionChip
                rating={pill.rating}
                subType={pill.subType}
                hasExceedsRed={pill.hasExceedsRed}
                expired={pill.isExpired}
                variant="compact"
              />
            ) : runLabel ? null : (
              <span className="font-mono text-xs text-muted-foreground">
                {`ETD ${tryFormatAviationTime(flight.etd_utc, timeDisplay)}`}
              </span>
            )}
            {expiryLabel ? (
              <span className="text-xs whitespace-nowrap text-muted-foreground">{expiryLabel}</span>
            ) : null}
            {runLabel ? (
              <span
                className={cn(
                  "flex items-center gap-1 text-xs whitespace-nowrap",
                  isProblem ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {isSpinning ? (
                  <RefreshCw
                    className="size-3 shrink-0 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : null}
                {runLabel}
              </span>
            ) : null}
          </div>
          <ChevronRight
            className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </div>
      </div>
      {refreshFailure ? (
        <RefreshFailureRowNote
          etdUtc={flight.etd_utc}
          failure={refreshFailure}
          reportsAt={flight.oldest_input_at}
          briefedAt={flight.latest_snapshot_created_at}
          nowMs={serverNowMs(deviceNow.getTime())}
          timeDisplay={timeDisplay}
        />
      ) : null}
    </Link>
  );

  if (!onDelete) {
    return <li>{linkContent}</li>;
  }

  return (
    <li className="flex items-stretch justify-between gap-1 bg-card">
      {linkContent}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={deleteDisabled}
        aria-label={`Delete ${title}`}
        onClick={() => onDelete(flight)}
        className="mr-1 min-h-11 min-w-11 shrink-0 self-center text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 className="size-4" aria-hidden="true" />
      </Button>
    </li>
  );
}
