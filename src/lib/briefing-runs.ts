// What the server last reported about each flight, and the one poller of its runs.

import type { Query, QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import {
  type BriefingJob,
  type BriefingJobErrorCode,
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
  type RefreshFailure,
  refreshFlight,
  updateFlight,
} from "@/api";
import { earliestWeatherEnd } from "@/components/aviation/staleness";
import {
  ApiRequestError,
  currentSession,
  describeQueueFull,
  endSession,
  explainErrorCode,
  getRequestTimeoutMs,
  isApiErrorCode,
  isApiErrorStatus,
  isGone,
  isNotSentError,
  isUnanswered,
  noLongerExists,
  serverNowMs,
  sessionExpiredFailure,
  unwrapAccepted,
  unwrapApiResult,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import {
  clearFlightFailure,
  type FlightReport,
  getFlightFailureState,
  getListFailureState,
  hasRunExpired,
  isActiveRun,
  isFailedRun,
  isOfflineNetworkFailure,
  markFlightRetrying,
  RUN_END_GRACE_MS,
  RUN_FAILED_MESSAGE,
  recordFlightOnlineFailure,
  recordListOnlineFailure,
  runEndNowMs,
  SILENT_RUN_AFTER_MS,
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
// timers fire late, more so in a hidden page
const LATE_TIMER_SLACK_MS = 5_000;

// no answer confirms the run, or it should have ended
export type UnknownReason = "silent" | "overdue";

// of the pilot's own `Check status`: under way, or what it brought
type StatusCheck = "pending" | "running" | "no_answer";

interface BriefingRunView {
  report: FlightReport | null;
  // why the result counts as unknown; an overdue run is polled until 30 s after `expires_at`
  unknown: UnknownReason | null;
  // why GREEN is stale, also while the app still asks before it calls the result unknown
  doubt: UnknownReason | null;
  // goes with the end of the doubt and with a new run, and `no_answer` with any later answer
  statusCheck: StatusCheck | null;
  // a status request was answered with 401, which ended the polling
  signedOut: boolean;
}

interface Run {
  view: BriefingRunView;
  // on the clock of performance.now(), which a changed device clock does not move:
  // the last answer which confirmed the run, and its `expires_at`
  answeredAtMs: number;
  expiresAtMs: number;
  // the last status request which brought no answer, since the run was last confirmed
  failedAtMs: number;
  // the run should have ended: the doubt stays until it does
  overdue: boolean;
  // past `expires_at` and its grace, after which only single requests follow
  stopped: boolean;
  etag: string | null;
  attempt: number;
  // the server no longer knows the flight or run, or the session ended
  halted: boolean;
  // taken at the last save of this flight which got no answer
  unansweredSaveNumber: number;
  // of the answer with the highest sequence; of several of one briefing, from the read which
  // started last
  profiles: {
    sequence: number;
    snapshotId: string | null;
    readNumber: number;
    changed: ChangedProfile[];
  } | null;
  // the queries which were read again for the current report, to read each only once
  readAgain: Set<"detail" | "list">;
  // the reads of outdated data other than for a new briefing under a higher sequence, each for one
  // query, floor, briefing and run
  readBehind: Set<string>;
  // one entry per mounted view
  watchers: QueryClient[];
  pollTimer?: ReturnType<typeof setTimeout>;
  limitTimer?: ReturnType<typeof setTimeout>;
  controller: AbortController | null;
}

const IDLE_VIEW: BriefingRunView = {
  report: null,
  unknown: null,
  doubt: null,
  statusCheck: null,
  signedOut: false,
};

const runs = new Map<string, Run>();
// the highest `version_floor` of any answer about each flight: the briefing, mark and changes of data
// with a lower one are from before a change. Also for flights of which only a run is listed
const versionFloors = new Map<string, number>();
const listeners = new Set<() => void>();
let listening = false;
// numbers the reads in the order of their start, as a slow answer can arrive after a newer one
let readCount = 0;
// taken at the last profile save: a read with a lower number may not know of the save
let lastSaveNumber = 0;

interface SavedTexts {
  // when the save was sent: of two, the one sent later says what is stored
  sentNumber: number;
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
  clearTimeout(run.limitTimer);
  run.limitTimer = undefined;
}

function setView(run: Run, view: BriefingRunView): void {
  run.view = view;
  notify();
}

// a read is due after a save of profiles, and after a save of this flight which got no answer
function withReadState(
  { profiles, unansweredSaveNumber }: Pick<Run, "profiles" | "unansweredSaveNumber">,
  report: FlightReport,
): FlightReport {
  return {
    ...report,
    ...(profiles ? { changedProfiles: profiles.changed } : {}),
    isReadDue: (profiles?.readNumber ?? 0) < Math.max(unansweredSaveNumber, lastSaveNumber),
  };
}

function isSameProfiles(a: readonly ChangedProfile[] = [], b: readonly ChangedProfile[] = []) {
  return a.join() === b.join();
}

function updateReadState(run: Run): void {
  const { report } = run.view;
  if (!report) {
    return;
  }
  const next = withReadState(run, report);
  if (
    Boolean(next.isReadDue) !== Boolean(report.isReadDue) ||
    !isSameProfiles(next.changedProfiles, report.changedProfiles)
  ) {
    setView(run, { ...run.view, report: next });
  }
}

// the sequence does not rise when the profiles change, so of two reads the later started one counts
function takeInProfiles(run: Run, answer: FlightSummary | FlightDetail, readNumber: number): void {
  const known = run.profiles;
  const sequence = answer.briefing_sequence;
  if (known && sequence < known.sequence) {
    return;
  }
  const { snapshotId } = toFlightReport(answer);
  // a late answer of the same briefing does not undo what a later read said, whatever run it brings
  if (
    known &&
    readNumber < known.readNumber &&
    (sequence === known.sequence || snapshotId === known.snapshotId)
  ) {
    known.sequence = sequence;
    return;
  }
  run.profiles = { sequence, snapshotId, readNumber, changed: answer.changed_profiles };
  updateReadState(run);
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

function versionFloorOf(flightId: string): number {
  return versionFloors.get(flightId) ?? 0;
}

function raiseVersionFloor(flightId: string, versionFloor: number): void {
  if (versionFloor > versionFloorOf(flightId)) {
    versionFloors.set(flightId, versionFloor);
  }
}

// the flight without the briefing, mark and changes from before a change of it, however old the data
// at hand is. Views pass every flight through this, so that no cached or late answer shows them
export function withoutReplaced<T extends FlightSummary | FlightDetail>(flight: T): T {
  const versionFloor = versionFloorOf(flight.id);
  if (!(flight.version_floor < versionFloor)) {
    return flight;
  }
  const report = runs.get(flight.id)?.view.report;
  return {
    ...flight,
    version_floor: versionFloor,
    latest_snapshot: undefined,
    latest_snapshot_id: null,
    latest_snapshot_created_at: null,
    overall: undefined,
    auto_direction: undefined,
    oldest_input_at: null,
    // unknown, not "never expires"
    earliest_stale_at: undefined,
    checked_in_time: false,
    has_exceeds_red: false,
    change_since_mark: [],
    briefed_snapshot_id: null,
    briefed_at: null,
    changed_profiles: [],
    briefing_sequence: report?.sequence ?? flight.briefing_sequence,
    // the run of data from before the change is not the newest one
    briefing_job: report ? report.job : null,
    refreshing: false,
    refresh_failed: report?.refreshFailed ?? false,
    refresh_failure: report?.refreshFailure ?? null,
  };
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

// whether a save of these fields starts a new briefing
export function isBriefingChange(patch: FlightPatch | undefined): boolean {
  return Boolean(
    patch &&
      ("etd_utc" in patch ||
        "registration_id" in patch ||
        "alternate_icao" in patch ||
        "perf_options" in patch),
  );
}

// a list entry with what the answer to a save says of the flight
function toSummary(detail: FlightDetail, item: FlightSummary): FlightSummary {
  const {
    latest_snapshot: snapshot,
    route: _route,
    change_since_mark: _changes,
    description: _description,
    ...shared
  } = detail;
  return {
    ...item,
    ...shared,
    latest_snapshot_id: snapshot?.id ?? null,
    latest_snapshot_created_at: snapshot?.created_at ?? null,
    overall: snapshot?.overall,
    auto_direction: snapshot?.auto_direction,
    oldest_input_at: snapshot?.oldest_input_at ?? null,
    earliest_stale_at: earliestWeatherEnd(snapshot?.findings ?? [])?.iso ?? null,
    checked_in_time: snapshot?.checked_in_time ?? false,
    has_exceeds_red: snapshot?.findings.some((finding) => finding.exceeds_red) ?? false,
  };
}

// puts the answer to a save or refresh into the cached flight page and lists, so that no other read
// is needed for it, and only then has outdated data read again. `patch` is what a save of fields sent
export async function storeSavedFlight(
  queryClient: QueryClient,
  answer: FlightDetail,
  readNumber: number,
  patch?: FlightPatch,
): Promise<void> {
  const flightId = answer.id;
  const started = currentSession();
  const detailKey = flightDetailQueryKey(flightId);
  const keys = [detailKey, FLIGHTS_QUERY_KEY, ...(patch ? [ACTIVITY_QUERY_KEY] : [])];
  // a pending read would restore older data when canceled, or store it when not, also a first one
  const pending = keys.filter(
    (queryKey) => queryClient.getQueryState(queryKey)?.fetchStatus === "fetching",
  );
  await Promise.all(
    pending.map((queryKey) => queryClient.cancelQueries({ queryKey, exact: true })),
  );
  // the session can end meanwhile, and then nothing is written
  if (currentSession() !== started) {
    throw new SessionEndedError();
  }
  if (patch && !((savedTexts.get(flightId)?.sentNumber ?? 0) > readNumber)) {
    savedTexts.set(flightId, {
      sentNumber: readNumber,
      readNumber: nextReadNumber(),
      title: answer.title ?? null,
      description: answer.description ?? null,
    });
  }
  const received = receiveSavedFlight(queryClient, answer, readNumber);
  const { flight } = received;
  const isBriefingSent = isBriefingChange(patch);
  // the answer also brings what was changed elsewhere since the cached data
  const isNewerThan = (cached: FlightSummary | FlightDetail) =>
    flight.version_floor > cached.version_floor ||
    flight.briefing_sequence > cached.briefing_sequence;
  if (patch) {
    patchCached<FlightDetail>(queryClient, detailKey, (detail) =>
      isBriefingSent || isNewerThan(detail)
        ? flight
        : { ...detail, title: flight.title, description: flight.description },
    );
  } else {
    // a query made here would have no way to load, so a flight which was never opened gets none
    queryClient.setQueryData<FlightDetail>(detailKey, (cached) => cached && flight);
  }
  patchCached<FlightList>(queryClient, FLIGHTS_QUERY_KEY, (list) =>
    patchItems(list, (item) => {
      if (item.id !== flightId) {
        return item;
      }
      const isKept =
        item.briefing_sequence > flight.briefing_sequence ||
        (patch !== undefined && !isBriefingSent && !isNewerThan(item));
      if (isKept) {
        return withSavedTitle(item, readNumber);
      }
      // a newer flight than the answer is cached, whose briefing the list has not read
      const { etd_utc, registration_id, registration, alternate_icao } = flight;
      const next =
        flight.briefing_sequence === answer.briefing_sequence
          ? toSummary(flight, withoutReplaced(item))
          : withoutReplaced({ ...item, etd_utc, registration_id, registration, alternate_icao });
      return withSavedTitle(next, readNumber);
    }),
  );
  if (patch) {
    patchCached<BriefingJobList>(queryClient, ACTIVITY_QUERY_KEY, (list) =>
      receiveActivity(
        patchItems(list, (item) =>
          isBriefingSent && item.flight.id === flightId
            ? { ...item, flight: { ...item.flight, etd_utc: flight.etd_utc } }
            : item,
        ),
        readNumber,
      ),
    );
  }
  // the reads from before the save were ended above, so that one which is pending by now may be
  // joined, and each key is read once. This one first, as it restarts what it finds pending
  if (runs.get(flightId)?.view.report?.isReadDue) {
    // sent before a profile was saved or another save got no answer, so that it may not know of it
    void readAndRecord([flightId], queryClient);
  }
  invalidateOutdated(queryClient, flightId);
  // without a briefing there is no rating that an earlier failure would have to degrade
  if (received.isCurrent && !flight.latest_snapshot && (!patch || isBriefingSent)) {
    clearFlightFailure(flightId);
  }
  const join = { cancelRefetch: false };
  if (!patch || isBriefingSent) {
    void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true }, join);
  }
  if (isBriefingSent) {
    void queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY }, join);
  }
  for (const queryKey of pending) {
    void queryClient.refetchQueries({ queryKey, exact: true }, join);
  }
}

export async function saveFlight(
  flightId: string,
  patch: FlightPatch,
  queryClient: QueryClient,
): Promise<FlightDetail> {
  const readNumber = nextReadNumber();
  const answer = unwrapApiResult(
    await inSession(updateFlight({ path: { id: flightId }, body: patch })),
  );
  await storeSavedFlight(queryClient, answer, readNumber, patch);
  return answer;
}

function expiryOnElapsedClock(job: BriefingJob | null): number {
  return performance.now() + Date.parse(job?.expires_at ?? "") - serverNowMs();
}

// what is left of a report from before a change of the flight
function withoutBriefing(
  report: FlightReport,
  versionFloor: number,
  job: BriefingJob | null,
): FlightReport {
  return {
    ...report,
    versionFloor,
    job,
    snapshotId: null,
    refreshFailed: false,
    refreshFailure: null,
  };
}

function adopt(run: Run, report: FlightReport): void {
  const known = run.view.report;
  run.readAgain.clear();
  const { job } = report;
  const isNewRun = known?.job?.id !== job?.id;
  if (isNewRun) {
    stopTimers(run);
    // also without an answer, as for cached data, the silence counts from now
    run.answeredAtMs = performance.now();
    run.expiresAtMs = expiryOnElapsedClock(job);
    run.failedAtMs = Number.NEGATIVE_INFINITY;
    run.overdue = false;
    run.stopped = false;
    run.etag = null;
    run.attempt = 0;
    run.halted = false;
  }
  if (!isActiveRun(job)) {
    stopTimers(run);
  }
  const isSameActiveRun = !isNewRun && isActiveRun(job);
  const hasEnded =
    job !== null && isActiveRun(job) && hasRunExpired(job, runEndNowMs(!isOnline()), !isOnline());
  setView(run, {
    report: withReadState(run, report),
    unknown: isSameActiveRun ? run.view.unknown : null,
    doubt: isSameActiveRun ? run.view.doubt : hasEnded ? "overdue" : null,
    statusCheck: isSameActiveRun ? run.view.statusCheck : null,
    signedOut: isSameActiveRun && run.view.signedOut,
  });
  // also for a run which no view watches, so that an offline end is latched
  if (isActiveRun(job)) {
    listen();
  }
}

function runOf(flightId: string): Run {
  let run = runs.get(flightId);
  if (!run) {
    run = {
      view: IDLE_VIEW,
      answeredAtMs: 0,
      expiresAtMs: 0,
      failedAtMs: Number.NEGATIVE_INFINITY,
      overdue: false,
      stopped: false,
      etag: null,
      attempt: 0,
      halted: false,
      unansweredSaveNumber: 0,
      profiles: null,
      readAgain: new Set(),
      readBehind: new Set(),
      watchers: [],
      controller: null,
    };
    runs.set(flightId, run);
  }
  return run;
}

// keeps the report of the highest floor and, within it, sequence; returns false for an outdated one
function takeIn(flightId: string, report: FlightReport): boolean {
  // before anything else, as an outdated answer too can be the first to tell of a change
  raiseVersionFloor(flightId, report.versionFloor);
  const run = runOf(flightId);
  const known = run.view.report;
  const versionFloor = versionFloorOf(flightId);
  if (report.versionFloor < versionFloor) {
    // never the current one: without another it is kept at its own floor and without its run, so
    // that the next activity answer or read replaces it
    if (!known) {
      adopt(run, withoutBriefing(report, report.versionFloor, null));
    }
    return false;
  }
  if (known && !(report.versionFloor > known.versionFloor) && report.sequence <= known.sequence) {
    // the same sequence means the same content
    return report.sequence === known.sequence;
  }
  adopt(run, report);
  return true;
}

// Whether cached data is from before what is reported. A change of a flight without a briefing does
// not raise the floor, so another run tells of it, but only with a lower sequence: the cleanup of old
// runs changes the run without raising the sequence, and would cause reads without end
function isBehind(cached: FlightSummary | FlightDetail, report: FlightReport): boolean {
  return (
    cached.version_floor < versionFloorOf(cached.id) ||
    (cached.briefing_sequence < report.sequence && cached.briefing_job?.id !== report.job?.id)
  );
}

function isOutdatedBy(cached: FlightSummary | FlightDetail, report: FlightReport): boolean {
  return toFlightReport(cached).snapshotId !== report.snapshotId || isBehind(cached, report);
}

// outdated cached data is reloaded, also while not shown
function invalidateOutdated(queryClient: QueryClient, flightId: string) {
  const run = runs.get(flightId);
  const report = run?.view.report;
  if (!run || !report) {
    return;
  }
  const isOutdated = ({ queryKey, queryHash, state }: Query) => {
    let cached: FlightSummary | FlightDetail | undefined;
    if (queryKey.length === 1) {
      cached = (state.data as FlightList | undefined)?.items.find((entry) => entry.id === flightId);
    } else if (queryKey[1] === flightId) {
      cached = state.data as FlightDetail | undefined;
    }
    if (!cached || !isOutdatedBy(cached, report)) {
      return false;
    }
    const isSameSnapshot = toFlightReport(cached).snapshotId === report.snapshotId;
    if (!isSameSnapshot && cached.briefing_sequence < report.sequence) {
      return true;
    }
    // one read for each floor, briefing and run: an answer which stays as it is is not read without end
    const read = `${queryHash} ${versionFloorOf(flightId)} ${report.snapshotId} ${report.job?.id}`;
    if (run.readBehind.has(read)) {
      return false;
    }
    // a read which is already pending may bring an answer from before
    if (state.fetchStatus === "idle") {
      run.readBehind.add(read);
    }
    return true;
  };
  // collected first: `invalidateQueries` asks the predicate twice, which records what it lets through
  const outdated = new Set(
    queryClient
      .getQueryCache()
      .findAll({ queryKey: FLIGHTS_QUERY_KEY })
      .filter(isOutdated)
      .map(({ queryHash }) => queryHash),
  );
  if (outdated.size > 0) {
    void queryClient.invalidateQueries(
      {
        queryKey: FLIGHTS_QUERY_KEY,
        refetchType: "all",
        predicate: ({ queryHash }) => outdated.has(queryHash),
      },
      // the query which reports this is still fetching and must not be restarted
      { cancelRefetch: false },
    );
  }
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
  isRead: boolean,
): { flight: T; isCurrent: boolean } {
  const isCurrent = takeIn(answer.id, toFlightReport(answer));
  // takeIn has created the run if there was none
  const run = runs.get(answer.id) as Run;
  if (isCurrent) {
    // the answer to a save may arrive late, as after a sleep, and then says nothing about now
    if (isRead) {
      confirm(run);
    }
    check(answer.id, run);
  }
  takeInProfiles(run, answer, readNumber);
  alignCached(queryClient, answer.id, run);
  // for the answer to a save, only once the caller has written it into the caches
  if (isRead) {
    invalidateOutdated(queryClient, answer.id);
  }
  const isOlder = cached !== undefined && cached.briefing_sequence > answer.briefing_sequence;
  const flight = withSavedTitle(withKnownProfiles(isOlder ? cached : answer, run), readNumber);
  const latest = runs.get(answer.id)?.view.report;
  if (!isCurrent && latest && isOutdatedBy(flight, latest)) {
    readAgain(queryClient, answer.id, query);
  }
  return { flight, isCurrent };
}

function receiveDetail(
  queryClient: QueryClient,
  answer: FlightDetail,
  readNumber: number,
  isRead: boolean,
) {
  const cached = queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(answer.id));
  const received = receive(queryClient, answer, cached, "detail", readNumber, isRead);
  const saved = savedTextsSince(answer.id, readNumber);
  return saved
    ? { ...received, flight: { ...received.flight, description: saved.description } }
    : received;
}

