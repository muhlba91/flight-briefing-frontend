// What the server last reported about each flight, and the one poller of its runs.
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import {
  type BriefingJob,
  type BriefingJobFlight,
  type BriefingJobList,
  type BriefingJobListItem,
  type BriefingRunAccepted,
  type BriefingStatus,
  type ChangedProfile,
  cancelBriefingJob,
  type FlightDetail,
  type FlightList,
  type FlightPatch,
  type FlightSummary,
  getBriefingStatus,
  refreshFlight,
  updateFlight,
} from "@/api";
import {
  ApiRequestError,
  currentSession,
  endSession,
  explainErrorCode,
  isApiErrorCode,
  isApiErrorStatus,
  isGone,
  isNotSentError,
  isUnanswered,
  noLongerExists,
  sessionExpiredFailure,
  toServerTimeMs,
  unwrapAccepted,
  unwrapApiResult,
} from "@/lib/api-client";
import {
  clearFlightFailure,
  type FlightReport,
  getFlightFailureState,
  getListFailureState,
  isActiveRun,
  isFailedRun,
  isOfflineNetworkFailure,
  markFlightRetrying,
  RESULT_UNKNOWN_AFTER_MS,
  RUN_FAILED_MESSAGE,
  recordFlightOnlineFailure,
  recordListOnlineFailure,
  stopFlightRetrying,
  toFlightReport,
} from "@/lib/briefing-trust";
import { useIsOffline } from "@/lib/online";
import {
  ACTIVITY_QUERY_KEY,
  FLIGHTS_QUERY_KEY,
  flightDetailQueryKey,
  ME_QUERY_KEY,
} from "@/lib/query-keys";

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
  // of the answer with the highest sequence; of several, from the read which started last
  profiles: { sequence: number; readNumber: number; changed: ChangedProfile[] } | null;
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
// numbers the reads in the order of their start, as a slow answer can arrive after a newer one
let readCount = 0;
// taken at the last profile save: a read with a lower number may not know of the save
let lastSaveNumber = 0;

interface SavedTexts {
  // answers of reads which started earlier may still carry the texts from before the save
  readNumber: number;
  title: string | null;
  description: string | null;
}

const savedTexts = new Map<string, SavedTexts>();

// to be taken before the request is sent
export function nextReadNumber(): number {
  readCount += 1;
  return readCount;
}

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

function withProfiles({ profiles }: Run, report: FlightReport): FlightReport {
  return profiles
    ? {
        ...report,
        changedProfiles: profiles.changed,
        isProfileReadDue: profiles.readNumber < lastSaveNumber,
      }
    : report;
}

function isSameProfiles(a: readonly ChangedProfile[] = [], b: readonly ChangedProfile[] = []) {
  return a.join() === b.join();
}

function updateProfiles(run: Run): void {
  const { report } = run.view;
  if (!report) {
    return;
  }
  const next = withProfiles(run, report);
  if (
    Boolean(next.isProfileReadDue) !== Boolean(report.isProfileReadDue) ||
    !isSameProfiles(next.changedProfiles, report.changedProfiles)
  ) {
    setView(run, { ...run.view, report: next });
  }
}

// the sequence does not rise when the profiles change, so of two reads the later started one counts
function takeInProfiles(run: Run, answer: FlightSummary | FlightDetail, readNumber: number): void {
  const known = run.profiles;
  const sequence = answer.briefing_sequence;
  if (
    known &&
    (sequence < known.sequence || (sequence === known.sequence && readNumber < known.readNumber))
  ) {
    return;
  }
  run.profiles = { sequence, readNumber, changed: answer.changed_profiles };
  updateProfiles(run);
}

function withKnownProfiles<T extends FlightSummary | FlightDetail>(
  flight: T,
  { profiles }: Run,
): T {
  return profiles &&
    flight.briefing_sequence === profiles.sequence &&
    !isSameProfiles(flight.changed_profiles, profiles.changed)
    ? { ...flight, changed_profiles: profiles.changed }
    : flight;
}

