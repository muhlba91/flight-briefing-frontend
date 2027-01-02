import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertCircle, WifiOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { type BriefingJobList, type BriefingJobListItem, listBriefingJobs } from "@/api";
import {
  ActivityRow,
  findRunLink,
  focusRunLink,
  formatEtd,
} from "@/components/aviation/activity-row";
import { isWithoutWeather, RunNotice } from "@/components/aviation/run-state";
import { useDeviceClock } from "@/components/aviation/staleness";
import { RetryButton } from "@/components/retry-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ApiRequestError,
  describeLoadFailure,
  isApiErrorCode,
  isApiErrorStatus,
  isGone,
  isNotSentError,
  isReadAgain,
  serverNowMs,
  toServerTimeMs,
  unwrapApiResult,
} from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import {
  inSession,
  isAerodromeGone,
  isNothingToRead,
  lateRefreshFailureMessage,
  nextReadNumber,
  receiveActivity,
  refreshFailureMessage,
  reloadEndedRuns,
  requestRefresh,
} from "@/lib/briefing-runs";
import { formatAsOfLabel, isActiveRun, isFailedRun } from "@/lib/briefing-trust";
import { closeErrorToast, refreshToastId } from "@/lib/error-toast";
import { formatFlightTitle } from "@/lib/flights";
import { focusAlertIfSafe, isSafeToMoveFocus } from "@/lib/focus";
import { useIsOffline } from "@/lib/online";
import { LIST_RETRY_DELAY_MS, shouldRetryListQuery } from "@/lib/query";
import { ACTIVITY_QUERY_KEY } from "@/lib/query-keys";
import type { TimeDisplay } from "@/lib/time";
import { useCooldown } from "@/lib/use-cooldown";
import { useLateFailure } from "@/lib/use-dialog-request";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useLoadError } from "@/lib/use-load-error";

const LIMIT = 50;
const POLL_INTERVAL_MS = 5_000;
const RECOVERY_INTERVAL_MS = 30_000;
const DELETION_NOTICE_MS = 24 * 60 * 60_000;

type RetryNotice =
  | { kind: "deleted" }
  // the number of list reads which had succeeded when the answer came
  | { kind: "already_running"; flightId: string; reads: number }
  | { kind: "cooldown"; flightId: string }
  // the newest listed run of the flight when the request was sent
  | { kind: "failed"; message: string; flightId: string; runId: string | undefined };

// what a run's place in the list, newest first, says about it
function describePlaces(items: readonly BriefingJobListItem[]) {
  const seen = new Set<string>();
  const withLaterResultOrEdit = new Set<string>();
  return items.map((item) => {
    const { flight, job } = item;
    const place = {
      item,
      // only the newest run of a flight: a later one has replaced the older ones
      isRetryable:
        !seen.has(flight.id) &&
        !isAerodromeGone(job) &&
        (isFailedRun(job) || job.state === "canceled" || isWithoutWeather(job)),
      // the backend keeps the last failed or expired run until a later one ends with a result or
      // the flight is changed
      isKept: isFailedRun(job) && !withLaterResultOrEdit.has(flight.id),
    };
    seen.add(flight.id);
    if (job.state === "succeeded" || isFailedRun(job) || job.trigger === "edit") {
      withLaterResultOrEdit.add(flight.id);
    }
    return place;
  });
}