export function receiveFlight(queryClient: QueryClient, answer: FlightDetail, readNumber: number) {
  return receiveDetail(queryClient, answer, readNumber, true);
}

export function receiveSavedFlight(
  queryClient: QueryClient,
  answer: FlightDetail,
  readNumber: number,
) {
  return receiveDetail(queryClient, answer, readNumber, false);
}

export function receiveFlightList(
  queryClient: QueryClient,
  list: FlightList,
  readNumber: number,
): FlightList {
  const cached = queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items;
  const items = list.items.map((item) => {
    const previous = cached?.find((flight) => flight.id === item.id);
    const { flight, isCurrent } = receive(queryClient, item, previous, "list", readNumber, true);
    const detail = queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(item.id));
    // this answer confirms the briefing which the failed read of the flight could not
    if (
      isCurrent &&
      getFlightFailureState(item.id)?.kind === "error" &&
      (!detail || !isOutdatedBy(detail, toFlightReport(item)))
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

function countReads(queryKey: readonly string[], queryClient: QueryClient): number {
  return queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0;
}

// also counts an offline abort, which the queries do not record, and a read which was given up
function recordFailedReads(
  flightIds: readonly string[],
  queryClient: QueryClient,
  readsBefore: (queryKey: readonly string[]) => number,
): void {
  const hasFailed = (queryKey: readonly string[]) => {
    const state = queryClient.getQueryState(queryKey);
    // a query which has been read since may be invalidated again, as by a return to the tab
    const isGivenUp =
      state?.isInvalidated &&
      state.fetchStatus === "idle" &&
      state.dataUpdateCount <= readsBefore(queryKey);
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
function readAndRecord(
  flightIds: readonly string[],
  queryClient: QueryClient,
  isSuperseded = () => false,
): Promise<void> {
  const started = currentSession();
  const saveNumber = lastSaveNumber;
  const counts = new Map(
    [...flightIds.map(flightDetailQueryKey), FLIGHTS_QUERY_KEY].map((queryKey) => [
      queryKey.join("/"),
      countReads(queryKey, queryClient),
    ]),
  );
  return reloadFlights(flightIds, queryClient).then(() => {
    // after a later profile save, or unanswered save of the flight, its own reads count
    if (started === currentSession() && saveNumber === lastSaveNumber && !isSuperseded()) {
      recordFailedReads(flightIds, queryClient, (queryKey) => counts.get(queryKey.join("/")) ?? 0);
    }
  });
}

// after a profile save, also one which may only have reached the server: every GREEN is
// unconfirmed until its flight has been read by a request which starts from now on
export async function readAfterProfileSave(queryClient: QueryClient): Promise<void> {
  const saveNumber = nextReadNumber();
  lastSaveNumber = saveNumber;
  for (const run of runs.values()) {
    updateReadState(run);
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
    void readAndRecord(flightIds, queryClient);
  }
}

// a save which got no answer may have changed the flight: its GREEN is unconfirmed until it has been
// read by a request which starts from now on
export async function readAfterUnclearSave(flightId: string, queryClient: QueryClient) {
  // also without a run, so that data from before the save which is taken in later is not GREEN
  const run = runOf(flightId);
  const saveNumber = nextReadNumber();
  run.unansweredSaveNumber = saveNumber;
  updateReadState(run);
  const started = currentSession();
  // a first read which is pending would be joined, and its answer may be from before the save
  await Promise.all(
    [flightDetailQueryKey(flightId), FLIGHTS_QUERY_KEY].map((queryKey) =>
      queryClient.cancelQueries({ queryKey, exact: true }),
    ),
  );
  // a later save makes its own reads, and cancels these, which says nothing about the server
  const isSuperseded = () => run.unansweredSaveNumber !== saveNumber;
  if (started === currentSession() && !isSuperseded()) {
    void readAndRecord([flightId], queryClient, isSuperseded);
  }
}

function isLater(job: BriefingJob, known: BriefingJob | null): boolean {
  return !known || Date.parse(job.enqueued_at) > Date.parse(known.enqueued_at);
}

// whether there may be a briefing from after the known run: a listed one has succeeded since, or
// the list, which is limited, cannot tell as it does not hold that run
function mayBeBriefedSince(
  items: readonly BriefingJobListItem[],
  flightId: string,
  known: BriefingJob | null,
): boolean {
  const jobs = items.filter((item) => item.flight.id === flightId).map((item) => item.job);
  return (
    !jobs.some((job) => job.id === known?.id) ||
    jobs.some(
      (job) =>
        job.state === "succeeded" &&
        (isLater(job, known) || (job.id === known?.id && known.state !== "succeeded")),
    )
  );
}

// a failed refresh of the shown briefing, as the server will report it
function listedRefreshFailure(
  report: FlightReport,
  job: BriefingJob,
  isBriefedSince: boolean,
): RefreshFailure | null {
  if (job.trigger !== "refresh" || report.snapshotId === null || isBriefedSince) {
    return null;
  }
  return job.finished_at
    ? { failed_at: job.finished_at, error_code: job.state === "expired" ? null : job.error_code }
    : null;
}

// the newest listed run which failed without the app knowing of it, also the followed one
function findNewFailure(
  items: readonly BriefingJobListItem[],
  flightId: string,
  known: BriefingJob | null,
): BriefingJob | undefined {
  return items.find(
    ({ flight, job }) =>
      flight.id === flightId &&
      isFailedRun(job) &&
      (isLater(job, known) || (job.id === known?.id && known.state !== job.state)),
  )?.job;
}

// Taken in before the flight is read, so that no view shows the old rating meanwhile. The sequence
// stays, so that the server's next answer replaces this one.
function takeInEnded(
  run: Run,
  report: FlightReport,
  job: BriefingJob,
  isBriefedSince: boolean,
): boolean {
  const known = report.job;
  const isSameRun = known?.id === job.id;
  // the list may be the older answer
  const isOlder = known && Date.parse(job.enqueued_at) < Date.parse(known.enqueued_at);
  if ((isSameRun && known.state === job.state) || isOlder) {
    return false;
  }
  const hasFailed = isFailedRun(job);
  // otherwise there may be a briefing which is not shown yet
  const isSnapshotKept = (hasFailed && !isBriefedSince) || (job.state === "canceled" && isSameRun);
  const failure = hasFailed ? listedRefreshFailure(report, job, isBriefedSince) : null;
  stopTimers(run);
  run.readAgain.clear();
  setView(run, {
    ...IDLE_VIEW,
    report: {
      ...report,
      job,
      refreshFailed: hasFailed || report.refreshFailed,
      refreshFailure: hasFailed ? failure : report.refreshFailure,
      snapshotId: isSnapshotKept ? report.snapshotId : null,
    },
  });
  return true;
}

// the activity list confirms an active run too. A run can also end while only this list is read,
// which leaves the cached flight behind
export function reloadEndedRuns(
  items: readonly BriefingJobListItem[],
  queryClient: QueryClient,
): void {
  const seen = new Set<string>();
  const outdated: string[] = [];
  let isFailureTaken = false;
  for (const { flight } of items) {
    raiseVersionFloor(flight.id, flight.version_floor);
  }
  for (const { flight, job } of items) {
    // the list is newest first
    if (seen.has(flight.id)) {
      continue;
    }
    seen.add(flight.id);
    const run = runs.get(flight.id);
    const report = run?.view.report;
    const versionFloor = versionFloorOf(flight.id);
    // an answer from before a change says nothing about the flight now
    if (!run || !report || flight.version_floor < versionFloor) {
      continue;
    }
    if (report.versionFloor < versionFloor) {
      // changed elsewhere: taken in at once, and the sequence stays, so that the server's next
      // answer replaces this one
      adopt(run, withoutBriefing(report, versionFloor, job));
      outdated.push(flight.id);
    } else if (isActiveRun(job)) {
      if (job.id === report.job?.id) {
        confirm(run);
        check(flight.id, run);
      } else if (isLater(job, report.job)) {
        // started elsewhere; a briefing from a run in between is not shown yet
        const isBriefedSince = mayBeBriefedSince(items, flight.id, report.job);
        const failed = findNewFailure(items, flight.id, report.job);
        adopt(run, {
          ...report,
          job,
          snapshotId: isBriefedSince ? null : report.snapshotId,
          ...(failed && {
            refreshFailed: true,
            refreshFailure: listedRefreshFailure(report, failed, isBriefedSince),
          }),
        });
        confirm(run);
        check(flight.id, run);
        if (isBriefedSince || failed) {
          outdated.push(flight.id);
          isFailureTaken ||= Boolean(failed);
        }
      }
    } else if (takeInEnded(run, report, job, mayBeBriefedSince(items, flight.id, report.job))) {
      outdated.push(flight.id);
      isFailureTaken ||= isFailedRun(job) && Boolean(run.view.report?.refreshFailure);
    }
  }
  if (outdated.length) {
    // a confirmed failure ends no GREEN, so a lost read has to
    const read = isFailureTaken ? readAndRecord : reloadFlights;
    void read(outdated, queryClient);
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
  } else if (isFailedRun(status.briefing_job)) {
    // a confirmed failure ends no GREEN, so a lost read has to
    void readAndRecord([flightId], queryClient);
  } else {
    void reloadFlights([flightId], queryClient);
  }
  return true;
}

// the milliseconds left until the run should have ended; the server's clock, offline the latest known
// time, holds after a sleep, the elapsed one over a changed device clock
function endsInMs(run: Run, graceMs: number, nowMs = runEndNowMs(!isOnline())): number {
  const expiresAt = Date.parse(run.view.report?.job?.expires_at ?? "");
  return Math.min(run.expiresAtMs - performance.now(), expiresAt - nowMs) + graceMs;
}

// always by the server's clock: the polling does not start again, so a device clock which is ahead
// must not end it during an offline moment
function pollingEndsInMs(run: Run): number {
  return endsInMs(run, RUN_END_GRACE_MS, serverNowMs());
}

function endGraceMs(): number {
  return isOnline() ? RUN_END_GRACE_MS : 0;
}

function isPastEnd(run: Run): boolean {
  return !(endsInMs(run, endGraceMs()) > 0);
}

// the backend has swept the run by now, also one which was doubted offline already
function isPollingOver(run: Run): boolean {
  return !(pollingEndsInMs(run) > 0);
}

function isSilent(run: Run): boolean {
  return performance.now() - run.answeredAtMs >= SILENT_RUN_AFTER_MS;
}

// `unknown` is set once the result counts as unknown; until then the app still asks
function setDoubt(run: Run, inDoubt: boolean, unknown: UnknownReason | null): void {
  const doubt = !inDoubt ? null : run.overdue || isPastEnd(run) ? "overdue" : "silent";
  if (run.view.doubt !== doubt || run.view.unknown !== unknown) {
    const statusCheck = doubt ? run.view.statusCheck : null;
    setView(run, { ...run.view, doubt, unknown, statusCheck });
  }
}

// an answer which shows the run as active: it ends the silence only before `expires_at`
function confirm(run: Run): void {
  const job = run.view.report?.job;
  if (!job || !isActiveRun(job)) {
    return;
  }
  const wasInDoubt = run.view.doubt !== null || isSilent(run);
  run.answeredAtMs = performance.now();
  run.expiresAtMs = expiryOnElapsedClock(job);
  run.failedAtMs = Number.NEGATIVE_INFINITY;
  if (run.view.statusCheck === "no_answer") {
    setView(run, { ...run.view, statusCheck: null });
  }
  // once the grace has passed too, `check` and `judge` take over, which ask once first
  if (run.overdue || isPastEnd(run)) {
    return;
  }
  if (wasInDoubt && !(endsInMs(run, 0) > 0)) {
    run.overdue = true;
    setDoubt(run, true, "overdue");
  } else {
    setDoubt(run, false, null);
  }
}

// whether the app has been asking all along, unlike after a hidden page or a sleeping device
function isAskingInVain(run: Run): boolean {
  const interval = getRequestTimeoutMs() + POLL_DELAYS_MS[POLL_DELAYS_MS.length - 1];
  return performance.now() - run.failedAtMs <= interval + LATE_TIMER_SLACK_MS;
}

// GREEN is stale once a limit has passed, and a silent run whose requests have just been failing is
// called that at once: a server which hangs must not delay the notice. Returns whether one has
function doubtIfDue(run: Run): boolean {
  const isDue =
    !run.stopped && (run.overdue ? isPollingOver(run) : isPastEnd(run) || isSilent(run));
  if (isDue) {
    const isKnownSilent = !isPastEnd(run) && isAskingInVain(run);
    setDoubt(run, true, isKnownSilent ? "silent" : run.view.unknown);
  }
  return isDue;
}

// says what the result is, once there is nothing left to wait for
function judge(run: Run): void {
  if (isPastEnd(run)) {
    run.overdue = true;
  }
  if (!run.stopped && isPollingOver(run)) {
    run.stopped = true;
    clearTimeout(run.pollTimer);
    clearTimeout(run.limitTimer);
  }
  const unknown = run.overdue ? "overdue" : isSilent(run) ? "silent" : null;
  setDoubt(run, unknown !== null, unknown);
}

function canAsk(run: Run): boolean {
  return run.watchers.length > 0 && isActiveRun(run.view.report?.job) && !run.halted && isOnline();
}

function askOnce(flightId: string, run: Run): void {
  if (canAsk(run) && !run.controller) {
    void poll(flightId, run);
  }
}

// the next of the two limits which has not passed yet
function armLimit(flightId: string, run: Run): void {
  clearTimeout(run.limitTimer);
  if (run.stopped) {
    return;
  }
  // after the offline end only the end of the polling is left
  const limits = run.overdue
    ? [pollingEndsInMs(run)]
    : [run.answeredAtMs + SILENT_RUN_AFTER_MS - performance.now(), endsInMs(run, endGraceMs())];
  const waits = limits.filter((wait) => wait > 0);
  if (waits.length) {
    run.limitTimer = setTimeout(() => check(flightId, run), Math.min(...waits));
  }
}

// once a limit has passed, the app asks once before it calls the result unknown
function check(flightId: string, run: Run): void {
  if (runs.get(flightId) !== run || !isActiveRun(run.view.report?.job)) {
    return;
  }
  if (doubtIfDue(run)) {
    // with a view, ask, or say at once what is known where asking is not possible; without one, leave
    // both to whoever looks next
    if (canAsk(run)) {
      askOnce(flightId, run);
    } else if (run.watchers.length) {
      judge(run);
    }
  }
  armLimit(flightId, run);
}

function schedulePoll(flightId: string, run: Run): void {
  clearTimeout(run.pollTimer);
  if (runs.get(flightId) !== run || run.stopped || run.controller || !canAsk(run)) {
    return;
  }
  const delay = POLL_DELAYS_MS[Math.min(run.attempt, POLL_DELAYS_MS.length - 1)];
  run.pollTimer = setTimeout(() => void poll(flightId, run), delay);
}

// whether the last request of it brought an answer; null where that says nothing
async function poll(flightId: string, run: Run): Promise<boolean | null> {
  clearTimeout(run.pollTimer);
  run.controller?.abort();
  const controller = new AbortController();
  run.controller = controller;
  run.attempt += 1;
  // after a sleep this timer can fire before the limit's, and then this is the one question
  doubtIfDue(run);
  const wasInDoubt = run.view.doubt !== null;
  const wasOver = isPollingOver(run);
  const result = await getBriefingStatus({
    path: { id: flightId },
    headers: run.etag ? { "If-None-Match": run.etag } : undefined,
    signal: controller.signal,
  }).catch(() => null);
  const queryClient = run.watchers[0];
  if (controller.signal.aborted || runs.get(flightId) !== run || !queryClient) {
    return null;
  }
  run.controller = null;
  const status = result?.response?.status;
  let isAnswered = false;
  let flightRead: Promise<void> | undefined;
  if (status === 404 || status === 401) {
    // polling ends, but the limits still apply, so that the run does not stay active for good
    run.halted = true;
    if (status === 404) {
      flightRead = readAndRecord([flightId], queryClient);
    } else {
      setView(run, { ...run.view, signedOut: true });
    }
  } else if (status === 200 && result?.data) {
    // the tag of an outdated answer would keep the server from sending the current one
    isAnswered = applyStatus(flightId, result.data, queryClient);
    run.etag = isAnswered ? (result.response?.headers.get("ETag") ?? null) : null;
  } else if (status === 304 && run.etag) {
    isAnswered = true;
  }
  if (!isActiveRun(run.view.report?.job)) {
    return null;
  }
  if (isAnswered) {
    confirm(run);
  } else {
    run.failedAtMs = performance.now();
  }
  // a request which was sent before a doubt arose, as before the device slept, does not count as
  // the one question, however it ended
  const isNewDoubt = !wasInDoubt && (isPastEnd(run) || isSilent(run));
  if (canAsk(run) && !run.stopped && (isNewDoubt || (!wasOver && isPollingOver(run)))) {
    setDoubt(run, true, run.view.unknown);
    return poll(flightId, run);
  }
  judge(run);
  armLimit(flightId, run);
  schedulePoll(flightId, run);
  if (flightRead !== undefined) {
    // the status is unknown; after the read the run may turn out to have ended or gone
    await flightRead;
    if (!isActiveRun(run.view.report?.job)) {
      return null;
    }
    // no read has confirmed the run since the 404
    if (run.failedAtMs !== Number.NEGATIVE_INFINITY) {
      return false;
    }
    run.halted = false;
    schedulePoll(flightId, run);
    return true;
  }
  return run.halted ? null : isAnswered;
}

// running limits stay: a reconnect or a new view does not start them anew
function start(flightId: string, run: Run, atOnce = false): void {
  stopPolling(run);
  if (!run.watchers.length || !isActiveRun(run.view.report?.job)) {
    return;
  }
  check(flightId, run);
  if (atOnce) {
    askOnce(flightId, run);
  } else {
    schedulePoll(flightId, run);
  }
}

// the pilot's status check: one request at once, and polling goes on after it unless it is over.
// Returns what `poll` does
export async function resumeBriefingRun(flightId: string): Promise<boolean | null> {
  const run = runs.get(flightId);
  if (!run?.watchers.length || !isActiveRun(run.view.report?.job) || !isOnline()) {
    return null;
  }
  stopPolling(run);
  run.attempt = 0;
  run.halted = false;
  setView(run, { ...run.view, statusCheck: "pending", signedOut: false });
  const isAnswered = await poll(flightId, run);
  // unless the doubt ended or a new run started meanwhile
  if (run.view.statusCheck === "pending") {
    const statusCheck = isAnswered === null ? null : isAnswered ? "running" : "no_answer";
    setView(run, { ...run.view, statusCheck });
  }
  return isAnswered;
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

// after a new sign-in; the limits stay, and a run which should have ended is asked for once
export function resumeSignedOutRuns(): void {
  if (!isOnline()) {
    return;
  }
  for (const [flightId, run] of runs) {
    if (run.view.signedOut) {
      run.halted = false;
      setView(run, { ...run.view, signedOut: false });
      start(flightId, run, true);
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
    } else {
      if (run.view.unknown) {
        run.halted = false;
      }
      // the timers may not have run while the page was hidden or the device asleep
      check(flightId, run);
      if (run.view.doubt) {
        askOnce(flightId, run);
      }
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
  // offline ends the polling but not the limits
  window.addEventListener("offline", () => {
    for (const [flightId, run] of runs) {
      start(flightId, run);
    }
  });
  window.addEventListener("online", () => {
    for (const [flightId, run] of runs) {
      // offline the end came without its grace, also for a run which nobody watched meanwhile
      if (isActiveRun(run.view.report?.job) && !(endsInMs(run, 0) > 0)) {
        run.overdue = true;
        setDoubt(run, true, run.view.unknown);
      }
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
      // the limit timer stays, so that the limits pass also while nobody looks
      stopPolling(run);
    }
  };
}

// a run which is under way and followed speaks for itself
export function isRunFollowed(
  run: Pick<ReturnType<typeof useBriefingRun>, "job" | "paused" | "doubt">,
  isInDoubt: boolean,
): boolean {
  return isActiveRun(run.job) && !run.paused && run.doubt === null && !isInDoubt;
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
  let report = view.report;
  if (!report && shown) {
    report = toFlightReport(withoutReplaced(shown));
    // also then a read may be due, as after a save which got no answer, or one of the profiles
    report = withReadState(
      runs.get(flightId) ?? { profiles: null, unansweredSaveNumber: 0 },
      report,
    );
  }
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
    unknown: isViewOfRun ? view.unknown : null,
    doubt: isViewOfRun ? view.doubt : null,
    statusCheck: isViewOfRun ? view.statusCheck : null,
    signedOut: isViewOfRun && view.signedOut,
    isOffline,
    // reconnecting does not help a pilot who is signed out
    paused: !active ? null : view.signedOut ? "signed_out" : isOffline ? "offline" : null,
  };
}

// one answer for the page and the lists; offline nobody can ask, so the limits alone decide
export function resultUnknownReason(
  run: { unknown: UnknownReason | null; doubt: UnknownReason | null; isOffline: boolean },
  trust: { isRunInDoubt: boolean },
): UnknownReason | null {
  if (run.unknown || !(run.isOffline && trust.isRunInDoubt)) {
    return run.unknown;
  }
  // without a doubt of the poller the trust found the end passed
  return run.doubt ?? "overdue";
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

// a refused session, account or security token, a full queue, missing reference data and an offline
// abort leave nothing to read
export function isNothingToRead(error: unknown): boolean {
  return (
    isOfflineNetworkFailure(error) ||
    isApiErrorStatus(error, 401) ||
    isApiErrorCode(error, "csrf_rejected") ||
    isApiErrorCode(error, "account_not_allowed") ||
    isApiErrorCode(error, "briefing_queue_full") ||
    isApiErrorCode(error, "reference_data_missing")
  );
}

export function cancelFailureMessage(error: unknown, name: string): string {
  const subject = isolate(name);
  if (isNotSentError(error)) {
    return `The app is offline, so the check of ${subject} was not canceled and is still running.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return sessionExpiredFailure(`The check of ${subject}`, "canceled", "cancel");
  }
  if (isApiErrorStatus(error, 404)) {
    return `The check of ${subject} was not canceled, as the check or the flight no longer exists.`;
  }
  return `Could not cancel the check of ${subject}. ${explainErrorCode(error) ?? "It may still be running."}`;
}

// whether the check stays offered after a refused refresh
export function canCheckAgain(error: unknown): boolean {
  return !(isGone(error) || isApiErrorCode(error, "account_not_allowed"));
}

// whether trying the same again can help. New reference data can bring an aerodrome back, which the
// check finds, not a retry of this failure
export function canRetryRefresh(error: unknown): boolean {
  return canCheckAgain(error) && !isApiErrorCode(error, "aerodrome_not_found");
}

// the error of a run whose aerodrome left the reference data. New reference data can bring it back, so
// a refresh stays possible, but it is not offered as a retry of this failure
export function isAerodromeGone(job: BriefingJob | null | undefined): boolean {
  return isFailedRun(job) && job?.error_code === "aerodrome_not_found";
}

const REFRESH_CAUSES: Record<BriefingJobErrorCode, string> = {
  aerodrome_not_found: "An aerodrome is missing from the reference data.",
  inputs_changed: "The flight or its data changed during the refresh.",
  internal_error: "The server hit an error.",
  lease_expired: "The refresh was interrupted.",
  weather_unavailable: "The weather service could not be reached.",
  worker_shutdown: "The refresh was interrupted.",
};
export const UNKNOWN_RUN_ERROR = "The check did not finish.";

// why a refresh failed; null is an expired run
export function describeRefreshCause(code: BriefingJobErrorCode | null): string {
  if (code === null) {
    return "The refresh took too long and was stopped.";
  }
  // a newer server may send a code which this app does not know
  return REFRESH_CAUSES[code] ?? UNKNOWN_RUN_ERROR;
}

export function goneAerodromeMessage(aerodrome: string | null | undefined): string {
  const name = aerodrome ? `Aerodrome ${aerodrome}` : "The aerodrome";
  return `${isolate(name)} is no longer in the reference data, so this flight cannot be checked.`;
}

export function refreshFailureMessage(error: unknown): string {
  if (isApiErrorCode(error, "aerodrome_not_found")) {
    return "The aerodrome is no longer in the reference data, so no new briefing is possible.";
  }
  const queueFull = describeQueueFull(error, "the refresh was not started");
  if (queueFull) {
    return queueFull;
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
  const subject = isolate(name);
  if (isApiErrorStatus(error, 401)) {
    return `Could not refresh ${subject}, as your session expired. Sign in again and refresh it again.`;
  }
  if (isGone(error)) {
    return noLongerExists(subject);
  }
  if (isApiErrorCode(error, "refresh_cooldown")) {
    const seconds = error instanceof ApiRequestError ? error.retryAfterSeconds : null;
    return `${subject} was checked just now. Try again ${seconds ? `in ${seconds} s` : "later"}.`;
  }
  if (isUnanswered(error)) {
    return `A check of ${subject} may have started. Open the flight to see.`;
  }
  const reason = refreshFailureMessage(error);
  return `Could not refresh ${subject}. ${reason === RUN_FAILED_MESSAGE ? "Open the flight to try again." : reason}`;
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
      void readAndRecord([flightId], queryClient);
    }
    throw error;
  }
  // an accepted run confirms nothing: a degradation stays
  stopFlightRetrying(flightId);
  await storeSavedFlight(queryClient, answer.flight, readNumber);
  return answer;
}

// a flight which is not shown is read once it is opened again, also while its data is young
function outdateFlightDetails(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({
    queryKey: FLIGHTS_QUERY_KEY,
    predicate: (query) => query.queryKey.length > 1,
    refetchType: "none",
  });
}

// on a return to the tab, whatever their age: the list, also while not shown, and an open flight
export function readFlightsAgain(queryClient: QueryClient): void {
  outdateFlightDetails(queryClient);
  void queryClient.refetchQueries({
    queryKey: FLIGHTS_QUERY_KEY,
    predicate: (query) => query.queryKey.length === 1 || query.isActive(),
  });
}

// for a return to the tab whose reads could not be made
export function recordUnreadFlights(queryClient: QueryClient): void {
  for (const query of queryClient.getQueryCache().findAll({ queryKey: FLIGHTS_QUERY_KEY })) {
    const flightId = query.queryKey[1];
    if (query.queryKey.length === 1 && query.state.data !== undefined) {
      recordListOnlineFailure("Could not load your flights.");
    } else if (
      typeof flightId === "string" &&
      (query.state.data !== undefined || query.isActive()) &&
      getFlightFailureState(flightId)?.kind !== "not_found"
    ) {
      recordFlightOnlineFailure(flightId, "error", "Could not load the briefing from the server.");
    }
  }
  outdateFlightDetails(queryClient);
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
  versionFloors.delete(flightId);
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
  versionFloors.clear();
  lastSaveNumber = 0;
  endSession();
  notify();
}
