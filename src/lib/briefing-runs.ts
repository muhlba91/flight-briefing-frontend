// What the server last reported about each flight, and the one poller of its runs.
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import {
  type BriefingJob,
  type BriefingStatus,
  cancelBriefingJob,
  type FlightDetail,
  type FlightList,
  type FlightSummary,
  getBriefingStatus,
} from "@/api";
import { toServerTimeMs, unwrapApiResult } from "@/lib/api-client";
import {
  clearFlightFailure,
  type FlightReport,
  getFlightFailureState,
  isActiveRun,
  RESULT_UNKNOWN_AFTER_MS,
  toFlightReport,
} from "@/lib/briefing-trust";
import { useIsOffline } from "@/lib/online";
import { FLIGHTS_QUERY_KEY, flightDetailQueryKey, ME_QUERY_KEY } from "@/lib/query-keys";

// the last step repeats
const POLL_DELAYS_MS = [1_000, 2_000, 5_000] as const;

export interface BriefingRunView {
  report: FlightReport | null;
  // no final state within the limit: polling is stopped until focus or a manual check
  unknown: boolean;
  // the limit passed once, which lasts until the run ends
  overdue: boolean;
  // a status request was answered with 401, which ended the polling
  signedOut: boolean;
}

interface Run {
  view: BriefingRunView;
  // on the clock of performance.now(), which a changed device clock does not move
  deadlineMs: number;
  etag: string | null;
  attempt: number;
  // the server no longer knows the flight or run, or the session ended
  halted: boolean;
  // the queries which were read again for the current report, to read each only once
  readAgain: Set<"detail" | "list">;
  // one entry per mounted view
  watchers: QueryClient[];
  pollTimer?: ReturnType<typeof setTimeout>;
  capTimer?: ReturnType<typeof setTimeout>;
  controller: AbortController | null;
}

const IDLE_VIEW: BriefingRunView = {
  report: null,
  unknown: false,
  overdue: false,
  signedOut: false,
};

const runs = new Map<string, Run>();
const listeners = new Set<() => void>();
let listening = false;

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

function stopPolling(run: Run): void {
  clearTimeout(run.pollTimer);
  run.pollTimer = undefined;
  run.controller?.abort();
  run.controller = null;
}

function stopTimers(run: Run): void {
  stopPolling(run);
  clearTimeout(run.capTimer);
  run.capTimer = undefined;
}

function setView(run: Run, view: BriefingRunView): void {
  run.view = view;
  notify();
}

// keeps the report with the highest sequence; returns false for an outdated one
function takeIn(flightId: string, report: FlightReport): boolean {
  let run = runs.get(flightId);
  if (!run) {
    run = {
      view: IDLE_VIEW,
      deadlineMs: 0,
      etag: null,
      attempt: 0,
      halted: false,
      readAgain: new Set(),
      watchers: [],
      controller: null,
    };
    runs.set(flightId, run);
  }
  const known = run.view.report;
  if (known && report.sequence <= known.sequence) {
    // the same sequence means the same content
    return report.sequence === known.sequence;
  }
  run.readAgain.clear();
  const { job } = report;
  const isNewRun = known?.job?.id !== job?.id;
  if (isNewRun) {
    stopTimers(run);
    const enqueuedMs = Date.parse(job?.enqueued_at ?? "");
    run.deadlineMs =
      performance.now() +
      // the age by the server's clock; a run is never younger than now
      (Number.isNaN(enqueuedMs) ? 0 : Math.min(0, enqueuedMs - toServerTimeMs())) +
      RESULT_UNKNOWN_AFTER_MS;
    run.etag = null;
    run.attempt = 0;
    run.halted = false;
  }
  if (!isActiveRun(job)) {
    stopTimers(run);
  }
  const isSameActiveRun = !isNewRun && isActiveRun(job);
  setView(run, {
    report,
    unknown: isSameActiveRun && run.view.unknown,
    overdue: isSameActiveRun
      ? run.view.overdue
      : isActiveRun(job) && performance.now() >= run.deadlineMs,
    signedOut: isSameActiveRun && run.view.signedOut,
  });

  // a failure which only the app knows ends with another snapshot
  const failure = getFlightFailureState(flightId);
  if (failure?.source === "refresh" && failure.snapshotIdAtFailure !== report.snapshotId) {
    clearFlightFailure(flightId);
  }
  return true;
}

