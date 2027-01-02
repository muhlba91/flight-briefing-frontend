import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Ban,
  Check,
  ChevronRight,
  CircleAlert,
  Clock,
  Minus,
  RefreshCw,
  RotateCw,
  Timer,
  X,
} from "lucide-react";
import { useEffect, useRef } from "react";

import type {
  BriefingJob,
  BriefingJobErrorCode,
  BriefingJobListItem,
  BriefingJobState,
  SnapshotTrigger,
} from "@/api";
import { Button } from "@/components/ui/button";
import { isApiErrorStatus, serverNowMs } from "@/lib/api-client";
import {
  cancelBriefingRun,
  cancelFailureMessage,
  describeRefreshCause,
  goneAerodromeMessage,
  isNothingToRead,
  SessionEndedError,
  UNKNOWN_RUN_ERROR,
} from "@/lib/briefing-runs";
import { isActiveRun } from "@/lib/briefing-trust";
import { cancelToastId, closeErrorToast, showErrorToast } from "@/lib/error-toast";
import { formatFlightTitle, formatRouteEnds } from "@/lib/flights";
import { focusAlertIfSafe } from "@/lib/focus";
import { ACTIVITY_QUERY_KEY } from "@/lib/query-keys";
import {
  formatAviationDateTime,
  formatRunDuration,
  type TimeDisplay,
  tryFormatSinceToday,
} from "@/lib/time";
import { useWasLeft } from "@/lib/use-dialog-request";

import { isWithoutWeather, listStations, StationProgress } from "./run-state";

// no rating colors: what did not work out stands out by weight and a stronger border
const PROBLEM_PILL = "border-muted-foreground bg-surface-subtle font-semibold text-foreground";
const NEUTRAL_PILL = "border-border bg-surface-subtle font-medium text-muted-foreground";

const STATES = {
  queued: { label: "Waiting", Icon: Clock, pill: NEUTRAL_PILL },
  running: {
    label: "Checking",
    Icon: RefreshCw,
    pill: "border-info-border bg-info-bg font-medium text-info-icon",
  },
  succeeded: { label: "Finished", Icon: Check, pill: NEUTRAL_PILL },
  failed: { label: "Failed", Icon: CircleAlert, pill: PROBLEM_PILL },
  expired: { label: "Timed out", Icon: Timer, pill: PROBLEM_PILL },
  canceled: { label: "Canceled", Icon: Ban, pill: NEUTRAL_PILL },
} as const satisfies Record<BriefingJobState, { label: string; Icon: typeof Check; pill: string }>;

const TRIGGERS: Record<SnapshotTrigger, string> = {
  create: "First check",
  refresh: "Refresh",
  edit: "Flight changed",
  scheduled: "Scheduled",
};

const ERRORS: Record<BriefingJobErrorCode, string> = {
  aerodrome_not_found: goneAerodromeMessage(null),
  inputs_changed: "The flight or its reference data changed during the check.",
  internal_error: "The check stopped because of an internal error.",
  lease_expired: "The check stopped responding and was given up.",
  weather_unavailable: "The weather service could not be reached.",
  worker_shutdown: "The server stopped while the check was running.",
};
const EXPIRED_ERROR = "The check took too long and was stopped.";

function describeFailure(job: BriefingJob): string | null {
  const isRefresh = job.trigger === "refresh";
  if (job.state === "expired") {
    return isRefresh ? describeRefreshCause(null) : EXPIRED_ERROR;
  }
  if (job.state !== "failed") {
    return null;
  }
  if (isRefresh && job.error_code) {
    return describeRefreshCause(job.error_code);
  }
  // a newer server may send a code which this app does not know
  return (job.error_code && ERRORS[job.error_code]) || UNKNOWN_RUN_ERROR;
}

// a line may break between its parts, not inside a local time or a duration
function keepTogether(part: string): string {
  return part.replaceAll(" ", "\u00a0");
}

