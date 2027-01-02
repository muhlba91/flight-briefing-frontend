import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { AlertCircle, ArrowLeft, Clock, Pencil, RefreshCw, Trash2, WifiOff } from "lucide-react";
import { Fragment, type Ref, useCallback, useEffect, useId, useRef, useState } from "react";

import {
  type BriefingJob,
  type ChangedProfile,
  deleteFlight,
  type Finding,
  type FlightDetail,
  type FlightRoute,
  getFlight,
  markFlightBriefed,
  type PerfOptions,
  type RouteWarning,
  type SnapshotChangeItem,
  unmarkFlightBriefed,
} from "@/api";
import {
  AerodromeBlock,
  type AppNotCheckedItem,
  BeforeYouGoCard,
  BriefingSkeleton,
  countGaps,
  DEFAULT_LATER_NOT_CHECKED,
  DeleteFlightDialog,
  DirectionChip,
  deleteFailureMessage,
  describeCarriedOver,
  describeProgress,
  EditFlightDialog,
  earliestWeatherEnd,
  FindingDetailDrawer,
  isWithoutWeather,
  LATEST_REPORT_NOTE_ID,
  LatestReportsCard,
  lateDeleteFailureMessage,
  NotCheckedCard,
  RatingCountChips,
  RunNotice,
  readString,
  StationProgress,
  sortFindingsForDisplay,
  useDeviceClock,
  type WeatherEnd,
  YourMarkCard,
} from "@/components/aviation";
import { WINDOW_ENDED_ADVICE } from "@/components/aviation/before-you-go-card";
import { ExpiryMarkContext } from "@/components/aviation/rating-chip";
import { RefreshFailureNotice } from "@/components/aviation/refresh-failure-note";
import { SourcesBlock } from "@/components/aviation/sources-block";
import { REVIEW_ANY } from "@/components/profiles/aircraft-status";
import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { RetryButton } from "@/components/retry-button";
import { RouteAerodromeLines } from "@/components/route/route-aerodrome-lines";
import { RouteLegs } from "@/components/route/route-legs";
import { RouteNote } from "@/components/route/route-note";
import { describeWarning } from "@/components/route/route-preview-notes";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
  ApiRequestError,
  describeLoadFailure,
  explainErrorCode,
  getApiErrorStatus,
  isApiErrorCode,
  isApiErrorStatus,
  isGone,
  isNotSentError,
  isReadAgain,
  isTimeoutError,
  isUnanswered,
  latestNowMs,
  noLongerExists,
  serverNow,
  serverNowMs,
  unwrapApiResult,
} from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import { isolate } from "@/lib/bidi";
import {
  canCheckAgain,
  cancelBriefingRun,
  cancelFailureMessage,
  canRetryRefresh,
  forgetFlight,
  goneAerodromeMessage,
  inSession,
  isAerodromeGone,
  isNothingToRead,
  isRunFollowed,
  lateRefreshFailureMessage,
  nextReadNumber,
  readFlightLists,
  receiveFlight,
  refreshFailureMessage,
  removeFromLists,
  requestRefresh,
  resultUnknownReason,
  resumeBriefingRun,
  SessionEndedError,
  storeSavedFlight,
  type UnknownReason,
  useBriefingRun,
  withoutReplaced,
} from "@/lib/briefing-runs";
import {
  clearFlightFailure,
  isActiveRun,
  isFailedRun,
  isOfflineNetworkFailure,
  isUnconfirmedFailure,
  markFlightRetrying,
  RUN_FAILED_MESSAGE,
  recordFlightOnlineFailure,
  resolveEffectiveAutoDirection,
  resolveEffectiveChangeTo,
  resolveEffectiveFindingRating,
  resolveFlightTrust,
  SLOW_RUN_AFTER_MS,
  stopFlightRetrying,
  useFlightFailureState,
} from "@/lib/briefing-trust";
import { cruiseLabel } from "@/lib/cruise-settings";
import {
  cancelToastId,
  closeErrorToast,
  deleteFlightToastId,
  refreshToastId,
  showErrorToast,
} from "@/lib/error-toast";
import { DEFAULT_AFTER_MIN, DEFAULT_BEFORE_MIN } from "@/lib/flight-fields";
import { markFlightOpened } from "@/lib/flight-submit";
import { formatCheckedWindow, formatFlightTitle, placeLabel, windowEndMs } from "@/lib/flights";
import { focusAlertIfSafe } from "@/lib/focus";
import { useIsOffline } from "@/lib/online";
import { flightDetailQueryKey } from "@/lib/query-keys";
import {
  describeDeciding,
  endGreens,
  endTrendGreens,
  isAlternateDestination,
  ROLE_LABELS,
  type RouteAerodromeView,
  toRouteAerodromeViews,
  toRouteNotChecked,
  withoutRouteTimes,
} from "@/lib/route-briefing";
import {
  describeStuckRead,
  firstRunNotice,
  loadingNotice,
  SLOW_RUN_DETAIL,
  SLOW_RUN_TITLE,
  UNREAD_DETAILS,
} from "@/lib/run-notices";
import { resolveSeedStatus, seedStatusBadgeLabel } from "@/lib/seed-status";
import {
  formatDataAge,
  type TimeDisplay,
  tryFormatAviationDateTime,
  tryFormatAviationTime,
  tryFormatFlightTime,
} from "@/lib/time";
import { useAircraftCruise } from "@/lib/use-aircraft-cruise";
import { useCooldown } from "@/lib/use-cooldown";
import { useLateFailure, useWasLeft } from "@/lib/use-dialog-request";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useLoadError } from "@/lib/use-load-error";
import { useSlowPendingNotice } from "@/lib/use-slow-pending";

interface FlightBriefingPageProps {
  flightId?: string;
}

function describeCruiseNotes(route: FlightRoute) {
  const notes = route.warnings
    // said by its own region, as only the answer to the change or refresh holds it
    .filter(({ code }) => code !== "cruise_settings_replaced")
    .map((warning) => {
      const note = describeWarning(warning);
      return warning.code === "cruise_setting_unavailable"
        ? { ...note, text: `${note.text} A refresh or a change in Edit flight replaces it.` }
        : note;
    });
  // by what they say, so that the same note twice is shown once
  return [...new Map(notes.map((note) => [`${note.title}:${note.text}`, note])).values()];
}

function findReplaced(route: FlightRoute | null | undefined): RouteWarning | null {
  return route?.warnings.find(({ code }) => code === "cruise_settings_replaced") ?? null;
}

function routeNotCheckedBefore(route: FlightRoute, isRunActive: boolean): AppNotCheckedItem[] {
  const { alternate, points } = route;
  const ends = [
    ["departure", points[0]],
    ["destination", points.at(-1)],
    ["alternate", alternate],
  ] as const;
  return ends.flatMap(([role, end]): AppNotCheckedItem[] => {
    if (!end) {
      return [];
    }
    const scope = ROLE_LABELS[role];
    const label = isolate(placeLabel(end) ?? `the ${role}`);
    if (role === "alternate" && isAlternateDestination(route)) {
      return [{ scope, item: label, reason: "not_provided", detail: "Same as the destination" }];
    }
    if (!end.reference_data) {
      const item = end.name && end.icao ? `${label} ${isolate(end.name)}` : label;
      return [{ scope, item, reason: "missing", detail: "Not in the aerodrome data" }];
    }
    const reason = isRunActive ? "not_yet_available" : "missing";
    const item = `Weather, wind and daylight at ${label}`;
    return [{ scope, item, reason, detail: "No briefing yet" }];
  });
}

const ROUTE_WEATHER_NOT_CHECKED: AppNotCheckedItem = {
  scope: "En route",
  item: "Weather between the aerodromes",
  reason: "later_phase",
  detail: "Not included yet",
};

const NO_WEATHER_TITLE = "Finished, no weather received";

const NO_AIRCRAFT_TIMES = "No times: the flight has no aircraft.";
const UNREAD_TIMES = "No times until the changed flight is loaded.";

function describeEmptyBlock(
  { aerodrome, findings }: RouteAerodromeView,
  hasAircraft: boolean,
): string | null {
  if (findings.length > 0) {
    return null;
  }
  if (aerodrome.time_utc) {
    return "There are no checks for this aerodrome. The not checked list says why.";
  }
  return hasAircraft
    ? "No arrival time, so nothing was checked here. Set a cruise speed for the aircraft in Aircraft & Profiles, then refresh."
    : "No arrival time, so nothing was checked here. The flight has no aircraft.";
}

function tryFormatWindow(
  etdUtc: string,
  beforeMin: number,
  afterMin: number,
  timeDisplay: TimeDisplay,
): string | null {
  const etdDate = new Date(etdUtc);
  if (Number.isNaN(etdDate.getTime())) {
    return null;
  }
  try {
    return formatCheckedWindow(etdDate, beforeMin, afterMin, timeDisplay);
  } catch {
    return null;
  }
}

function tryFormatDataAge(iso: string | null | undefined, deviceNow: Date): string | null {
  if (!iso) {
    return null;
  }
  try {
    return formatDataAge(iso, serverNow(deviceNow));
  } catch {
    return null;
  }
}

function tryFormatFetchAge(
  oldestInputAt: string | null | undefined,
  deviceNow: Date,
): string | null {
  const age = tryFormatDataAge(oldestInputAt, deviceNow);
  if (!age) {
    return null;
  }
  return age === "device clock behind server" ? age : `fetched ${age}`;
}

// what the Expired line says after its time
function describeExpiry(end: WeatherEnd, isCheckedInTime: boolean, isForced: boolean): string {
  if (!isCheckedInTime || isForced) {
    return "Refresh before departure.";
  }
  return end.isForecastDue ? "A newer forecast is due." : "Checked in time.";
}

// the sentence of the server which no longer holds once the data has expired
const ALL_CURRENT = /^All active weather inputs current(; |$)/;

function formatChangeLabel(change: SnapshotChangeItem): string {
  if (change.subject !== "flight" && !change.label.startsWith(change.subject)) {
    return `${isolate(change.subject)} ${change.label}`;
  }
  return change.label;
}

function describeRecovery(isFetchFailure: boolean): string {
  return isFetchFailure ? "the briefing is loaded again" : "a refresh succeeds";
}