// it causes no read, and keeps the age, the error and the invalidation of the query
function patchCached<T>(
  queryClient: QueryClient,
  queryKey: readonly string[],
  patch: (data: T) => T,
) {
  const query = queryClient.getQueryCache().find<T>({ queryKey, exact: true });
  if (query?.state.data) {
    const data = patch(query.state.data);
    if (data !== query.state.data) {
      query.setState({ data });
    }
  }
}

function patchItems<T extends FlightList | BriefingJobList>(
  list: T,
  patch: (item: T["items"][number]) => T["items"][number],
): T {
  const items = list.items.map(patch);
  return items.some((item, index) => item !== list.items[index]) ? { ...list, items } : list;
}

function alignCached(queryClient: QueryClient, flightId: string, run: Run): void {
  patchCached<FlightDetail>(queryClient, flightDetailQueryKey(flightId), (detail) =>
    withKnownProfiles(detail, run),
  );
  patchCached<FlightList>(queryClient, FLIGHTS_QUERY_KEY, (list) =>
    patchItems(list, (item) => (item.id === flightId ? withKnownProfiles(item, run) : item)),
  );
}

function savedTextsSince(flightId: string, readNumber: number): SavedTexts | undefined {
  const saved = savedTexts.get(flightId);
  return saved && readNumber <= saved.readNumber ? saved : undefined;
}

function withSavedTitle<T extends FlightSummary | FlightDetail | BriefingJobFlight>(
  flight: T,
  readNumber: number,
): T {
  const saved = savedTextsSince(flight.id, readNumber);
  return saved ? { ...flight, title: saved.title } : flight;
}

export function receiveActivity(list: BriefingJobList, readNumber: number): BriefingJobList {
  return patchItems(list, (item) => {
    const flight = withSavedTitle(item.flight, readNumber);
    return flight === item.flight ? item : { ...item, flight };
  });
}

export async function saveFlightTexts(
  flightId: string,
  patch: FlightPatch,
  queryClient: QueryClient,
): Promise<void> {
  const readNumber = nextReadNumber();
  const answer = unwrapApiResult(
    await inSession(updateFlight({ path: { id: flightId }, body: patch })),
  );
  savedTexts.set(flightId, {
    readNumber: nextReadNumber(),
    title: answer.title ?? null,
    description: answer.description ?? null,
  });
  receiveFlight(queryClient, answer, readNumber);
  patchCached<FlightDetail>(queryClient, flightDetailQueryKey(flightId), (detail) => ({
    ...detail,
    title: answer.title,
    description: answer.description,
  }));
  patchCached<FlightList>(queryClient, FLIGHTS_QUERY_KEY, (list) =>
    patchItems(list, (item) => (item.id === flightId ? withSavedTitle(item, readNumber) : item)),
  );
  patchCached<BriefingJobList>(queryClient, ACTIVITY_QUERY_KEY, (list) =>
    receiveActivity(list, readNumber),
  );
  // a pending read which is canceled, as when its view goes, restores the data from before the patch
  for (const queryKey of [flightDetailQueryKey(flightId), FLIGHTS_QUERY_KEY, ACTIVITY_QUERY_KEY]) {
    void queryClient.refetchQueries({ queryKey, exact: true, fetchStatus: "fetching" });
  }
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
      profiles: null,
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
    report: withProfiles(run, report),
    unknown: isSameActiveRun && run.view.unknown,
    overdue: isSameActiveRun
      ? run.view.overdue
      : isActiveRun(job) && performance.now() >= run.deadlineMs,
    signedOut: isSameActiveRun && run.view.signedOut,
  });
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
// `readNumber` was taken with `nextReadNumber` before the request was sent
function receive<T extends FlightSummary | FlightDetail>(
  queryClient: QueryClient,
  answer: T,
  cached: T | undefined,
  query: "detail" | "list",
  readNumber: number,
): { flight: T; isCurrent: boolean } {
  const isCurrent = takeIn(answer.id, toFlightReport(answer));
  // takeIn has created the run if there was none
  const run = runs.get(answer.id) as Run;
  takeInProfiles(run, answer, readNumber);
  alignCached(queryClient, answer.id, run);
  invalidateOutdated(queryClient, answer.id);
  const isOlder = cached !== undefined && cached.briefing_sequence > answer.briefing_sequence;
  const flight = withSavedTitle(withKnownProfiles(isOlder ? cached : answer, run), readNumber);
  const latestId = runs.get(answer.id)?.view.report?.snapshotId;
  if (!isCurrent && toFlightReport(flight).snapshotId !== latestId) {
    readAgain(queryClient, answer.id, query);
  }
  return { flight, isCurrent };
}