// cached briefings which do not hold the reported snapshot are reloaded, also while not shown
function invalidateOutdated(queryClient: QueryClient, flightId: string): void {
  const report = runs.get(flightId)?.view.report;
  if (!report) {
    return;
  }
  const latestId = report.snapshotId;
  void queryClient.invalidateQueries(
    {
      queryKey: FLIGHTS_QUERY_KEY,
      refetchType: "all",
      predicate: ({ queryKey, state }) => {
        if (!state.data) {
          return false;
        }
        if (queryKey.length === 1) {
          const item = (state.data as FlightList).items.find((flight) => flight.id === flightId);
          return item !== undefined && (item.latest_snapshot_id ?? null) !== latestId;
        }
        const detail = state.data as FlightDetail;
        return queryKey[1] === flightId && (detail.latest_snapshot?.id ?? null) !== latestId;
      },
    },
    // the query which reports this is still fetching and must not be restarted
    { cancelRefetch: false },
  );
}

// a read which was pending while a newer report came in joined the invalidation, so read again
function readAgain(queryClient: QueryClient, flightId: string, query: "detail" | "list"): void {
  const run = runs.get(flightId);
  if (run && !run.readAgain.has(query)) {
    run.readAgain.add(query);
    // after the pending read has stored its answer
    setTimeout(() => invalidateOutdated(queryClient, flightId));
  }
}

// every server answer about a flight comes in here or through applyStatus; the result may be
// cached, because it is never older than what is cached already
function receive<T extends FlightSummary | FlightDetail>(
  queryClient: QueryClient,
  answer: T,
  cached: T | undefined,
  query: "detail" | "list",
): { flight: T; isCurrent: boolean } {
  const isCurrent = takeIn(answer.id, toFlightReport(answer));
  invalidateOutdated(queryClient, answer.id);
  const isOlder = cached !== undefined && cached.briefing_sequence > answer.briefing_sequence;
  const flight = isOlder ? cached : answer;
  const latestId = runs.get(answer.id)?.view.report?.snapshotId;
  if (!isCurrent && toFlightReport(flight).snapshotId !== latestId) {
    readAgain(queryClient, answer.id, query);
  }
  return { flight, isCurrent };
}

export function receiveFlight(queryClient: QueryClient, answer: FlightDetail) {
  const cached = queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(answer.id));
  return receive(queryClient, answer, cached, "detail");
}

export function receiveFlightList(queryClient: QueryClient, list: FlightList): FlightList {
  const cached = queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items;
  const items = list.items.map((item) => {
    const previous = cached?.find((flight) => flight.id === item.id);
    return receive(queryClient, item, previous, "list").flight;
  });
  return { ...list, items };
}

export function reloadFlight(flightId: string, queryClient: QueryClient): void {
  // also inactive queries, so that no cached briefing outlives its run
  void queryClient.invalidateQueries({
    queryKey: flightDetailQueryKey(flightId),
    exact: true,
    refetchType: "all",
  });
  void queryClient.invalidateQueries({
    queryKey: FLIGHTS_QUERY_KEY,
    exact: true,
    refetchType: "all",
  });
}

function applyStatus(flightId: string, status: BriefingStatus, queryClient: QueryClient): boolean {
  if (!takeIn(flightId, toFlightReport(status))) {
    return false;
  }
  const run = runs.get(flightId);
  // without a run there is nothing left to poll
  if (run && !status.briefing_job) {
    run.halted = true;
  }
  if (isActiveRun(status.briefing_job)) {
    invalidateOutdated(queryClient, flightId);
  } else {
    reloadFlight(flightId, queryClient);
  }
  return true;
}

function markUnknown(run: Run): void {
  stopTimers(run);
  setView(run, { ...run.view, unknown: true, overdue: true });
}

// the one place which decides what a passed limit does
function reachLimit(run: Run): void {
  run.capTimer = undefined;
  // later checks must see the limit as passed, also when the timer fired a moment early
  run.deadlineMs = Math.min(run.deadlineMs, performance.now());
  if (run.watchers.length && isOnline()) {
    markUnknown(run);
  } else {
    // whoever looks next, or reconnects, asks once before the result counts as unknown
    setView(run, { ...run.view, overdue: true });
  }
}