function RefetchErrorBanner({
  bannerRef,
  cachedTimestamp,
  deviceNow,
  isRetrying,
  isBlocked,
  isFetchFailure,
  refusal,
  canRetry,
  isRefused,
  onRetry,
}: {
  bannerRef?: Ref<HTMLDivElement>;
  cachedTimestamp: string | null | undefined;
  deviceNow: Date;
  isRetrying: boolean;
  // no refresh may be requested at the moment
  isBlocked: boolean;
  // the flight could not be read, whatever its last refresh did
  isFetchFailure: boolean;
  refusal: string | null;
  // whether trying again can help
  canRetry: boolean;
  // the account may not read the flight any more
  isRefused: boolean;
  onRetry: () => void;
}) {
  const cachedAge = tryFormatDataAge(cachedTimestamp, deviceNow);

  const ageSuffix =
    cachedAge === "device clock behind server"
      ? " (device clock behind server)"
      : cachedAge
        ? ` from ${cachedAge}`
        : "";
  const failure = isFetchFailure
    ? "Could not load the briefing from the server."
    : RUN_FAILED_MESSAGE;
  // a skewed clock says so in brackets instead of an age
  const loadedAge = cachedAge && !ageSuffix.includes("(") ? `,${ageSuffix}` : ageSuffix;
  const heading = isRefused
    ? `Could not update the briefing. This account is not allowed to use the app. The data shown was loaded earlier${loadedAge}.`
    : `${failure} Showing cached data${ageSuffix}.`;

  return (
    <div
      ref={bannerRef}
      tabIndex={-1}
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive focus:outline-2 focus:outline-ring"
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="font-semibold">{heading}</p>
          {refusal ? <p className="text-foreground/80">{refusal}</p> : null}
          <p className="text-foreground/80">
            {`Cached GREEN ratings read "was GREEN" until ${describeRecovery(isFetchFailure)}.`}
          </p>
        </div>
      </div>
      {canRetry ? (
        <RetryButton
          isRetrying={isRetrying}
          disabled={isBlocked}
          onClick={onRetry}
          className="shrink-0 bg-background text-foreground"
        />
      ) : null}
    </div>
  );
}

function RefreshButton({
  buttonRef,
  busy,
  disabled,
  onClick,
}: {
  buttonRef: Ref<HTMLButtonElement>;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      ref={buttonRef}
      type="button"
      variant="outline"
      disabled={disabled}
      onClick={onClick}
      aria-label={busy ? "Refreshing" : "Refresh"}
      title={busy ? "Refreshing" : "Refresh"}
      className="min-h-11 min-w-11 px-2.5"
    >
      <RefreshCw
        className={busy ? "size-4 animate-spin motion-reduce:animate-none" : "size-4"}
        aria-hidden="true"
      />
    </Button>
  );
}

// short enough to explain a stale rating, long enough not to flash on a fast connection
const PROFILE_CHECK_NOTICE_MS = 1_000;

const CHANGED_SUBJECTS = {
  personal_minima: "your personal minima",
  aircraft: "the aircraft data",
  reference_data: "the reference data",
  cruise_settings: "the cruise settings",
} as const satisfies Record<ChangedProfile, string>;

// the server lists them in the order of the sentence
function describeChangedProfiles(
  changed: readonly ChangedProfile[],
  // a briefing of an earlier version, which has nothing to compare the settings with
  isCruiseUnrecorded: boolean,
): string {
  if (isCruiseUnrecorded && changed.join() === "cruise_settings") {
    return "This briefing was made before cruise settings were recorded.";
  }
  // a newer server may list an entry which this app does not know
  const subjects = [...new Set(changed.map((entry) => CHANGED_SUBJECTS[entry] ?? "the data used"))];
  const last = subjects.pop() ?? "";
  const all = subjects.length > 0 ? `${subjects.join(", ")} and ${last}` : last;
  return `${all.charAt(0).toUpperCase()}${all.slice(1)} changed after this briefing.`;
}

// a longer timer fires at once
const MAX_TIMER_DELAY_MS = 2_147_483_647;

// becomes true by itself, also when no answer changes meanwhile; it changes no rating
function useIsSlowRun(job: BriefingJob | null): boolean {
  const [, setDueCount] = useState(0);
  const dueInMs =
    job && isActiveRun(job)
      ? Date.parse(job.enqueued_at) + SLOW_RUN_AFTER_MS - serverNowMs()
      : Number.NaN;
  // after every render, as the server's clock is measured anew with each answer
  useEffect(() => {
    if (dueInMs > 0) {
      const timer = setTimeout(
        () => setDueCount((count) => count + 1),
        Math.min(dueInMs, MAX_TIMER_DELAY_MS),
      );
      return () => clearTimeout(timer);
    }
  });
  return dueInMs <= 0;
}

function ActivityLink({ ref }: { ref: Ref<HTMLAnchorElement> }) {
  return (
    <Link
      ref={ref}
      to="/activity"
      className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-background px-4 text-sm font-semibold text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
    >
      Open Activity
    </Link>
  );
}

const UNKNOWN_REFRESH = {
  silent: "The server has not confirmed the refresh for 2 minutes. It may still finish.",
  overdue: "The refresh should have ended by now, but the server has not reported a result.",
} as const satisfies Record<UnknownReason, string>;

// what ends the "was GREEN" of a doubted run; after an unconfirmed failed refresh only a successful
// one does
const STALE_UNTIL = {
  silent: 'GREEN ratings read "was GREEN" until the server answers.',
  overdue: 'GREEN ratings read "was GREEN" until the check ends.',
} as const satisfies Record<UnknownReason, string>;

// what `Check status` brought, where the result stays unknown
function describeStatusCheck(outcome: "running" | "no_answer", hasBriefing: boolean): string {
  if (outcome === "no_answer") {
    return "The server did not answer. Try again.";
  }
  return hasBriefing
    ? "The server still reports the refresh as running. You can cancel it and refresh again."
    : "The server still reports the check as running. You can cancel it and check again.";
}