function keepLocalTimeTogether(time: string): string {
  return time.replace(" LT)", "\u00a0LT)");
}

function runLinkId(jobId: string): string {
  return `activity-run-${jobId}`;
}

export function findRunLink(jobId: string): HTMLElement | null {
  return document.getElementById(runLinkId(jobId));
}

// for a button which is gone once its request is done
export function focusRunLink(jobId: string): boolean {
  return focusAlertIfSafe(findRunLink(jobId));
}

export function formatEtd(iso: string, timeDisplay: TimeDisplay): string {
  try {
    return keepLocalTimeTogether(formatAviationDateTime(iso, timeDisplay));
  } catch {
    return iso;
  }
}

function describeRun(job: BriefingJob, timeDisplay: TimeDisplay, nowMs: number): string {
  const queuedAt = keepLocalTimeTogether(
    tryFormatSinceToday(job.enqueued_at, serverNowMs(nowMs), timeDisplay),
  );
  const took = job.finished_at
    ? Date.parse(job.finished_at) - Date.parse(job.enqueued_at)
    : Number.NaN;
  return [
    TRIGGERS[job.trigger],
    queuedAt,
    Number.isNaN(took) ? null : keepTogether(formatRunDuration(took)),
  ]
    .filter(Boolean)
    .join(" · ");
}

interface ActivityRowProps {
  item: BriefingJobListItem;
  timeDisplay: TimeDisplay;
  nowMs: number;
  // offline or signed out: nothing turns and nothing can be requested
  isPaused: boolean;
  isDeletedSoon: boolean;
  isRetryDisabled: boolean;
  // only for a run which may be retried
  onRetry?: () => void;
  onCancelStart: () => void;
  // says how the run ended, after a cancel
  onCancelEnd: (message: string) => void;
}