function canPoll(flightId: string, run: Run): boolean {
  return (
    runs.get(flightId) === run &&
    run.watchers.length > 0 &&
    isActiveRun(run.view.report?.job) &&
    !run.view.unknown &&
    !run.halted &&
    isOnline()
  );
}

function schedulePoll(flightId: string, run: Run): void {
  clearTimeout(run.pollTimer);
  if (!canPoll(flightId, run)) {
    return;
  }
  const delay = POLL_DELAYS_MS[Math.min(run.attempt, POLL_DELAYS_MS.length - 1)];
  run.pollTimer = setTimeout(() => void poll(flightId, run), delay);
}

async function poll(flightId: string, run: Run): Promise<void> {
  clearTimeout(run.pollTimer);
  run.controller?.abort();
  const controller = new AbortController();
  run.controller = controller;
  run.attempt += 1;
  const result = await getBriefingStatus({
    path: { id: flightId },
    headers: run.etag ? { "If-None-Match": run.etag } : undefined,
    signal: controller.signal,
  }).catch(() => null);
  const queryClient = run.watchers[0];
  if (controller.signal.aborted || runs.get(flightId) !== run || !queryClient) {
    return;
  }
  run.controller = null;
  const status = result?.response?.status;
  if (status === 404 || status === 401) {
    // polling ends, but the limit still applies, so that the run does not stay active for good
    run.halted = true;
    if (status === 404) {
      reloadFlight(flightId, queryClient);
    } else {
      setView(run, { ...run.view, signedOut: true });
    }
  } else if (status === 200 && result?.data) {
    // the tag of an outdated answer would keep the server from sending the current one
    const isCurrent = applyStatus(flightId, result.data, queryClient);
    run.etag = isCurrent ? (result.response?.headers.get("ETag") ?? null) : null;
  }
  if (isActiveRun(run.view.report?.job) && performance.now() >= run.deadlineMs) {
    markUnknown(run);
    return;
  }
  schedulePoll(flightId, run);
}

// a running limit timer stays: it counts elapsed time, which a changed device clock does not move
function start(flightId: string, run: Run, atOnce = false): void {
  stopPolling(run);
  if (!run.watchers.length || !isActiveRun(run.view.report?.job) || run.view.unknown) {
    return;
  }
  const remaining = run.deadlineMs - performance.now();
  if (!run.capTimer && remaining <= 0) {
    if (run.halted) {
      markUnknown(run);
      return;
    }
    if (isOnline()) {
      // the run may have ended meanwhile, so ask before the result counts as unknown
      void poll(flightId, run);
      return;
    }
  }
  run.capTimer ??= setTimeout(() => reachLimit(run), Math.max(remaining, 0));
  if (atOnce && canPoll(flightId, run)) {
    void poll(flightId, run);
  } else {
    schedulePoll(flightId, run);
  }
}

export function resumeBriefingRun(flightId: string): void {
  const run = runs.get(flightId);
  if (!run?.watchers.length || !isActiveRun(run.view.report?.job) || !isOnline()) {
    return;
  }
  stopTimers(run);
  run.deadlineMs = performance.now() + RESULT_UNKNOWN_AFTER_MS;
  run.attempt = 0;
  run.halted = false;
  // overdue stays: only the end of the run lifts the passed limit
  setView(run, { ...run.view, unknown: false, signedOut: false });
  run.capTimer = setTimeout(() => reachLimit(run), RESULT_UNKNOWN_AFTER_MS);
  void poll(flightId, run);
}

// every request is refused now, so that no run is polled until the next sign-in
export function pauseSignedOutRuns(): void {
  for (const [flightId, run] of runs) {
    if (isActiveRun(run.view.report?.job) && !run.view.signedOut) {
      run.halted = true;
      setView(run, { ...run.view, signedOut: true });
      start(flightId, run);
    }
  }
}

// after a new sign-in; a running limit timer stays, an unknown result is asked for once again
export function resumeSignedOutRuns(): void {
  if (!isOnline()) {
    return;
  }
  for (const [flightId, run] of runs) {
    if (run.view.signedOut) {
      run.halted = false;
      setView(run, { ...run.view, signedOut: false });
      if (run.view.unknown) {
        resumeBriefingRun(flightId);
      } else {
        start(flightId, run, true);
      }
    }
  }
}