function RetryDialog({
  item,
  timeDisplay,
  isBlocked,
  isPending,
  finalFocus,
  onClose,
  onConfirm,
}: {
  item: BriefingJobListItem | null;
  timeDisplay: TimeDisplay;
  isBlocked: boolean;
  // until the server has answered, the dialog stays open
  isPending: boolean;
  // where the focus belongs after an answer, instead of the button which opened the dialog
  finalFocus: () => HTMLElement | boolean;
  onClose: () => void;
  onConfirm: (item: BriefingJobListItem) => void;
}) {
  return (
    <Dialog
      open={item !== null}
      onOpenChange={(open) => (open || isPending ? undefined : onClose())}
    >
      {item ? (
        <DialogContent finalFocus={finalFocus} showCloseButton={false} className="sm:max-w-md">
          <DialogHeader className="pr-4">
            <DialogTitle>Check the weather again?</DialogTitle>
            <DialogDescription className="break-words">
              This starts a new check for <bdi>{formatFlightTitle(item.flight)}</bdi>, ETD{" "}
              {formatEtd(item.flight.etd_utc, timeDisplay)}. The previous check stays in the list.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={onClose}
              className="min-h-11"
            >
              Close
            </Button>
            <Button
              type="button"
              disabled={isBlocked || isPending}
              onClick={() => onConfirm(item)}
              className="min-h-11"
            >
              {isPending ? "Starting..." : "Start check"}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

export function ActivityPage() {
  useDocumentTitle("Activity");
  const auth = useAuth();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const deviceNow = useDeviceClock(30_000);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  // the run whose retry the server has not answered yet, which keeps its dialog open
  const [sending, setSending] = useState<BriefingJobListItem | null>(null);
  // said once after a request of the pilot; what polling changes is not announced
  const [announcement, setAnnouncement] = useState("");
  // a run whose row takes the focus once it is listed
  const startedJobRef = useRef<string | null>(null);
  const [notice, setNotice] = useState<RetryNotice | null>(null);
  const { cooldown, startCooldown, clearCooldown } = useCooldown();
  const noticeRef = useRef<HTMLDivElement | null>(null);
  const shownNoticeRef = useRef<RetryNotice | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const timeDisplay: TimeDisplay = auth.settings?.time_display ?? "utc";
  const isSignedOut = auth.status === "session-expired";
  const isPaused = isOffline || isSignedOut;

  // a log of the runs: it rates nothing, but it confirms a followed run which it lists as active
  const activityQuery = useQuery<BriefingJobList>({
    queryKey: ACTIVITY_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const readNumber = nextReadNumber();
      const list = unwrapApiResult(
        await inSession(listBriefingJobs({ query: { limit: LIMIT }, signal })),
      );
      // of a read which was ended nothing is written
      signal.throwIfAborted();
      reloadEndedRuns(list.items, queryClient);
      return receiveActivity(list, readNumber);
    },
    retry: shouldRetryListQuery,
    retryDelay: LIST_RETRY_DELAY_MS,
    refetchOnMount: "always",
    refetchInterval: ({ state }) => {
      if (isPaused) {
        return false;
      }
      // a failed read is tried again at a slower pace, so that the list recovers by itself
      if (state.status === "error") {
        return RECOVERY_INTERVAL_MS;
      }
      return state.data?.items.some((item) => isActiveRun(item.job)) ? POLL_INTERVAL_MS : false;
    },
  });

  const countReads = () => queryClient.getQueryState(ACTIVITY_QUERY_KEY)?.dataUpdateCount ?? 0;

  // the list is newest first
  const newestRunId = (flightId: string) =>
    activityQuery.data?.items.find((item) => item.flight.id === flightId)?.job.id;

  const reportLateFailure = useLateFailure();
  // what of the answer takes the focus when the dialog closes
  const answeredRef = useRef<{ hasNotice: boolean; jobId: string | null } | null>(null);
  const retryMutation = useMutation({
    mutationFn: async ({ flight }: BriefingJobListItem) => requestRefresh(flight.id, queryClient),
    onMutate: (item) => {
      const { flight } = item;
      setSending(item);
      closeErrorToast(refreshToastId(flight.id));
      setNotice(null);
      setAnnouncement("");
      answeredRef.current = null;
      startedJobRef.current = null;
      clearCooldown();
      return { runId: newestRunId(flight.id) };
    },
    onSuccess: ({ flight, already_running: alreadyRunning }) => {
      setSending(null);
      setConfirmingId(null);
      answeredRef.current = {
        hasNotice: alreadyRunning,
        jobId: flight.briefing_job?.id ?? null,
      };
      if (alreadyRunning) {
        setNotice({ kind: "already_running", flightId: flight.id, reads: countReads() });
      } else {
        setAnnouncement("Check started");
        startedJobRef.current = flight.briefing_job?.id ?? null;
      }
    },
    onError: (error, { flight }, context) => {
      setSending(null);
      setConfirmingId(null);
      const gone = isGone(error);
      const describe = () => lateRefreshFailureMessage(error, formatFlightTitle(flight));
      if (reportLateFailure(refreshToastId(flight.id), error, describe)) {
        return;
      }
      // the offline and session banners say why; one which was sent may have started a check
      if (isNotSentError(error) || isApiErrorStatus(error, 401)) {
        return;
      }
      answeredRef.current = { hasNotice: true, jobId: null };
      if (error instanceof ApiRequestError && error.code === "refresh_cooldown") {
        startCooldown(error.retryAfterSeconds);
        setNotice({ kind: "cooldown", flightId: flight.id });
      } else if (gone) {
        setNotice({ kind: "deleted" });
      } else {
        setNotice({
          kind: "failed",
          message: refreshFailureMessage(error),
          flightId: flight.id,
          runId: context?.runId,
        });
      }
    },
    onSettled: (_answer, error) => {
      if (!isNothingToRead(error)) {
        return queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
      }
    },
  });

  const items = activityQuery.data?.items;
  const places = describePlaces(items ?? []);
  // read from the current list, so that the dialog closes once its run may not be retried
  const confirming =
    sending ??
    places.find((place) => place.isRetryable && place.item.job.id === confirmingId)?.item ??
    null;
  const isStaleConfirmation = confirmingId !== null && confirming === null;
  const hasNoActiveRun =
    notice?.kind === "already_running" &&
    !retryMutation.isPending &&
    // only a list read after the answer can tell that the run has ended
    countReads() > notice.reads &&
    !items?.some((item) => item.flight.id === notice.flightId && isActiveRun(item.job));

  // a newer run or a flight which is gone ends the notice of a failed request
  const isNoticeOver =
    (notice?.kind === "failed" && newestRunId(notice.flightId) !== notice.runId) ||
    (notice?.kind === "cooldown" && cooldown === null) ||
    hasNoActiveRun;

  if (isStaleConfirmation) {
    setConfirmingId(null);
  }

  // shows a notice and takes it away, with the focus
  useLayoutEffect(() => {
    if (!notice) {
      return;
    }
    const isNew = shownNoticeRef.current !== notice;
    shownNoticeRef.current = notice;
    if (!isNoticeOver) {
      if (isNew) {
        focusAlertIfSafe(noticeRef.current);
      }
      return;
    }
    // one which is over when it comes was never shown, so it cannot have the focus yet
    const takesFocus =
      noticeRef.current?.contains(document.activeElement) || (isNew && isSafeToMoveFocus());
    if (takesFocus) {
      const newest = "flightId" in notice ? newestRunId(notice.flightId) : undefined;
      (findRunLink(newest ?? "") ?? headingRef.current)?.focus();
    }
    // biome-ignore lint/nursery/useReactCompiler: taken away only after its focus is read
    setNotice(null);
  });

  // after every render: a poll may list the run before the answer names it
  useEffect(() => {
    const jobId = startedJobRef.current;
    if (jobId && items?.some((item) => item.job.id === jobId)) {
      startedJobRef.current = null;
      focusRunLink(jobId);
    }
  });

  const loadError = useLoadError(activityQuery);
  // the failure of an expired session is over once a new one reads the list
  const isReadingAgain = isReadAgain(loadError, !isPaused && activityQuery.isFetching);
  const isFailed = loadError !== null && !isPaused && !isReadingAgain;
  // trying again does not help a refused account
  const refusal = isApiErrorCode(loadError, "account_not_allowed")
    ? describeLoadFailure(loadError, "the activity", isSignedOut).text
    : null;
  // only a read which did not fail confirms that there is nothing
  const isListMissing = !items || (items.length === 0 && loadError !== null);
  // by the server's clock, like the times of the rows
  const { dataUpdatedAt } = activityQuery;
  const asOf = dataUpdatedAt ? formatAsOfLabel(toServerTimeMs(dataUpdatedAt), timeDisplay) : "";

  return (
    <div className="flex flex-col gap-3">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-2xl font-bold tracking-tight focus:outline-none"
      >
        Activity
      </h1>
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {isOffline ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-dashed border-info-border bg-info-bg px-3.5 py-2.5 text-xs font-semibold text-foreground"
        >
          <WifiOff className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
          <span>
            {!isListMissing
              ? `Offline${asOf ? `, as of ${asOf}` : ""}. Showing the last known checks.`
              : "Offline. Reconnect to load the activity."}
          </span>
        </div>
      ) : null}

      {notice?.kind === "already_running" ? (
        <RunNotice
          ref={noticeRef}
          tone="info"
          title="A check is already running"
          detail="It was started elsewhere and is now in the list."
        />
      ) : null}
      {notice?.kind === "cooldown" ? (
        <RunNotice
          ref={noticeRef}
          tone="info"
          title="A newer check just finished"
          detail={`A new one is possible in ${cooldown?.secondsLeft ?? 0} s.`}
        />
      ) : null}
      {notice?.kind === "failed" ? (
        <RunNotice
          ref={noticeRef}
          tone="error"
          role="alert"
          title="Could not start the check"
          detail={notice.message}
        />
      ) : null}
      {notice?.kind === "deleted" ? (
        <RunNotice
          ref={noticeRef}
          tone="info"
          title="This flight was deleted"
          detail="Its checks are no longer in the list."
        />
      ) : null}

      {isFailed ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs font-semibold text-destructive">
          {/* without the button, whose label changes with every read and would be announced */}
          <div role="alert" className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{refusal ?? "Could not load the activity."}</span>
          </div>
          {refusal ? null : (
            <RetryButton
              label="Try again"
              isRetrying={activityQuery.isFetching}
              onClick={() => void activityQuery.refetch()}
              className="bg-background text-foreground"
            />
          )}
        </div>
      ) : null}

      {isSignedOut && isListMissing && !isOffline ? (
        <RunNotice
          tone="info"
          title="Your session expired."
          detail="Sign in again to load the checks."
        />
      ) : null}

      {(activityQuery.isPending || (isReadingAgain && !items?.length)) && !isPaused && !isFailed ? (
        <div
          role="status"
          className="space-y-3 rounded-xl border border-border-soft bg-card p-3 shadow-card"
        >
          <span className="sr-only">Loading activity...</span>
          <div className="h-16 animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none" />
          <div className="h-16 animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none" />
          <div className="h-16 animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none" />
        </div>
      ) : null}

      {items?.length === 0 && loadError === null ? (
        <section className="flex flex-col items-center gap-2 rounded-xl border border-border-soft bg-card px-4 py-7 text-center shadow-card">
          <Activity className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-semibold">No recent checks</p>
          <p className="text-xs text-muted-foreground">
            Recent weather checks from your flights appear here.
          </p>
        </section>
      ) : null}

      {activityQuery.data?.has_more ? (
        <p className="text-xs text-muted-foreground">Older checks are not shown.</p>
      ) : null}

      {items?.length ? (
        <ul
          aria-label="Recent checks"
          className="divide-y divide-border-soft overflow-hidden rounded-xl border border-border-soft bg-card shadow-card"
        >
          {places.map(({ item, isRetryable, isKept }) => (
            <ActivityRow
              key={item.job.id}
              item={item}
              timeDisplay={timeDisplay}
              nowMs={deviceNow.getTime()}
              isPaused={isPaused}
              isDeletedSoon={
                !isKept &&
                item.retain_until !== null &&
                Date.parse(item.retain_until) - serverNowMs(deviceNow.getTime()) <
                  DELETION_NOTICE_MS
              }
              isRetryDisabled={
                retryMutation.isPending ||
                (cooldown !== null &&
                  notice?.kind === "cooldown" &&
                  notice.flightId === item.flight.id)
              }
              onRetry={isRetryable ? () => setConfirmingId(item.job.id) : undefined}
              onCancelStart={() => setAnnouncement("")}
              onCancelEnd={setAnnouncement}
            />
          ))}
        </ul>
      ) : null}

      <RetryDialog
        item={confirming}
        timeDisplay={timeDisplay}
        isBlocked={isPaused}
        isPending={sending !== null}
        finalFocus={() => {
          const answer = answeredRef.current;
          answeredRef.current = null;
          // a notice takes the focus itself; it has no ref yet while the dialog closes
          if (answer?.hasNotice) {
            return false;
          }
          return (answer?.jobId ? findRunLink(answer.jobId) : null) ?? true;
        }}
        onClose={() => setConfirmingId(null)}
        onConfirm={(item) => retryMutation.mutate(item)}
      />
    </div>
  );
}