function OfflineBriefingBanner({
  bannerRef,
  hasBriefing,
  asOfLabel,
  hasPriorOnlineFailure,
  isFetchFailure,
  isResultUnknown,
  isCauseSaid = false,
}: {
  bannerRef?: Ref<HTMLDivElement>;
  hasBriefing: boolean;
  asOfLabel: string;
  hasPriorOnlineFailure: boolean;
  isFetchFailure: boolean;
  // nothing is known to have failed; the notice of the run says what is unknown
  isResultUnknown: boolean;
  // a notice says what offline keeps from being read and what helps
  isCauseSaid?: boolean;
}) {
  const message = !hasBriefing
    ? "Offline. Reconnect to check the weather or update the status."
    : isCauseSaid
      ? `Offline${asOfLabel ? `, as of ${asOfLabel}` : ""}.`
      : isResultUnknown
        ? `Offline${asOfLabel ? `, as of ${asOfLabel}` : ""}. Cached GREEN ratings read "was GREEN".`
        : hasPriorOnlineFailure
          ? `Offline${asOfLabel ? `, as of ${asOfLabel}` : ""}. ${
              isFetchFailure
                ? 'The briefing could not be loaded from the server; GREEN ratings of the cached one read "was GREEN" until it is loaded again.'
                : 'Last refresh failed; cached GREEN ratings read "was GREEN" until you reconnect and refresh.'
            }`
          : asOfLabel
            ? `Offline, as of ${asOfLabel}. Showing cached briefing with live device clock.`
            : "Offline. Showing cached briefing with live device clock.";

  return (
    <div
      ref={bannerRef}
      tabIndex={-1}
      role="status"
      className="flex items-center gap-2.5 rounded-xl border border-dashed border-info-border bg-info-bg px-4 py-2.5 text-xs font-semibold text-foreground focus:outline-2 focus:outline-ring"
    >
      <WifiOff className="size-4 shrink-0 text-info-icon" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

function FlightBreadcrumb({
  title,
  isRoute,
  headingRef,
}: {
  title: string;
  isRoute: boolean;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 sm:flex-1">
      <Link
        to="/"
        className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        <span>Flights</span>
      </Link>
      {isRoute ? null : (
        <>
          <span className="hidden text-muted-foreground sm:inline" aria-hidden="true">
            /
          </span>
          <Link
            to="/quick-check"
            className="hidden min-h-11 shrink-0 items-center rounded-lg px-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring sm:inline-flex"
          >
            Quick Check
          </Link>
        </>
      )}
      <h1
        ref={headingRef}
        tabIndex={-1}
        dir="auto"
        className="min-w-0 flex-1 truncate pl-1 text-base font-bold tracking-tight text-foreground focus:outline-none"
      >
        {title}
      </h1>
    </div>
  );
}

export function FlightBriefingPage({ flightId: propFlightId }: FlightBriefingPageProps = {}) {
  const params = useParams({ strict: false });
  const flightId = propFlightId ?? (typeof params.flightId === "string" ? params.flightId : "");
  // remounted per flight, so that no pending request or notice carries over to another one
  return <FlightBriefing key={flightId} flightId={flightId} />;
}

function describeMarkFailure(action: "mark" | "unmark", error: unknown) {
  const [doing, done, verb] =
    action === "mark" ? ["Saving", "saved", "save"] : ["Removing", "removed", "remove"];
  const subject = `${doing.toLowerCase()} your briefing mark`;
  const failure = `Could not ${verb} your briefing mark.`;
  if (isNotSentError(error)) {
    const message = `The app is offline, so your briefing mark was not ${done}.`;
    return { message, isResultUnknown: false };
  }
  if (isTimeoutError(error)) {
    return {
      message: `${doing} your briefing mark took longer than 30 seconds, so the result is unknown. Check whether it was ${done} or try again.`,
      isResultUnknown: true,
    };
  }
  if (isOfflineNetworkFailure(error)) {
    return {
      message: `Connection dropped while ${subject}, so the result is unknown. Check once back online before trying again.`,
      isResultUnknown: true,
    };
  }
  if (isUnanswered(error)) {
    return {
      message: `The server did not answer, so your briefing mark may have been ${done}. Check whether it was ${done} before you try again.`,
      isResultUnknown: true,
    };
  }
  let message = `${failure} Please try again.`;
  const reason = explainErrorCode(error);
  if (isApiErrorStatus(error, 401)) {
    message = `Your session expired, so your briefing mark was not ${done}. Sign in again.`;
  } else if (isGone(error)) {
    message = noLongerExists("This flight", `your briefing mark was not ${done}`);
  } else if (action === "mark" && isApiErrorCode(error, "no_snapshot")) {
    message = "This flight has no briefing to mark yet.";
  } else if (reason) {
    message = `${failure} ${reason}`;
  }
  return { message, isResultUnknown: false };
}

function FlightBriefing({ flightId }: { flightId: string }) {
  const auth = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const deviceNow = useDeviceClock(30_000);
  const flightFailure = useFlightFailureState(flightId);
  useEffect(() => markFlightOpened(flightId), [flightId]);

  const { cooldown, startCooldown, clearCooldown } = useCooldown();
  // why the last refresh request did not get through, and what was known then
  const [failedRequest, setFailedRequest] = useState<{
    message: string;
    known: string;
    canRetry: boolean;
    canCheck: boolean;
  } | null>(null);
  const [followedJobId, setFollowedJobId] = useState<string | null>(null);
  const [dismissedJobId, setDismissedJobId] = useState<string | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const descriptionHeadingId = useId();
  const [markError, setMarkError] = useState<{
    action: "mark" | "unmark";
    message: string;
    // whether the mark may have changed all the same
    isResultUnknown: boolean;
  } | null>(null);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const refreshButtonRef = useRef<HTMLButtonElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const offlineBannerRef = useRef<HTMLDivElement | null>(null);
  const userActionRef = useRef<"refresh" | "retry" | "cancel" | null>(null);
  const failureNoteRef = useRef<HTMLDivElement | null>(null);
  const runNoticeRef = useRef<HTMLDivElement | null>(null);
  // a button of the run notice which goes while it has the focus leaves it to the notice
  const keepFocusInNotice = useCallback((element: HTMLElement | null) => {
    return () => {
      if (element && document.activeElement === element) {
        runNoticeRef.current?.focus();
      }
    };
  }, []);
  const requestNoticeRef = useRef<HTMLDivElement | null>(null);
  const cooldownNoticeRef = useRef<HTMLDivElement | null>(null);
  const followedRunRef = useRef<string | null>(null);
  const wasLeft = useWasLeft();
  const reportLateFailure = useLateFailure();
  const markToastId = `mark:${flightId}`;

  const timeDisplay: TimeDisplay = auth.settings?.time_display ?? "utc";
  const isSessionExpired = auth.status === "session-expired";
  const mutationsBlocked = isOffline || isSessionExpired;

  const flightQuery = useQuery<FlightDetail>({
    queryKey: flightDetailQueryKey(flightId),
    enabled: flightId.length > 0,
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const readNumber = nextReadNumber();
      try {
        const data = unwrapApiResult(
          await inSession(getFlight({ path: { id: flightId }, signal })),
        );
        // of a read which was ended nothing is written
        signal.throwIfAborted();
        const { flight, isCurrent } = receiveFlight(queryClient, data, readNumber);
        // an outdated answer must not end a failure
        if (isCurrent) {
          clearFlightFailure(flightId);
        }
        return flight;
      } catch (error) {
        // of an earlier session nothing is written
        if (error instanceof SessionEndedError) {
          throw error;
        }
        if (!signal.aborted) {
          console.error("failed to load the flight briefing:", error);
        }
        if (!signal.aborted && !isOfflineNetworkFailure(error)) {
          const kind = isApiErrorStatus(error, 404)
            ? "not_found"
            : isApiErrorStatus(error, 401)
              ? "unauthorized"
              : "error";
          recordFlightOnlineFailure(flightId, kind, "Could not load the briefing from the server.");
        } else {
          stopFlightRetrying(flightId);
        }
        throw error;
      }
    },
    retry: (failureCount, error) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return false;
      }
      const status = getApiErrorStatus(error);
      if (status === null || status === 0 || status === 401 || status === 403 || status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });
  const loadError = useLoadError(flightQuery);
  const cruise = useAircraftCruise(Boolean(flightQuery.data?.route));
  // until the page is left, as no later read says it again
  const [replacedCruise, setReplacedCruise] = useState<RouteWarning | null>(null);

  const refreshMutation = useMutation({
    // the name is for a late failure, when the page may hold no flight
    mutationFn: async (_name: string) => requestRefresh(flightId, queryClient),
    onMutate: () => {
      closeErrorToast(refreshToastId(flightId));
      clearCooldown();
      setFollowedJobId(null);
      setFailedRequest(null);
      // a run which appears while the request is pending ends its notice too
      return { known: knownState };
    },
    onSuccess: ({ flight: accepted, already_running: alreadyRunning }) => {
      setFollowedJobId(alreadyRunning ? (accepted.briefing_job?.id ?? null) : null);
      setReplacedCruise((current) => findReplaced(accepted.route) ?? current);
    },
    onError: (error, name, context) => {
      const describe = () => lateRefreshFailureMessage(error, name);
      if (reportLateFailure(refreshToastId(flightId), error, describe)) {
        return;
      }
      if (error instanceof ApiRequestError && error.code === "refresh_cooldown") {
        startCooldown(error.retryAfterSeconds);
      } else if (!isNotSentError(error) && !isApiErrorStatus(error, 401)) {
        // offline and signed out have their own banners; a sent request may have started a check
        const known = context?.known ?? knownState;
        setFailedRequest({
          message: refreshFailureMessage(error),
          known,
          canRetry: canRetryRefresh(error),
          canCheck: canCheckAgain(error),
        });
      }
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async ({ jobId }: { jobId: string; name: string }) =>
      cancelBriefingRun(flightId, jobId, queryClient),
    onMutate: () => closeErrorToast(cancelToastId(flightId)),
    onError: (error, { name }) => {
      console.error("failed to cancel the weather check:", error);
      // on the page, the session banner says a 401
      const isSaidByBanner = isApiErrorStatus(error, 401) && !wasLeft.current;
      if (!isSaidByBanner && !(error instanceof SessionEndedError)) {
        showErrorToast(cancelToastId(flightId), cancelFailureMessage(error, name));
      }
      // nothing is pending anymore which could move the focus later
      userActionRef.current = null;
      if (!isNothingToRead(error)) {
        void queryClient.invalidateQueries({ queryKey: flightDetailQueryKey(flightId) });
      }
    },
  });

  const showMarkError = (action: "mark" | "unmark", name: string, error: unknown) => {
    const { message, isResultUnknown } = describeMarkFailure(action, error);
    // shown once: here, or as a message when the page was left
    if (wasLeft.current) {
      reportLateFailure(markToastId, error, () => `${isolate(name)}: ${message}`);
    } else {
      setMarkError({ action, message, isResultUnknown });
    }
    // offline there is nothing to read
    const isReadDue = isResultUnknown && !isOfflineNetworkFailure(error);
    const isOutdated = (["no_snapshot", "snapshot_not_found"] as const).some((code) =>
      isApiErrorCode(error, code),
    );
    if (isReadDue || isOutdated || isGone(error)) {
      void queryClient.refetchQueries({ queryKey: flightDetailQueryKey(flightId) });
    }
  };
  const startMark = () => {
    closeErrorToast(markToastId);
    setMarkError(null);
    return { readNumber: nextReadNumber() };
  };

  const markMutation = useMutation({
    mutationFn: async ({ snapshotId }: { snapshotId: string; name: string }) =>
      unwrapApiResult(
        await inSession(
          markFlightBriefed({ path: { id: flightId }, body: { snapshot_id: snapshotId } }),
        ),
      ),
    onMutate: startMark,
    onSuccess: (updated, _variables, { readNumber }) => {
      setMarkError(null);
      return storeSavedFlight(queryClient, updated, readNumber);
    },
    onError: (error, { name }) => {
      if (error instanceof SessionEndedError) {
        return;
      }
      console.error("failed to save the briefing mark:", error);
      showMarkError("mark", name, error);
    },
  });

  const unmarkMutation = useMutation({
    mutationFn: async (_name: string) =>
      unwrapApiResult(await inSession(unmarkFlightBriefed({ path: { id: flightId } }))),
    onMutate: startMark,
    onSuccess: (updated, _variables, { readNumber }) => {
      setMarkError(null);
      return storeSavedFlight(queryClient, updated, readNumber);
    },
    onError: (error, name) => {
      if (error instanceof SessionEndedError) {
        return;
      }
      console.error("failed to clear the briefing mark:", error);
      showMarkError("unmark", name, error);
    },
  });

  const deleteMutation = useMutation({
    // the name is for a late failure, when the page may hold no flight
    mutationFn: async (_name: string) => {
      const result = await inSession(deleteFlight({ path: { id: flightId } }));
      if (result.error !== undefined || !result.response?.ok) {
        unwrapApiResult(result);
      }
    },
    onMutate: () => closeErrorToast(deleteFlightToastId(flightId)),
    onSuccess: () => {
      setDeleteDialogOpen(false);
      const listPath = flightQuery.data?.route ? "/" : "/quick-check";
      forgetFlight(flightId, queryClient);
      if (!wasLeft.current) {
        void navigate({ to: listPath });
      }
    },
    onError: (error, name) => {
      if (error instanceof SessionEndedError) {
        setDeleteDialogOpen(false);
        return;
      }
      console.error("failed to delete the flight:", error);
      const isDeleted = isApiErrorStatus(error, 404);
      if (isDeleted) {
        removeFromLists(flightId, queryClient);
        // the page may be left without closing the dialog, which forgets the flight
        void queryClient.invalidateQueries({ queryKey: flightDetailQueryKey(flightId) });
      }
      if (isDeleted || isUnanswered(error)) {
        readFlightLists(queryClient);
      }
      reportLateFailure(deleteFlightToastId(flightId), error, () =>
        lateDeleteFailureMessage(error, name),
      );
      if (wasLeft.current && isDeleted) {
        forgetFlight(flightId, queryClient);
      }
    },
  });

  const deleteError =
    deleteMutation.isError && !(deleteMutation.error instanceof SessionEndedError)
      ? deleteFailureMessage(deleteMutation.error)
      : null;

  const run = useBriefingRun(flightId, flightQuery.data);
  // without a briefing which a change of the flight has removed, also in cached data
  const shownFlight = flightQuery.data && withoutReplaced(flightQuery.data);
  // changed elsewhere, and not read since
  const isUnread = shownFlight !== flightQuery.data;
  const job = run.job;
  // a new run or another briefing ends the notice of a failed request
  const knownState = `${job?.id}/${run.report?.snapshotId}`;
  const requestFailure = failedRequest?.known === knownState ? failedRequest.message : null;
  const isRunActive = isActiveRun(job);
  const isSlowRun = useIsSlowRun(job);

  const baseTrust = resolveFlightTrust({
    report: run.report,
    isInDoubt: run.doubt !== null,
    flightId,
    snapshot: shownFlight?.latest_snapshot ?? null,
    nowMs: deviceNow.getTime(),
    isOffline,
    isSessionExpired,
    timeDisplay,
    failureState: flightFailure,
  });

  // a failed, offline or replaced read and a refresh have their own messages
  const isProfileCheckSlow = useSlowPendingNotice(
    baseTrust.isReadDue &&
      baseTrust.isForcedByProfilesOnly &&
      baseTrust.changedProfiles.length === 0 &&
      !isOffline &&
      !isRunActive &&
      !refreshMutation.isPending,
    PROFILE_CHECK_NOTICE_MS,
  );
  const unknownReason = resultUnknownReason(run, baseTrust);
  const isUnknown = unknownReason !== null;
  const isLimitOnly =
    baseTrust.isTimeoutFailure && !(run.report && isUnconfirmedFailure(run.report));
  const isCoolingDown = cooldown !== null;
  const pausedNotice =
    run.paused === "offline"
      ? "The app checks the status after you reconnect."
      : run.paused === "signed_out"
        ? "The app checks the status after you sign in again."
        : null;

  const markPendingAction = markMutation.isPending
    ? "mark"
    : unmarkMutation.isPending
      ? "unmark"
      : null;
  const isMarkSlow = useSlowPendingNotice(markPendingAction !== null);
  const queryErrorIs404 = flightQuery.isError && isApiErrorStatus(flightQuery.error, 404);
  const isRefreshRetrying =
    !isOffline && (baseTrust.isRetrying || refreshMutation.isPending || flightQuery.isRefetching);

  const currentSnapshotId = shownFlight?.latest_snapshot?.id ?? null;
  const isCurrentMarkedForLatest = Boolean(
    currentSnapshotId && shownFlight?.briefed_snapshot_id === currentSnapshotId,
  );
  // a new briefing alone does not remove a mark
  const markErrorResolved = Boolean(
    markError?.isResultUnknown &&
      (markError.action === "mark"
        ? isCurrentMarkedForLatest
        : flightQuery.data && !flightQuery.data.briefed_snapshot_id),
  );

  const handleManualRefresh = () => {
    userActionRef.current = "refresh";
    refreshMutation.mutate(formatFlightTitle(flightQuery.data ?? {}));
  };

  const handleRetryRefresh = () => {
    userActionRef.current = "retry";
    if (baseTrust.failureSource === "refresh") {
      refreshMutation.mutate(formatFlightTitle(flightQuery.data ?? {}));
    } else {
      markFlightRetrying(flightId);
      void flightQuery.refetch({ cancelRefetch: true });
    }
  };

  const handleCancel = () => {
    if (job) {
      userActionRef.current = "cancel";
      cancelMutation.mutate({ jobId: job.id, name: formatFlightTitle(flightQuery.data ?? {}) });
    }
  };

  const isRunPending = refreshMutation.isPending || (isRunActive && !isUnknown);
  const isSpinning = isRunPending && !run.paused;
  const isRefreshBlocked =
    mutationsBlocked ||
    refreshMutation.isPending ||
    isRunActive ||
    isCoolingDown ||
    baseTrust.isOutdated;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the run's end moves focus too
  useEffect(() => {
    const action = userActionRef.current;
    if (!action) {
      return;
    }

    if (isRunPending) {
      focusAlertIfSafe(runNoticeRef.current);
      return;
    }

    if (flightQuery.isRefetching) {
      focusAlertIfSafe(errorBannerRef.current);
      return;
    }

    userActionRef.current = null;

    if (cooldownNoticeRef.current) {
      focusAlertIfSafe(cooldownNoticeRef.current);
      return;
    }

    if (baseTrust.bannerMode === "refresh_failed" || requestFailure) {
      focusAlertIfSafe(requestNoticeRef.current ?? errorBannerRef.current ?? runNoticeRef.current);
      return;
    }

    if (baseTrust.bannerMode === "offline") {
      focusAlertIfSafe(offlineBannerRef.current);
      return;
    }

    if (runNoticeRef.current) {
      focusAlertIfSafe(runNoticeRef.current);
      return;
    }

    if (failureNoteRef.current) {
      focusAlertIfSafe(failureNoteRef.current);
      return;
    }

    if (refreshButtonRef.current && !refreshButtonRef.current.disabled) {
      focusAlertIfSafe(refreshButtonRef.current);
    } else {
      focusAlertIfSafe(headingRef.current);
    }
  }, [
    isRunPending,
    flightQuery.isRefetching,
    baseTrust.bannerMode,
    requestFailure,
    job?.state,
    isCoolingDown,
  ]);

  // announces the end of a run which this page saw running, once its briefing is shown
  const isNewBriefingShown = currentSnapshotId !== null && !baseTrust.isOutdated;
  useEffect(() => {
    if (job && isActiveRun(job)) {
      followedRunRef.current = job.id;
    } else if (
      job?.state === "succeeded" &&
      followedRunRef.current === job.id &&
      isNewBriefingShown
    ) {
      followedRunRef.current = null;
      // no success for a first or edited check which brought nothing
      toast.add(
        job.trigger !== "refresh" && isWithoutWeather(job)
          ? { title: NO_WEATHER_TITLE }
          : { title: "Weather check finished", type: "success" },
      );
    }
  }, [job, isNewBriefingShown]);

  const isNotFound = queryErrorIs404 || baseTrust.bannerMode === "not_found";
  const isUnavailable = !flightQuery.data && (loadError !== null || isOffline);
  let pageTitle = shownFlight ? formatFlightTitle(shownFlight) : null;
  if (isNotFound) {
    pageTitle = "Flight not found";
  } else if (isUnavailable) {
    pageTitle = "Briefing unavailable";
  }
  useDocumentTitle(pageTitle);

  // a delete and an edit keep their dialog, with its message or text, until it is closed
  const isDialogKept = isEditing || (deleteDialogOpen && !deleteMutation.isIdle);
  if (!isDialogKept && isNotFound) {
    return (
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-6 text-card-foreground shadow-card">
          <div className="flex items-center gap-2 text-foreground">
            <AlertCircle className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <h1 className="text-xl font-bold tracking-tight">Flight not found</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            This flight or quick check does not exist or has been deleted.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Link
              to="/"
              className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
            >
              Back to Flights
            </Link>
            <Link
              to="/quick-check"
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
            >
              New quick check
            </Link>
          </div>
        </section>
        <NotCheckedCard items={DEFAULT_LATER_NOT_CHECKED} timeDisplay={timeDisplay} />
      </div>
    );
  }

  // the failure of an expired session is over once a new one reads the flight
  const isReadingAgain = isReadAgain(loadError, !isSessionExpired && flightQuery.isFetching);
  if (!flightQuery.data && !isReadingAgain && (loadError !== null || isOffline)) {
    const loadFailure = describeLoadFailure(
      loadError,
      "the briefing from the server",
      isSessionExpired,
    );
    const errorMessage = isOffline ? "Offline. Reconnect to load this briefing." : loadFailure.text;
    const failureNotChecked: AppNotCheckedItem[] = [
      {
        scope: "Briefing",
        item: "All automated checks unavailable due to fetch error",
        reason: "missing",
        detail: errorMessage,
      },
      ...DEFAULT_LATER_NOT_CHECKED,
    ];

    return (
      <div className="flex flex-col gap-4">
        <section
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-card p-5 text-card-foreground shadow-card"
        >
          <div className="flex items-center gap-2 text-destructive">
            {isOffline ? (
              <WifiOff className="size-5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="size-5 shrink-0" aria-hidden="true" />
            )}
            <h1 className="text-lg font-bold tracking-tight">Briefing unavailable</h1>
          </div>
          <p className="text-sm text-muted-foreground">{errorMessage}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {loadFailure.canRetry ? (
              <RetryButton
                variant="default"
                isRetrying={flightQuery.isFetching}
                onClick={() => void flightQuery.refetch()}
                className="px-4 font-semibold"
              />
            ) : null}
            <Link
              to="/"
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
            >
              Back to Flights
            </Link>
          </div>
        </section>

        <NotCheckedCard items={failureNotChecked} timeDisplay={timeDisplay} />
        <BeforeYouGoCard
          officialBriefingUrl={auth.settings?.official_briefing_url}
          deviceNow={deviceNow}
          isOffline={isOffline}
          isSessionExpired={isSessionExpired}
        />
      </div>
    );
  }

  if (flightQuery.isPending && !flightQuery.data) {
    return (
      <div className="flex flex-col gap-4">
        <BriefingSkeleton />
        <NotCheckedCard items={DEFAULT_LATER_NOT_CHECKED} timeDisplay={timeDisplay} />
      </div>
    );
  }

  const flight = shownFlight;
  if (!flight) {
    return (
      <div className="flex flex-col gap-4">
        <BriefingSkeleton />
        <NotCheckedCard items={DEFAULT_LATER_NOT_CHECKED} timeDisplay={timeDisplay} />
      </div>
    );
  }

  const flightTitle = formatFlightTitle(flight);
  const etdDateTimeLabel = tryFormatAviationDateTime(flight.etd_utc, timeDisplay);
  const beforeMin =
    flight.etd_before_min ?? auth.settings?.etd_before_min_default ?? DEFAULT_BEFORE_MIN;
  const afterMin =
    flight.etd_after_min ?? auth.settings?.etd_after_min_default ?? DEFAULT_AFTER_MIN;
  const windowLabel = tryFormatWindow(flight.etd_utc, beforeMin, afterMin, timeDisplay);
  const snapshot = flight.latest_snapshot ?? null;

  const canCancel = !mutationsBlocked && !cancelMutation.isPending;
  const cancelButton = (
    <Button
      type="button"
      variant="outline"
      disabled={!canCancel}
      onClick={handleCancel}
      className="min-h-11 bg-background px-4 font-semibold text-foreground"
    >
      {cancelMutation.isPending ? "Canceling..." : "Cancel"}
    </Button>
  );
  const isCheckingStatus = run.statusCheck === "pending";
  const checkStatus = async () => {
    // a final result takes the button away, so the focus moves on as after a refresh
    userActionRef.current = "refresh";
    const isAnswered = await resumeBriefingRun(flightId);
    if (isAnswered !== null && userActionRef.current === "refresh") {
      userActionRef.current = null;
    }
  };
  const checkStatusButton = (
    <Button
      ref={keepFocusInNotice}
      type="button"
      disabled={mutationsBlocked || isCheckingStatus}
      // disabled by its own request, it keeps the focus
      focusableWhenDisabled={isCheckingStatus}
      onClick={() => void checkStatus()}
      className="min-h-11 px-4 font-semibold aria-disabled:opacity-50"
    >
      {isCheckingStatus ? "Checking..." : "Check status"}
    </Button>
  );
  // present before it has something to say, so that screen readers announce it
  const statusCheckResult = isUnknown ? (
    <p role="status" className="text-xs font-semibold text-foreground empty:-mt-3">
      {run.statusCheck && run.statusCheck !== "pending"
        ? describeStatusCheck(run.statusCheck, Boolean(flight.latest_snapshot))
        : null}
    </p>
  ) : null;
  const loadButton = (
    <RetryButton
      variant="default"
      label="Load again"
      pendingLabel="Loading..."
      isRetrying={flightQuery.isFetching}
      disabled={mutationsBlocked}
      onClick={() => void flightQuery.refetch()}
      className="px-4 font-semibold"
    />
  );
  // a recorded failure counts as a failed read, as in the list
  const readState = {
    isLoading: flightQuery.isFetching,
    hasFailed: flightQuery.isError || flightFailure?.kind === "error",
    isOffline,
    isSessionExpired,
  };
  // a failed read while online is an error; offline and an expired session have their own banners
  const isOnlineReadFailure = !readState.isLoading && readState.hasFailed && !mutationsBlocked;
  const followingNotice =
    isRunActive && job && followedJobId === job.id ? "A check is already running." : null;
  // a failed read and a refused refresh are two causes, each with its own notice
  const isFetchFailure = baseTrust.failureSource === "fetch";
  const isReadFailed = baseTrust.bannerMode === "refresh_failed" && isFetchFailure;
  // trying again does not help a refused account
  const isRefused = isApiErrorCode(loadError, "account_not_allowed");
  const reviewAircraft = () =>
    void navigate({
      to: "/profiles",
      search: { review: flight.registration_id ?? REVIEW_ANY },
    });
  // the request's own notice shows unless a banner says more; the offline banner does not say what
  // became of a request
  const isRequestNoticeShown =
    requestFailure !== null &&
    (baseTrust.bannerMode === "none" || baseTrust.bannerMode === "offline" || isReadFailed);
  const refusal = requestFailure !== RUN_FAILED_MESSAGE ? requestFailure : null;
  const isAerodromeMissing = isAerodromeGone(job);
  const goneRefusal = isAerodromeMissing ? goneAerodromeMessage(flight.target_aerodrome) : null;
  const bannerRefusal = isReadFailed ? null : (refusal ?? goneRefusal);
  // from the end of the departure window no check can be run for this departure
  const isAfterWindow =
    serverNowMs(deviceNow.getTime()) >= windowEndMs(flight, auth.settings?.etd_after_min_default);
  const canRetryRequest =
    !isAfterWindow && (requestFailure === null || Boolean(failedRequest?.canRetry));
  const canRefresh = canRetryRequest && !isAerodromeMissing;
  const canCheck = !isAfterWindow && (requestFailure === null || Boolean(failedRequest?.canCheck));
  // the seconds stay outside the live region, so that they are not read out one by one
  const cooldownNotice = cooldown ? (
    <RunNotice
      ref={cooldownNoticeRef}
      tone="info"
      title="The weather was just checked."
      detail={`Refresh is possible again in ${cooldown.secondsLeft} s.`}
    />
  ) : null;

  const headerActions = (
    <div className="flex items-center gap-1.5">
      {isAfterWindow ? null : (
        <RefreshButton
          buttonRef={refreshButtonRef}
          busy={isSpinning}
          disabled={isRefreshBlocked}
          onClick={handleManualRefresh}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        disabled={mutationsBlocked}
        onClick={() => setIsEditing(true)}
        aria-label={`Edit ${flightTitle}`}
        className="min-h-11 min-w-11 gap-1 px-2.5 text-xs font-semibold"
      >
        <Pencil className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">Edit</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        disabled={mutationsBlocked}
        onClick={() => setDeleteDialogOpen(true)}
        aria-label={`Delete ${flightTitle}`}
        className="min-h-11 min-w-11 gap-1 px-2.5 text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">Delete</span>
      </Button>
    </div>
  );
  const windowNotice = isAfterWindow ? (
    <RunNotice
      tone="info"
      title={WINDOW_ENDED_ADVICE}
      actions={
        <Button
          type="button"
          disabled={mutationsBlocked}
          onClick={() => setIsEditing(true)}
          className="min-h-11 px-4 font-semibold"
        >
          Edit
        </Button>
      }
    />
  ) : null;
  const dialogs = (
    // keyed, so that a draft survives the change of the page when the first briefing arrives
    <Fragment key="dialogs">
      <DeleteFlightDialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          setDeleteDialogOpen(open);
          if (!open) {
            // only now: the page of a forgotten flight would take the message away
            if (isApiErrorStatus(deleteMutation.error, 404)) {
              forgetFlight(flightId, queryClient);
              void navigate({ to: flight.route ? "/" : "/quick-check" });
            }
            deleteMutation.reset();
          }
        }}
        flightLabel={flightTitle}
        isRoute={Boolean(flight.route)}
        isPending={deleteMutation.isPending}
        errorMessage={deleteError}
        isAlreadyDeleted={isApiErrorStatus(deleteMutation.error, 404)}
        isSessionExpired={isSessionExpired}
        onConfirm={() => deleteMutation.mutate(flightTitle)}
      />
      <EditFlightDialog
        open={isEditing}
        onClose={() => setIsEditing(false)}
        flight={flight}
        blockedReason={
          isSessionExpired ? "Sign in again to save." : isOffline ? "Reconnect to save." : null
        }
        focusAfterBriefing={() => runNoticeRef.current}
        onBriefingChange={(answer) => {
          setReplacedCruise((current) => findReplaced(answer.route) ?? current);
          // what was said about the replaced briefing and its refresh is over
          clearCooldown();
          setMarkError(null);
          setFailedRequest(null);
          userActionRef.current = "refresh";
        }}
      />
    </Fragment>
  );
  const cruiseOptions = cruise.of(flight.registration_id).options;
  const replacedNote = replacedCruise && describeWarning(replacedCruise);
  const cruiseNotes = flight.route ? (
    <>
      <div role="status" className="empty:-mt-4">
        {replacedNote ? (
          <RouteNote
            title={replacedNote.title}
            text={`${replacedNote.text} You can change them in Edit flight.`}
          />
        ) : null}
      </div>
      {describeCruiseNotes(flight.route).map((note) => (
        <RouteNote key={`${note.title}:${note.text}`} {...note} />
      ))}
    </>
  ) : null;
  const descriptionCard = flight.description ? (
    <section
      aria-labelledby={descriptionHeadingId}
      className="flex flex-col gap-1 rounded-xl border border-border-soft bg-card px-4 py-3 shadow-card"
    >
      <h2
        id={descriptionHeadingId}
        className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase"
      >
        Your description
      </h2>
      <p dir="auto" className="font-semibold wrap-anywhere text-foreground">
        {flightTitle}
      </p>
      <p dir="auto" className="text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
        {flight.description}
      </p>
    </section>
  ) : null;
  const nowMs = serverNowMs(deviceNow.getTime());

  if (!snapshot) {
    const seedStatus = resolveSeedStatus(
      auth.seed.status,
      auth.seed.validFrom,
      auth.seed.validTo,
      new Date(latestNowMs(deviceNow.getTime())),
    );
    const isStarting = refreshMutation.isPending;
    const isAwaitingRead = baseTrust.isOutdated || job?.state === "succeeded" || (isUnread && !job);
    const notice = isStarting
      ? { title: "Checking weather", detail: "Starting the check." }
      : isAwaitingRead
        ? loadingNotice(job, isUnread, readState)
        : firstRunNotice(job, unknownReason, isSlowRun, flight.target_aerodrome, isUnread);
    const runAction = (
      <Button
        type="button"
        disabled={mutationsBlocked || refreshMutation.isPending || isCoolingDown}
        onClick={handleManualRefresh}
        className="min-h-11 px-4 font-semibold"
      >
        {(job?.state === "canceled" && job.trigger !== "edit") ||
        !job ||
        isAerodromeGone(job) ||
        (failedRequest?.canCheck && !failedRequest.canRetry)
          ? "Check weather"
          : "Try again"}
      </Button>
    );
    const aerodrome = flight.target_aerodrome ?? "the aerodrome";
    const notCheckedWithoutSnapshot: AppNotCheckedItem[] = [
      ...(flight.route
        ? routeNotCheckedBefore(flight.route, isRunActive)
        : [
            ["Weather", `Weather at ${aerodrome} against your minima`],
            ["Wind", `Crosswind, tailwind, surface wind and gust spread at ${aerodrome}`],
            ["Daylight", `Daylight at ${aerodrome}`],
          ].map(([scope, item]) => ({
            scope,
            item,
            reason: isRunActive ? ("not_yet_available" as const) : ("missing" as const),
            detail: "No briefing yet",
          }))),
      ...(seedStatus === "ok"
        ? []
        : [
            {
              scope: "Reference",
              item: "Aerodrome and runway reference data",
              reason: seedStatus === "expired" ? ("stale" as const) : ("missing" as const),
              detail: seedStatusBadgeLabel(seedStatus) ?? undefined,
            },
          ]),
      ...(flight.route ? [ROUTE_WEATHER_NOT_CHECKED] : []),
      ...DEFAULT_LATER_NOT_CHECKED,
    ];

    // whether the page waits for a read, for which the run notice speaks alone
    const awaitsRead = isUnread || isAwaitingRead;
    const isLoadError = awaitsRead && isOnlineReadFailure;
    // the notice of a run which is active or has failed does not say by itself that the read did
    const unreadFailure =
      isUnread && !isAwaitingRead && !readState.isLoading && readState.hasFailed
        ? "The flight could not be loaded."
        : null;
    const isFailure = isFailedRun(job) && (job?.trigger === "edit" || isUnread);
    const isProblem = (isRunActive && isUnknown) || isFailure || isLoadError;
    const isChangeRun = job?.trigger === "edit" && isRunActive;
    let tone: "plain" | "info" | "error" = "plain";
    if (!isStarting && isProblem) {
      tone = "error";
    } else if (!isStarting && isChangeRun) {
      tone = "info";
    }
    let actions = null;
    if (isAwaitingRead) {
      actions = loadButton;
    } else if (isRunActive) {
      actions = (
        <>
          {isUnknown ? checkStatusButton : null}
          {isSlowRun && !isUnknown && !isStarting ? <ActivityLink ref={keepFocusInNotice} /> : null}
          {cancelButton}
        </>
      );
    } else if (canCheck) {
      actions = runAction;
    }

    return (
      // the same root as with a briefing, so that an open dialog keeps its draft
      <ExpiryMarkContext.Provider value>
        <div className="flex flex-col gap-4">
          <header
            data-slot="flight-header"
            className="sticky top-14 z-20 flex flex-col gap-2 rounded-xl border border-border-soft bg-card/95 px-3.5 py-2.5 shadow-card backdrop-blur-xs sm:flex-row sm:items-center sm:justify-between md:top-0"
          >
            <FlightBreadcrumb
              title={flightTitle}
              isRoute={Boolean(flight.route)}
              headingRef={headingRef}
            />

            <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
              <span className="font-mono text-xs font-semibold text-muted-foreground">
                {`ETD ${tryFormatAviationTime(flight.etd_utc, timeDisplay)}`}
              </span>
              {headerActions}
            </div>
          </header>

          {windowNotice}

          {isReadFailed && !isRunActive && !isStarting && !awaitsRead ? (
            <RunNotice
              ref={errorBannerRef}
              role="alert"
              tone="error"
              title="Could not load the flight."
              detail={isRefused ? explainErrorCode(loadError) : "Try again in a moment."}
              actions={
                isRefused ? undefined : (
                  <RetryButton
                    isRetrying={isRefreshRetrying}
                    onClick={handleRetryRefresh}
                    className="bg-background px-4 font-semibold text-foreground"
                  />
                )
              }
            />
          ) : null}

          {isRequestNoticeShown && !isRunActive && !isStarting ? (
            <RunNotice
              ref={requestNoticeRef}
              role="alert"
              tone="error"
              title="Could not start the check."
              detail={refusal ?? "Try again in a moment."}
            />
          ) : null}

          {baseTrust.bannerMode === "offline" ? (
            <OfflineBriefingBanner
              bannerRef={offlineBannerRef}
              hasBriefing={false}
              asOfLabel={baseTrust.asOfLabel}
              hasPriorOnlineFailure={baseTrust.hasPriorOnlineFailure}
              isFetchFailure={isFetchFailure}
              isResultUnknown={isLimitOnly}
            />
          ) : null}

          {cooldownNotice}

          <RunNotice
            ref={runNoticeRef}
            title={notice.title}
            detail={[
              followingNotice,
              notice.detail,
              isUnread ? UNREAD_DETAILS : null,
              unreadFailure,
              pausedNotice,
            ]
              .filter(Boolean)
              .join(" ")}
            tone={tone}
            role={(isFailedRun(job) || isLoadError) && !isStarting ? "alert" : "status"}
            busy={
              isStarting ||
              (isAwaitingRead && readState.isLoading) ||
              (isRunActive && !isUnknown && !run.paused)
            }
            actions={
              // the way to read the flight again stays next to what the run offers
              isUnread && !isAwaitingRead ? (
                <>
                  {actions}
                  {loadButton}
                </>
              ) : (
                actions
              )
            }
          >
            {isRunActive && job ? <StationProgress key={job.id} progress={job.progress} /> : null}
            {statusCheckResult}
            <p className="font-mono text-xs text-muted-foreground">
              {`ETD ${etdDateTimeLabel}${windowLabel ? ` · Window ${windowLabel}` : ""}`}
            </p>
          </RunNotice>

          {cruiseNotes}

          {descriptionCard}

          {flight.route ? (
            <RouteLegs
              cruiseOptions={cruiseOptions}
              route={isUnread ? withoutRouteTimes(flight.route) : flight.route}
              timeDisplay={timeDisplay}
              etdUtc={flight.etd_utc}
              noTimes={
                isUnread ? UNREAD_TIMES : flight.registration_id ? undefined : NO_AIRCRAFT_TIMES
              }
            />
          ) : null}

          <NotCheckedCard
            items={notCheckedWithoutSnapshot}
            timeDisplay={timeDisplay}
            nowMs={nowMs}
            etdUtc={flight.etd_utc}
          />
          <BeforeYouGoCard
            officialBriefingUrl={auth.settings?.official_briefing_url}
            deviceNow={deviceNow}
            isOffline={isOffline}
            isSessionExpired={isSessionExpired}
          />

          {dialogs}
        </div>
      </ExpiryMarkContext.Provider>
    );
  }

  const stuckRead = describeStuckRead(readState);
  // a failed read of the awaited briefing is told by its notice alone
  const isRefetchBannerShown =
    baseTrust.bannerMode === "refresh_failed" &&
    !isRunActive &&
    !(baseTrust.isOutdated && isFetchFailure);
  // the age of the data is named once, by a banner where one does; a clock behind the server has
  // its own notice
  const isAgeNamed =
    isRefetchBannerShown || (baseTrust.bannerMode === "offline" && baseTrust.asOfLabel !== "");
  const age = tryFormatDataAge(snapshot.oldest_input_at ?? snapshot.created_at, deviceNow);
  const unnamedAge =
    stuckRead && !isAgeNamed && age && age !== "device clock behind server"
      ? `It shows data from ${age}.`
      : null;
  // after an unconfirmed failed refresh or a failed read neither an answer nor the end of the run
  // brings GREEN back
  const untilRecovery = `GREEN ratings read "was GREEN" until ${describeRecovery(isFetchFailure)}.`;
  const unknownNotice =
    isRunActive && !refreshMutation.isPending && unknownReason
      ? `${UNKNOWN_REFRESH[unknownReason]} ${isLimitOnly ? STALE_UNTIL[unknownReason] : untilRecovery}`
      : null;
  const staleSentence = !baseTrust.hasPriorOnlineFailure
    ? null
    : isLimitOnly
      ? // while the app still asks; without a doubt of the poller the trust found the end passed
        STALE_UNTIL[run.doubt ?? "overdue"]
      : untilRecovery;

  const isClockBehind = baseTrust.isClockBehind;
  const forceStale = baseTrust.forceStale;
  // While the flight may not be GREEN, no TAF trend stays GREEN, and on a route no line and no block.
  // A forced flight ends the other GREENs by itself.
  const findings = baseTrust.canShowGreen
    ? snapshot.findings
    : snapshot.aerodromes && !forceStale
      ? endGreens(snapshot.findings)
      : endTrendGreens(snapshot.findings);
  const checkFindings = findings.filter((finding) => finding.kind === "check");
  const isCheckedInTime = snapshot.checked_in_time;
  const evaluatedFindings = checkFindings.map((finding) => ({
    finding,
    effective: resolveEffectiveFindingRating(finding, deviceNow, forceStale, isCheckedInTime),
  }));
  const effectiveDirection = resolveEffectiveAutoDirection(
    { ...snapshot, findings },
    deviceNow,
    baseTrust,
  );
  const hasExceedsRed = checkFindings.some((finding) => finding.exceeds_red);
  const sortedChecks = sortFindingsForDisplay(
    checkFindings,
    deviceNow,
    forceStale,
    isCheckedInTime,
  );
  // of the findings as the server sent them, whatever has since ended a GREEN
  const weatherEnd = earliestWeatherEnd(snapshot.findings);
  const isDataExpired = weatherEnd !== null && latestNowMs(deviceNow.getTime()) >= weatherEnd.ms;
  const inputsSummary = isDataExpired
    ? snapshot.inputs_status.summary.replace(ALL_CURRENT, "")
    : snapshot.inputs_status.summary;
  // only a passed end makes data old: other causes of a stale GREEN have their own notices
  const isWeatherStale = snapshot.findings.some(
    (finding) =>
      finding.kind === "check" &&
      finding.stale_at &&
      resolveEffectiveFindingRating(finding, deviceNow).isStale,
  );
  const decisiveFinding = sortedChecks[0] ?? null;

  const hasUnverifiedRef = snapshot.references.some((ref) => ref.unverified);
  const seedRef =
    snapshot.references.find((ref) => ref.kind === "reference") ??
    snapshot.references.find((ref) => Boolean(ref.edition));
  const seedEdition = seedRef?.edition ?? readString(snapshot.computed, "seed_edition") ?? null;
  const seedValidFrom =
    seedRef?.valid_from ?? readString(snapshot.computed, "seed_valid_from") ?? null;
  const seedValidTo = seedRef?.valid_to ?? readString(snapshot.computed, "seed_valid_to") ?? null;

  const etdDate = new Date(flight.etd_utc);
  const seedStatusForFlight = seedEdition
    ? resolveSeedStatus(
        undefined,
        seedValidFrom,
        seedValidTo,
        Number.isNaN(etdDate.getTime()) ? serverNow(deviceNow) : etdDate,
      )
    : null;
  const seedStatusBadge = seedStatusForFlight ? seedStatusBadgeLabel(seedStatusForFlight) : null;
  const fetchAgeLabel = tryFormatFetchAge(snapshot.oldest_input_at, deviceNow);

  const targetIcao = flight.target_aerodrome ?? sortedChecks[0]?.subject ?? "";
  const aerodromeName = readString(snapshot.flight_params, "target_aerodrome_name") ?? null;
  const aerodromeFindings = targetIcao
    ? findings.filter((finding) => finding.subject === targetIcao)
    : findings;
  const displayedBlockFindings = aerodromeFindings.length > 0 ? aerodromeFindings : findings;

  const routeViews = snapshot.aerodromes
    ? toRouteAerodromeViews(
        snapshot.aerodromes,
        findings,
        deviceNow,
        forceStale,
        timeDisplay,
        flight.etd_utc,
        isCheckedInTime,
      )
    : null;
  // none may disappear, also one of a role which has no block here
  const otherFindings = routeViews
    ? findings.filter(
        (finding) =>
          finding.note_id !== LATEST_REPORT_NOTE_ID &&
          !routeViews.some(
            (view) => view.direction && view.aerodrome.role === finding.subject_role,
          ),
      )
    : [];
  const aerodromeNames = new Map(
    (snapshot.aerodromes ?? [{ subject: targetIcao, name: aerodromeName }]).flatMap(
      ({ subject, name }) => (name ? [[subject, name] as const] : []),
    ),
  );
  const carriedLines = describeCarriedOver(snapshot.inputs, timeDisplay, flight.etd_utc);
  const hasMarkChanges = flight.change_since_mark.length > 0;
  // without a mark there is nothing since which something changed
  const changeTitle =
    hasMarkChanges || flight.briefed_at ? "Change since your mark" : "Latest refresh";
  const latestReports = (
    <LatestReportsCard
      findings={findings}
      aerodromeNames={aerodromeNames}
      aerodromes={snapshot.aerodromes ?? undefined}
      nowMs={nowMs}
      timeDisplay={timeDisplay}
    />
  );
  const summaryReason = routeViews
    ? describeDeciding(
        snapshot.deciding,
        sortedChecks,
        snapshot.aerodromes?.find(({ role }) => role === snapshot.deciding?.role)?.rating,
      )
    : (decisiveFinding?.reason ?? null);

  const reportedNotChecked =
    snapshot.not_checked.length > 0 ? snapshot.not_checked : DEFAULT_LATER_NOT_CHECKED;
  const notCheckedItems = snapshot.aerodromes
    ? toRouteNotChecked(reportedNotChecked, snapshot.aerodromes)
    : reportedNotChecked;
  const isMarkedForLatest = Boolean(
    flight.briefed_snapshot_id && flight.briefed_snapshot_id === snapshot.id,
  );
  const selectedFinding =
    selectedFindingId !== null
      ? (findings.find((finding) => finding.id === selectedFindingId) ?? null)
      : null;

  const blockProps = {
    deviceNow,
    isClockBehind,
    forceStale,
    isCheckedInTime,
    timeDisplay,
    etdUtc: flight.etd_utc,
    unverifiedAircraft: hasUnverifiedRef,
    noAircraft: !flight.registration_id,
    onSelectFinding: (finding: Finding) => setSelectedFindingId(finding.id),
    selectedFindingId,
  };
  // undefined for a briefing which recorded none
  const recorded = snapshot.flight_params?.perf_options as PerfOptions | null | undefined;
  const recordedCruise = recorded === undefined ? undefined : (recorded?.default ?? null);
  const summary = (
    <section
      aria-label="Briefing summary"
      data-slot="hero-summary"
      className="flex flex-col gap-3 rounded-xl border border-border-soft bg-card p-4 text-card-foreground shadow-card"
    >
      <div className="flex flex-wrap items-center gap-2">
        <DirectionChip
          rating={effectiveDirection.rating}
          subType={effectiveDirection.subType}
          hasExceedsRed={hasExceedsRed}
          expired={effectiveDirection.isExpired}
          variant="hero"
        />
        <RatingCountChips
          findings={findings}
          deviceNow={deviceNow}
          isClockBehind={isClockBehind}
          forceStale={forceStale}
          isCheckedInTime={isCheckedInTime}
          notCheckedCount={countGaps(notCheckedItems)}
          notCheckedHref="#not-checked"
        />
      </div>

      {weatherEnd && isDataExpired && !isAfterWindow ? (
        <p className="text-sm text-foreground">
          <strong>{`Expired ${tryFormatFlightTime(weatherEnd.iso, flight.etd_utc, timeDisplay)}.`}</strong>{" "}
          {describeExpiry(weatherEnd, isCheckedInTime, forceStale)}
        </p>
      ) : null}

      {summaryReason ? (
        <p className="text-sm font-medium text-foreground">{summaryReason}</p>
      ) : null}

      {routeViews ? (
        <>
          <p className="text-xs text-muted-foreground">
            Rated at the aerodromes only. The weather along the route is not checked.
          </p>
          <RouteAerodromeLines
            views={routeViews}
            hasNoAlternate={Boolean(flight.route && !flight.route.alternate)}
          />
        </>
      ) : null}

      {inputsSummary ? (
        <p className="text-xs leading-relaxed text-muted-foreground">{inputsSummary}</p>
      ) : null}

      {carriedLines.map((line) => (
        <p key={line} className="text-xs font-semibold text-foreground">
          {line}
        </p>
      ))}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-soft pt-2.5 font-mono text-xs text-muted-foreground">
        <span>{`ETD ${etdDateTimeLabel}`}</span>
        {!routeViews && windowLabel ? <span>{`Window ${windowLabel}`}</span> : null}
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <bdi className="min-w-0 wrap-anywhere">
            {flight.registration ?? "No aircraft selected"}
          </bdi>
          {flight.registration && hasUnverifiedRef ? (
            <span className="rounded-full border border-dashed border-muted-foreground px-1.5 py-0 font-sans text-[11px] font-semibold text-foreground">
              unverified
            </span>
          ) : null}
        </span>
        {recordedCruise === undefined ? null : (
          <span className="wrap-anywhere">
            {recordedCruise ? cruiseLabel(recordedCruise, cruiseOptions) : "default cruise speed"}
          </span>
        )}
        {seedEdition ? (
          <span className="inline-flex items-center gap-1.5">
            <span>{seedEdition}</span>
            {seedStatusBadge ? (
              <span className="rounded-full border border-dashed border-muted-foreground bg-surface-subtle px-1.5 py-0 font-sans text-[11px] font-semibold text-foreground">
                {seedStatusBadge}
              </span>
            ) : null}
          </span>
        ) : null}
        {fetchAgeLabel ? <span>{fetchAgeLabel}</span> : null}
        {routeViews ? <span>times in still air</span> : null}
      </div>
    </section>
  );

  return (
    <ExpiryMarkContext.Provider value={!isAfterWindow}>
      <div className="flex flex-col gap-4">
        <header
          data-slot="flight-header"
          className="sticky top-14 z-20 flex flex-col gap-2 rounded-xl border border-border-soft bg-card/95 px-3.5 py-2.5 shadow-card backdrop-blur-xs sm:flex-row sm:items-center sm:justify-between md:top-0"
        >
          <FlightBreadcrumb
            title={flightTitle}
            isRoute={Boolean(flight.route)}
            headingRef={headingRef}
          />

          <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
            <DirectionChip
              rating={effectiveDirection.rating}
              subType={effectiveDirection.subType}
              hasExceedsRed={hasExceedsRed}
              expired={effectiveDirection.isExpired}
              variant="compact"
            />
            {headerActions}
          </div>
        </header>

        {windowNotice}

        {isWithoutWeather(job) &&
        job?.trigger !== "refresh" &&
        !baseTrust.isOutdated &&
        !isRunPending ? (
          <RunNotice
            title={NO_WEATHER_TITLE}
            actions={
              canRefresh ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={isRefreshBlocked}
                  onClick={handleManualRefresh}
                  className="min-h-11 bg-background px-4 font-semibold text-foreground"
                >
                  Try again
                </Button>
              ) : null
            }
          >
            <p className="font-mono text-xs text-muted-foreground">
              {`ETD ${etdDateTimeLabel}${windowLabel ? ` · Window ${windowLabel}` : ""}`}
            </p>
          </RunNotice>
        ) : null}

        {/* a briefing which is about to be replaced has nothing to say about it */}
        {baseTrust.changedProfiles.length > 0 && !baseTrust.isOutdated ? (
          <RunNotice
            tone="info"
            title={describeChangedProfiles(
              baseTrust.changedProfiles,
              !(snapshot.flight_params && "perf_options" in snapshot.flight_params),
            )}
            // a run which is under way rates it again already
            detail={
              refreshMutation.isPending || isRunActive || isAfterWindow
                ? undefined
                : isOffline
                  ? "Reconnect, then refresh to rate it again."
                  : "Refresh to rate it again."
            }
          />
        ) : null}

        {isProfileCheckSlow ? (
          <RunNotice
            tone="info"
            busy
            title="Checking whether your changes affect this briefing"
            detail={'GREEN ratings read "was GREEN" until then.'}
          />
        ) : null}

        {baseTrust.isOutdated ? (
          <RunNotice
            tone={isOnlineReadFailure ? "error" : "info"}
            role={isOnlineReadFailure ? "alert" : "status"}
            busy={readState.isLoading}
            title={stuckRead ? "Could not load the briefing" : "Loading the new briefing"}
            detail={[
              "The one shown is out of date.",
              unnamedAge,
              stuckRead,
              'GREEN ratings read "was GREEN" until the new one is loaded.',
            ]
              .filter(Boolean)
              .join(" ")}
            actions={loadButton}
          />
        ) : null}

        {/* one element from the start of a refresh to an unknown result, so that the focus stays and
          a screen reader hears the new title */}
        {refreshMutation.isPending || isRunActive ? (
          <RunNotice
            ref={runNoticeRef}
            tone={unknownNotice ? "error" : "info"}
            busy={isSpinning}
            title={unknownNotice ? "Result unknown" : isSlowRun ? SLOW_RUN_TITLE : "Refreshing"}
            detail={(unknownNotice
              ? [unknownNotice, pausedNotice]
              : [
                  followingNotice,
                  isRunActive && job ? describeProgress(job.progress) : null,
                  isSlowRun ? SLOW_RUN_DETAIL : null,
                  "Showing the previous briefing.",
                  staleSentence,
                  pausedNotice,
                ]
            )
              .filter(Boolean)
              .join(" ")}
            actions={
              isRunActive ? (
                <>
                  {unknownNotice ? (
                    checkStatusButton
                  ) : isSlowRun ? (
                    <ActivityLink ref={keepFocusInNotice} />
                  ) : null}
                  {cancelButton}
                </>
              ) : null
            }
          >
            {isRunActive && job ? <StationProgress key={job.id} progress={job.progress} /> : null}
            {statusCheckResult}
          </RunNotice>
        ) : null}

        {isRefetchBannerShown ? (
          <RefetchErrorBanner
            bannerRef={errorBannerRef}
            cachedTimestamp={snapshot.oldest_input_at ?? snapshot.created_at}
            deviceNow={deviceNow}
            isRetrying={isRefreshRetrying}
            isFetchFailure={isFetchFailure}
            isBlocked={
              baseTrust.failureSource === "refresh" && (isCoolingDown || baseTrust.isOutdated)
            }
            refusal={bannerRefusal}
            canRetry={isFetchFailure ? !isRefused : canRefresh}
            isRefused={isFetchFailure && isRefused}
            onRetry={handleRetryRefresh}
          />
        ) : null}

        {/* mounted before a failure appears, so that it is announced. A run which is under way and
          followed has its own notice */}
        <div role="status" data-slot="refresh-failure-region" className="empty:-mt-4">
          {baseTrust.refreshFailure &&
          !refreshMutation.isPending &&
          !isRunFollowed(run, baseTrust.isRunInDoubt) ? (
            <RefreshFailureNotice
              ref={failureNoteRef}
              failure={baseTrust.refreshFailure}
              reportsAt={snapshot.oldest_input_at}
              briefedAt={snapshot.created_at}
              etdUtc={flight.etd_utc}
              nowMs={nowMs}
              timeDisplay={timeDisplay}
              canRetry={
                !mutationsBlocked &&
                !isAfterWindow &&
                !isRunActive &&
                baseTrust.refreshFailure.error_code !== "aerodrome_not_found"
              }
            />
          ) : null}
        </div>

        {isRequestNoticeShown && !isRunPending ? (
          <RunNotice
            ref={requestNoticeRef}
            role="alert"
            tone="error"
            title={RUN_FAILED_MESSAGE}
            detail={refusal}
            actions={
              canRetryRequest && !isOffline ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={isRefreshBlocked}
                  onClick={() => {
                    userActionRef.current = "retry";
                    refreshMutation.mutate(flightTitle);
                  }}
                  className="min-h-11 bg-background px-4 font-semibold text-foreground"
                >
                  Retry
                </Button>
              ) : null
            }
          />
        ) : null}

        {job?.state === "canceled" && dismissedJobId !== job.id && !isRunPending ? (
          <RunNotice
            ref={runNoticeRef}
            tone="info"
            title="Refresh canceled"
            detail={
              !baseTrust.hasPriorOnlineFailure
                ? "Showing the previous briefing."
                : baseTrust.bannerMode === "refresh_failed"
                  ? // the failure banner already says what happens to GREEN
                    "The previous briefing is not confirmed."
                  : `The previous briefing is not confirmed. GREEN ratings read "was GREEN" until ${describeRecovery(isFetchFailure)}.`
            }
            actions={
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDismissedJobId(job.id);
                  // the button has the focus and is about to go
                  headingRef.current?.focus();
                }}
                className="min-h-11 bg-background px-4 font-semibold text-foreground"
              >
                Close
              </Button>
            }
          />
        ) : null}

        {cooldownNotice}

        {isClockBehind ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive"
          >
            <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="font-semibold">
              Device clock appears behind server time. Weather freshness cannot be verified, so
              GREEN ratings read "was GREEN". Check your device clock settings.
            </p>
          </div>
        ) : null}

        {baseTrust.bannerMode === "offline" ? (
          <OfflineBriefingBanner
            bannerRef={offlineBannerRef}
            hasBriefing
            asOfLabel={baseTrust.asOfLabel}
            hasPriorOnlineFailure={baseTrust.hasPriorOnlineFailure}
            isFetchFailure={isFetchFailure}
            isResultUnknown={isLimitOnly}
            isCauseSaid={baseTrust.isOutdated && stuckRead !== null}
          />
        ) : null}

        {hasUnverifiedRef ? (
          <UnverifiedBanner
            registration={flight.registration ?? undefined}
            onReview={reviewAircraft}
            reviewLabel="Review"
          />
        ) : null}

        {hasMarkChanges || carriedLines.length > 0 ? (
          <section
            aria-label={changeTitle}
            className="rounded-xl border border-l-4 border-border-soft border-l-info-border bg-info-bg px-4 py-3 text-sm text-foreground shadow-card"
          >
            <h2 className="text-[11px] font-bold tracking-[0.08em] text-note-heading uppercase">
              {changeTitle}
            </h2>
            <ul className="mt-1.5 space-y-1 text-xs">
              {flight.change_since_mark.map((change) => {
                const effectiveTo = resolveEffectiveChangeTo(
                  change,
                  effectiveDirection,
                  evaluatedFindings,
                  forceStale,
                );
                return (
                  <li
                    key={`${change.subject}-${change.subject_role}-${change.check_code ?? change.label}-${change.from}-${change.to}`}
                    className="font-mono text-foreground"
                  >
                    {`${formatChangeLabel(change)}: ${isolate(change.from)} → ${isolate(effectiveTo)}`}
                  </li>
                );
              })}
            </ul>
            {carriedLines.map((line) => (
              <p key={line} className="mt-1.5 text-xs font-semibold">
                {line}
              </p>
            ))}
          </section>
        ) : null}

        {cruiseNotes}

        {routeViews ? (
          // one column in this order on narrow screens: summary, blocks, route, not checked
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="flex min-w-0 flex-col gap-4">
              {summary}
              {descriptionCard}
              {latestReports}
              {routeViews.map((view) =>
                view.direction ? (
                  <AerodromeBlock
                    key={view.aerodrome.role}
                    id={view.blockId}
                    roleLabel={ROLE_LABELS[view.aerodrome.role]}
                    icao={view.subject}
                    name={view.aerodrome.name}
                    etaLabel={view.times}
                    direction={view.direction}
                    emptyReason={describeEmptyBlock(view, Boolean(flight.registration_id))}
                    findings={view.findings}
                    inputs={snapshot.inputs.filter(
                      (input) => input.subject_role === view.aerodrome.role,
                    )}
                    {...blockProps}
                  />
                ) : null,
              )}
              {otherFindings.length > 0 ? (
                <AerodromeBlock
                  icao="Other checks"
                  findings={otherFindings}
                  inputs={snapshot.inputs}
                  {...blockProps}
                />
              ) : null}
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              {flight.route ? (
                <RouteLegs
                  cruiseOptions={cruiseOptions}
                  route={flight.route}
                  timeDisplay={timeDisplay}
                  etdUtc={flight.etd_utc}
                  noTimes={flight.registration_id ? undefined : NO_AIRCRAFT_TIMES}
                />
              ) : null}
              <NotCheckedCard
                items={notCheckedItems}
                timeDisplay={timeDisplay}
                nowMs={nowMs}
                etdUtc={flight.etd_utc}
              />
            </div>
          </div>
        ) : (
          <>
            {summary}
            {descriptionCard}
            {latestReports}
            {targetIcao ? (
              <AerodromeBlock
                icao={targetIcao}
                name={aerodromeName}
                etaLabel={windowLabel ? `Window ${windowLabel}` : `ETD ${etdDateTimeLabel}`}
                findings={displayedBlockFindings}
                inputs={snapshot.inputs}
                {...blockProps}
              />
            ) : null}
            <NotCheckedCard
              items={notCheckedItems}
              timeDisplay={timeDisplay}
              nowMs={nowMs}
              etdUtc={flight.etd_utc}
            />
          </>
        )}

        <BeforeYouGoCard
          officialBriefingUrl={auth.settings?.official_briefing_url}
          oldestInputAt={snapshot.oldest_input_at}
          etdUtc={flight.etd_utc}
          deviceNow={deviceNow}
          isStale={isWeatherStale}
          isOffline={isOffline}
          isSessionExpired={isSessionExpired}
          isRefreshing={isSpinning}
          isRefreshDisabled={isRefreshBlocked}
          isRunActive={isRunActive}
          cooldownSeconds={cooldown?.secondsLeft}
          onRefresh={isAfterWindow ? undefined : handleManualRefresh}
          isReplacing={baseTrust.isOutdated && !stuckRead}
          onEditDeparture={isAfterWindow ? () => setIsEditing(true) : undefined}
          isEditDisabled={mutationsBlocked}
        />

        <YourMarkCard
          briefedAt={flight.briefed_at}
          etdUtc={flight.etd_utc}
          unchangedSince={
            // not while the app itself shows a GREEN differently
            flight.briefed_snapshot_id &&
            flight.change_since_mark.length === 0 &&
            !forceStale &&
            effectiveDirection.subType !== "stale" &&
            !evaluatedFindings.some(({ effective }) => effective.subType === "stale")
              ? flight.briefed_at
              : null
          }
          isMarkedForLatest={isMarkedForLatest}
          isOffline={isOffline}
          isSessionExpired={isSessionExpired}
          isPending={markPendingAction !== null}
          pendingAction={markPendingAction}
          isSlowPending={isMarkSlow}
          errorMessage={markError && !markErrorResolved ? markError.message : null}
          timeDisplay={timeDisplay}
          onMark={() => markMutation.mutate({ snapshotId: snapshot.id, name: flightTitle })}
          onUnmark={() => unmarkMutation.mutate(flightTitle)}
        />

        <SourcesBlock
          sources={snapshot.sources}
          nowMs={nowMs}
          timeDisplay={timeDisplay}
          etdUtc={flight.etd_utc}
        />

        <FindingDetailDrawer
          finding={selectedFinding}
          inputs={snapshot.inputs}
          missingInputs={snapshot.inputs_status.missing_inputs}
          open={selectedFinding !== null}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedFindingId(null);
            }
          }}
          deviceNow={deviceNow}
          isClockBehind={isClockBehind}
          forceStale={forceStale}
          isCheckedInTime={isCheckedInTime}
          timeDisplay={timeDisplay}
          etdUtc={flight.etd_utc}
          aircraftRegistration={flight.registration ?? null}
          unverifiedAircraft={hasUnverifiedRef}
          onReviewAircraft={reviewAircraft}
        />

        {dialogs}
      </div>
    </ExpiryMarkContext.Provider>
  );
}