function resumeOnFocus(): void {
  if (document.visibilityState === "hidden") {
    return;
  }
  for (const [flightId, run] of runs) {
    if (run.view.signedOut) {
      // the pilot may have signed in again in another tab: the auth provider finds that out,
      // handles a changed user and token, and resumes the runs
      if (isOnline()) {
        void run.watchers[0]?.refetchQueries({ queryKey: ME_QUERY_KEY }, { cancelRefetch: false });
      }
    } else if (run.view.unknown) {
      resumeBriefingRun(flightId);
    }
  }
}

function listen(): void {
  if (listening || typeof window === "undefined") {
    return;
  }
  listening = true;
  window.addEventListener("focus", resumeOnFocus);
  document.addEventListener("visibilitychange", resumeOnFocus);
  // offline ends the polling but not the limit
  window.addEventListener("offline", () => {
    for (const [flightId, run] of runs) {
      start(flightId, run);
    }
  });
  window.addEventListener("online", () => {
    for (const [flightId, run] of runs) {
      start(flightId, run, true);
    }
  });
}

function watchBriefingRun(flightId: string, queryClient: QueryClient): () => void {
  const run = runs.get(flightId);
  if (!run) {
    return () => {};
  }
  listen();
  run.watchers.push(queryClient);
  if (run.watchers.length === 1) {
    start(flightId, run);
  }
  return () => {
    run.watchers.splice(run.watchers.indexOf(queryClient), 1);
    if (run.watchers.length === 0) {
      // the limit timer stays, so that the limit passes also while nobody looks
      stopPolling(run);
    }
  };
}

// follows the flight's runs for as long as the caller is mounted
export function useBriefingRun(
  flightId: string,
  shown: FlightSummary | FlightDetail | null | undefined,
): BriefingRunView & {
  job: BriefingJob | null;
  isOffline: boolean;
  // why an active run is not polled at the moment
  paused: "offline" | "signed_out" | null;
} {
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const view = useSyncExternalStore(
    subscribe,
    () => runs.get(flightId)?.view ?? IDLE_VIEW,
    () => IDLE_VIEW,
  );
  // the data shown stands in until it is taken in; after that the store is never older
  const report = view.report ?? (shown ? toFlightReport(shown) : null);
  const job = report?.job ?? null;
  const active = isActiveRun(job);

  useEffect(() => {
    if (shown) {
      takeIn(flightId, toFlightReport(shown));
    }
  }, [flightId, shown]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new run restarts the poller, its progress does not
  useEffect(() => {
    if (active) {
      return watchBriefingRun(flightId, queryClient);
    }
  }, [flightId, job?.id, active, queryClient]);

  const isViewOfRun = active && view.report?.job?.id === job?.id;
  return {
    report,
    job,
    unknown: isViewOfRun && view.unknown,
    overdue: isViewOfRun && view.overdue,
    signedOut: isViewOfRun && view.signedOut,
    isOffline,
    // reconnecting does not help a pilot who is signed out
    paused: !active ? null : view.signedOut ? "signed_out" : isOffline ? "offline" : null,
  };
}

// one answer for the page and the lists; offline nobody can ask, so the limit alone decides
export function isResultUnknown(
  run: { unknown: boolean; isOffline: boolean },
  trust: { isRunOverdue: boolean },
): boolean {
  return run.unknown || (run.isOffline && trust.isRunOverdue);
}

export async function cancelBriefingRun(
  flightId: string,
  jobId: string,
  queryClient: QueryClient,
): Promise<void> {
  const status = unwrapApiResult(
    await cancelBriefingJob({ path: { id: flightId, job_id: jobId } }),
  );
  applyStatus(flightId, status, queryClient);
}

export function forgetBriefingRun(flightId: string): void {
  const run = runs.get(flightId);
  if (run) {
    stopTimers(run);
    runs.delete(flightId);
    notify();
  }
}

export function resetBriefingRuns(): void {
  for (const run of runs.values()) {
    stopTimers(run);
  }
  runs.clear();
  notify();
}