export function receiveFlight(queryClient: QueryClient, answer: FlightDetail, readNumber: number) {
  const cached = queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(answer.id));
  const received = receive(queryClient, answer, cached, "detail", readNumber);
  const saved = savedTextsSince(answer.id, readNumber);
  return saved
    ? { ...received, flight: { ...received.flight, description: saved.description } }
    : received;
}

export function receiveFlightList(
  queryClient: QueryClient,
  list: FlightList,
  readNumber: number,
): FlightList {
  const cached = queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items;
  const items = list.items.map((item) => {
    const previous = cached?.find((flight) => flight.id === item.id);
    const { flight, isCurrent } = receive(queryClient, item, previous, "list", readNumber);
    const detail = queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(item.id));
    // this answer confirms the briefing which the failed read of the flight could not
    if (
      isCurrent &&
      getFlightFailureState(item.id)?.kind === "error" &&
      (!detail || (detail.latest_snapshot?.id ?? null) === (item.latest_snapshot_id ?? null))
    ) {
      clearFlightFailure(item.id);
    }
    return flight;
  });
  return { ...list, items };
}

async function reloadFlights(flightIds: readonly string[], queryClient: QueryClient) {
  const keys = [...flightIds.map(flightDetailQueryKey), FLIGHTS_QUERY_KEY];
  // also inactive queries, so that no cached briefing outlives its run
  await Promise.all(
    keys.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey, exact: true, refetchType: "all" }),
    ),
  );
}

// also counts an offline abort, which the queries do not record, and a read which was given up
function recordFailedReads(flightIds: readonly string[], queryClient: QueryClient): void {
  const hasFailed = (queryKey: readonly string[]) => {
    const state = queryClient.getQueryState(queryKey);
    const isGivenUp = state?.isInvalidated && state.fetchStatus === "idle";
    return state?.status === "error" || (state?.data !== undefined && isGivenUp);
  };
  for (const flightId of flightIds) {
    if (hasFailed(flightDetailQueryKey(flightId)) && !getFlightFailureState(flightId)) {
      recordFlightOnlineFailure(flightId, "error", "Could not load the briefing from the server.");
    }
  }
  if (hasFailed(FLIGHTS_QUERY_KEY) && !getListFailureState()) {
    recordListOnlineFailure("Could not load your flights.");
  }
}

// after a failed request or a profile save the server may know more than the cache, which only a
// read can rule out
function readAndRecord(flightIds: readonly string[], queryClient: QueryClient): void {
  const started = currentSession();
  const saveNumber = lastSaveNumber;
  void reloadFlights(flightIds, queryClient).then(() => {
    // after a later profile save its own reads count
    if (started === currentSession() && saveNumber === lastSaveNumber) {
      recordFailedReads(flightIds, queryClient);
    }
  });
}

// after a profile save, also one which may only have reached the server: every GREEN is
// unconfirmed until its flight has been read by a request which starts from now on
export async function readAfterProfileSave(queryClient: QueryClient): Promise<void> {
  const saveNumber = nextReadNumber();
  lastSaveNumber = saveNumber;
  for (const run of runs.values()) {
    updateProfiles(run);
  }
  const started = currentSession();
  const flightIds = queryClient
    .getQueryCache()
    .findAll({ queryKey: FLIGHTS_QUERY_KEY })
    .flatMap(({ queryKey }) => (typeof queryKey[1] === "string" ? [queryKey[1]] : []));
  // a first read which is pending would be joined, and its answer may be from before the save
  await queryClient.cancelQueries({ queryKey: FLIGHTS_QUERY_KEY });
  // after a later save only its reads count
  if (started === currentSession() && saveNumber === lastSaveNumber) {
    readAndRecord(flightIds, queryClient);
  }
}