export function ActivityRow({
  item,
  timeDisplay,
  nowMs,
  isPaused,
  isDeletedSoon,
  isRetryDisabled,
  onRetry,
  onCancelStart,
  onCancelEnd,
}: ActivityRowProps) {
  const { flight, job, attempt } = item;
  const queryClient = useQueryClient();
  const titleId = runLinkId(job.id);
  const wasLeft = useWasLeft();
  const cancelMutation = useMutation({
    mutationFn: async () => cancelBriefingRun(flight.id, job.id, queryClient),
    onMutate: () => {
      closeErrorToast(cancelToastId(flight.id));
      onCancelStart();
    },
    onSuccess: ({ briefing_job: ended }) => {
      // an overdue run times out instead; one which ended on its own is not announced
      if (ended?.id === job.id && (ended.state === "canceled" || ended.state === "expired")) {
        onCancelEnd(`Check ${STATES[ended.state].label.toLowerCase()}`);
      }
    },
    onError: (error) => {
      console.error("failed to cancel the weather check:", error);
      // on the page, the session banner says a 401
      const isSaidByBanner = isApiErrorStatus(error, 401) && !wasLeft.current;
      if (!isSaidByBanner && !(error instanceof SessionEndedError)) {
        showErrorToast(
          cancelToastId(flight.id),
          cancelFailureMessage(error, formatFlightTitle(flight)),
        );
      }
      // a success reads the list in cancelBriefingRun
      if (!isNothingToRead(error)) {
        return queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
      }
    },
  });

  // once per cancel, so that no later read of the list moves the focus
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const { isSuccess: isCanceled, isError: isCancelFailed } = cancelMutation;
  useEffect(() => {
    // after a success the button is about to go, also where it still has the focus
    if (isCanceled && document.activeElement === cancelRef.current) {
      document.getElementById(runLinkId(job.id))?.focus();
    } else if (isCanceled || isCancelFailed) {
      focusRunLink(job.id);
    }
  }, [isCanceled, isCancelFailed, job.id]);

  const isActive = isActiveRun(job);
  const { label, Icon: StateIcon, pill } = STATES[job.state];
  // no success mark on a run which brought nothing
  const isEmpty = isWithoutWeather(job);
  const Icon = isEmpty ? Minus : StateIcon;
  const failure = describeFailure(job);
  const routeEnds = formatRouteEnds(flight);
  const hasAction = isActive || onRetry !== undefined;

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 px-3.5 pt-1 pb-3 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)_7.25rem_6.5rem] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-4 lg:gap-y-0 lg:px-4 lg:py-2">
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <Link
          id={titleId}
          to="/flights/$flightId"
          params={{ flightId: flight.id }}
          className="flex min-h-11 min-w-0 items-center gap-1 rounded-sm text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring lg:min-h-8"
        >
          <span dir="auto" className="min-w-0 wrap-anywhere">
            {formatFlightTitle(flight)}
          </span>
          <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
        </Link>
      </div>

      <span
        data-slot="run-state"
        className={cn(
          "inline-flex items-center gap-1.5 justify-self-end rounded-full border py-0.5 pr-2.5 pl-2 text-xs whitespace-nowrap lg:col-start-3 lg:row-span-2 lg:row-start-1 lg:mt-1 lg:justify-self-start",
          isActive && isPaused ? NEUTRAL_PILL : pill,
        )}
      >
        <Icon
          className={cn(
            "size-3.5 shrink-0",
            job.state === "running" && !isPaused && "animate-spin motion-reduce:animate-none",
          )}
          aria-hidden="true"
        />
        {label}
      </span>

      <div
        className={cn(
          "min-w-0 font-mono text-xs wrap-anywhere text-muted-foreground lg:col-span-1 lg:col-start-1 lg:row-start-2",
          !hasAction && "col-span-2",
        )}
      >
        {routeEnds ? <p>{routeEnds}</p> : null}
        <p>ETD {formatEtd(flight.etd_utc, timeDisplay)}</p>
        <p>{describeRun(job, timeDisplay, nowMs)}</p>
      </div>

      {hasAction ? (
        <div className="justify-self-end lg:col-start-4 lg:row-span-2 lg:row-start-1">
          {isActive ? (
            // keyed, so that the focus never moves on from one action to the other
            <Button
              key="cancel"
              ref={cancelRef}
              type="button"
              variant="outline"
              disabled={isPaused || cancelMutation.isPending || cancelMutation.isSuccess}
              onClick={() => cancelMutation.mutate()}
              aria-describedby={titleId}
              className="min-h-11 gap-1.5 bg-card px-3.5 font-semibold"
            >
              <X aria-hidden="true" />
              {cancelMutation.isPending ? "Canceling..." : "Cancel"}
            </Button>
          ) : (
            <Button
              key="retry"
              type="button"
              variant="outline"
              disabled={isPaused || isRetryDisabled}
              onClick={onRetry}
              aria-describedby={titleId}
              className="min-h-11 gap-1.5 border-primary bg-accent-soft px-3.5 font-semibold text-primary hover:bg-accent hover:text-primary dark:border-primary dark:bg-accent-soft dark:hover:bg-accent"
            >
              <RotateCw aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      ) : null}

      <div className="col-span-2 min-w-0 text-xs lg:col-span-1 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <StationProgress progress={job.progress} isCompact describedBy={titleId} />
        <div
          className={cn(
            "space-y-0.5 text-muted-foreground",
            // without stations the text starts in line with the title
            job.progress.stations.length === 0 && "lg:pt-2",
          )}
        >
          {failure ? <p>{failure}</p> : null}
          {isEmpty ? (
            <>
              <p className="font-semibold text-foreground">Finished, no weather received</p>
              <p>{listStations(job.progress.stations)}</p>
            </>
          ) : null}
          {attempt > 1 ? <p>Attempt {attempt} of the run</p> : null}
          {isDeletedSoon ? <p>Deleted within 24 h</p> : null}
        </div>
      </div>
    </li>
  );
}