// Taken in before the flight is read, so that no view shows the old rating meanwhile. The sequence
// stays, so that the server's next answer replaces this one.
function takeInEnded(run: Run, report: FlightReport, job: BriefingJob): boolean {
  const known = report.job;
  const isSameRun = known?.id === job.id;
  // the list may be the older answer
  const isOlder = known && Date.parse(job.enqueued_at) < Date.parse(known.enqueued_at);
  if ((isSameRun && known.state === job.state) || isOlder) {
    return false;
  }
  const hasFailed = isFailedRun(job);
  // otherwise there may be a briefing which is not shown yet
  const isSnapshotKept = hasFailed || (job.state === "canceled" && isSameRun);
  stopTimers(run);
  run.readAgain.clear();
  setView(run, {
    ...IDLE_VIEW,
    report: {
      ...report,
      job,
      refreshFailed: hasFailed || report.refreshFailed,
      snapshotId: isSnapshotKept ? report.snapshotId : null,
    },
  });
  return true;
}

// a run can end while only the activity list is read, which leaves the cached flight behind
export function reloadEndedRuns(
  items: readonly BriefingJobListItem[],
  queryClient: QueryClient,
): void {
  const seen = new Set<string>();
  const ended: string[] = [];
  for (const { flight, job } of items) {
    // the list is newest first
    if (seen.has(flight.id)) {
      continue;
    }
    seen.add(flight.id);
    const run = runs.get(flight.id);
    const report = run?.view.report;
    if (run && report && !isActiveRun(job) && takeInEnded(run, report, job)) {
      ended.push(flight.id);
    }
  }
  if (ended.length) {
    void reloadFlights(ended, queryClient);
  }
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
    void reloadFlights([flightId], queryClient);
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
      readAndRecord([flightId], queryClient);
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

// a 401, so that whoever passes over a refused session passes over this too
export class SessionEndedError extends ApiRequestError {
  constructor() {
    super("the session of the request has ended", 401);
  }
}

// drops the answer of a request whose session ended meanwhile
export function inSession<T>(request: Promise<T>): Promise<T> {
  const started = currentSession();
  return request.finally(() => {
    if (started !== currentSession()) {
      throw new SessionEndedError();
    }
  });
}

export async function cancelBriefingRun(
  flightId: string,
  jobId: string,
  queryClient: QueryClient,
): Promise<BriefingStatus> {
  const status = unwrapApiResult(
    await inSession(cancelBriefingJob({ path: { id: flightId, job_id: jobId } })),
  );
  applyStatus(flightId, status, queryClient);
  void queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY, refetchType: "all" });
  return status;
}

// a refused session, a full queue, missing reference data and an offline abort leave nothing to read
export function isNothingToRead(error: unknown): boolean {
  return (
    isOfflineNetworkFailure(error) ||
    isApiErrorStatus(error, 401) ||
    isApiErrorCode(error, "briefing_queue_full") ||
    isApiErrorCode(error, "reference_data_missing")
  );
}

export function cancelFailureMessage(error: unknown, name: string): string {
  if (isNotSentError(error)) {
    return `The app is offline, so the check of ${name} was not canceled and is still running.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return sessionExpiredFailure(`The check of ${name}`, "canceled", "cancel");
  }
  if (isApiErrorStatus(error, 404)) {
    return `The check of ${name} was not canceled, as it no longer exists.`;
  }
  return `Could not cancel the check of ${name}. ${explainErrorCode(error) ?? "It may still be running."}`;
}

// whether asking for a refresh again can help
export function canRetryRefresh(error: unknown): boolean {
  return !(
    isGone(error) ||
    isApiErrorCode(error, "account_not_allowed") ||
    isApiErrorCode(error, "csrf_rejected")
  );
}

// the error of a run whose aerodrome left the reference data. New reference data can bring it back, so
// a refresh stays possible, but it is not offered as a retry of this failure
export function isAerodromeGone(job: BriefingJob | null | undefined): boolean {
  return isFailedRun(job) && job?.error_code === "aerodrome_not_found";
}

export function goneAerodromeMessage(aerodrome: string | null | undefined): string {
  const name = aerodrome ? `Aerodrome ${aerodrome}` : "The aerodrome";
  return `${name} is no longer in the reference data, so this flight cannot be checked.`;
}

export function refreshFailureMessage(error: unknown): string {
  if (error instanceof ApiRequestError && error.code === "briefing_queue_full") {
    const wait = error.retryAfterSeconds ? `in ${error.retryAfterSeconds} s` : "later";
    return `The briefing server is busy. Try again ${wait}.`;
  }
  if (isGone(error)) {
    return noLongerExists("This flight");
  }
  if (isNotSentError(error)) {
    return "The app is offline, so no check was started.";
  }
  if (isUnanswered(error)) {
    return "The server did not answer as expected, so a check may have started.";
  }
  return explainErrorCode(error) ?? RUN_FAILED_MESSAGE;
}

// for a refresh which fails when its page is gone
export function lateRefreshFailureMessage(error: unknown, name: string): string {
  if (isApiErrorStatus(error, 401)) {
    return `Could not refresh ${name}, as your session expired. Sign in again and refresh it again.`;
  }
  if (isGone(error)) {
    return noLongerExists(name);
  }
  if (isApiErrorCode(error, "refresh_cooldown")) {
    const seconds = error instanceof ApiRequestError ? error.retryAfterSeconds : null;
    return `${name} was checked just now. Try again ${seconds ? `in ${seconds} s` : "later"}.`;
  }
  if (isUnanswered(error)) {
    return `A check of ${name} may have started. Open the flight to see.`;
  }
  const reason = refreshFailureMessage(error);
  return `Could not refresh ${name}. ${reason === RUN_FAILED_MESSAGE ? "Open the flight to try again." : reason}`;
}

// the only way to ask for a refresh. A request which does not get through never changes a rating:
// only what the server then reports, or a failed read, does
export async function requestRefresh(flightId: string, queryClient: QueryClient) {
  markFlightRetrying(flightId);
  let answer: BriefingRunAccepted;
  const readNumber = nextReadNumber();
  try {
    answer = unwrapAccepted(await inSession(refreshFlight({ path: { id: flightId } })));
  } catch (error) {
    console.error("failed to refresh the flight briefing:", error);
    stopFlightRetrying(flightId);
    // otherwise a run may have started, one has just succeeded (429) or the flight is gone (404)
    if (!isNothingToRead(error)) {
      readAndRecord([flightId], queryClient);
    }
    throw error;
  }
  // an accepted run confirms nothing: a degradation stays
  stopFlightRetrying(flightId);
  const { flight, isCurrent } = receiveFlight(queryClient, answer.flight, readNumber);
  // a query made here would have no way to load, so a flight which was never opened gets none
  queryClient.setQueryData<FlightDetail>(
    flightDetailQueryKey(flight.id),
    (cached) => cached && flight,
  );
  // without a snapshot there is no rating that a failure would have to degrade
  if (isCurrent && !flight.latest_snapshot) {
    clearFlightFailure(flightId);
  }
  void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
  return answer;
}

// after a delete whose result is not certain; the flight itself is not read, as its page may show the dialog
export function readFlightLists(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
  void queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
}

// takes a deleted flight out of the lists; its page may still show the dialog
export function removeFromLists(flightId: string, queryClient: QueryClient): void {
  patchCached<FlightList>(queryClient, FLIGHTS_QUERY_KEY, (list) => {
    const items = list.items.filter((item) => item.id !== flightId);
    return items.length < list.items.length ? { ...list, items } : list;
  });
  patchCached<BriefingJobList>(queryClient, ACTIVITY_QUERY_KEY, (list) => {
    const items = list.items.filter((item) => item.flight.id !== flightId);
    return items.length < list.items.length ? { ...list, items } : list;
  });
}

// everything this device holds about a deleted flight
export function forgetFlight(flightId: string, queryClient: QueryClient): void {
  clearFlightFailure(flightId);
  savedTexts.delete(flightId);
  const run = runs.get(flightId);
  if (run) {
    stopTimers(run);
    runs.delete(flightId);
    notify();
  }
  queryClient.removeQueries({ queryKey: flightDetailQueryKey(flightId) });
  removeFromLists(flightId, queryClient);
  void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
}

export function resetBriefingRuns(): void {
  for (const run of runs.values()) {
    stopTimers(run);
  }
  runs.clear();
  savedTexts.clear();
  lastSaveNumber = 0;
  endSession();
  notify();
}
