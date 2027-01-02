import { useSyncExternalStore } from "react";

import type {
  BriefingJob,
  BriefingSnapshotDetail,
  BriefingStatus,
  ChangedProfile,
  Finding,
  FlightDetail,
  FlightSummary,
  Rating,
  RefreshFailure,
  SnapshotChangeItem,
} from "@/api";

import {
  type EffectiveDirection,
  type EffectiveRating,
  earliestWeatherEnd,
  getEffectiveAutoDirection,
  getEffectiveFindingRating,
  hasGreenAerodromeWithoutCheck,
  isGreenWithoutCheck,
  isSnapshotClockBehind,
} from "@/components/aviation/staleness";
import type { AppRatingSubType } from "@/components/aviation/types";
import {
  deviceClockLagMs,
  getApiErrorStatus,
  isApiErrorStatus,
  isOfflineAbortError,
  isReadAgain,
  latestNowMs,
  serverNowMs,
  toServerTimeMs,
} from "@/lib/api-client";
import {
  CLOCK_SKEW_TOLERANCE_MS,
  type DateInput,
  isDeviceClockBehind,
  type TimeDisplay,
  tryFormatSinceToday,
} from "@/lib/time";

type TrustFailureKind = "error" | "unauthorized" | "not_found";
type TrustFailureSource = "refresh" | "fetch";

export interface OnlineFailureState {
  kind: TrustFailureKind;
  message: string;
  failedAtMs: number;
  retrying: boolean;
  source?: TrustFailureSource;
  isTimeout?: boolean;
}

type TrustBannerMode = "none" | "offline" | "refresh_failed" | "session_expired" | "not_found";

interface ResolveFlightTrustInput {
  flightId: string;
  snapshot?: BriefingSnapshotDetail | null;
  summary?: FlightSummary | null;
  nowMs: number;
  isOffline: boolean;
  isSessionExpired?: boolean;
  timeDisplay?: TimeDisplay;
  failureState?: OnlineFailureState | null;
  listFailureState?: OnlineFailureState | null;
  report?: FlightReport | null;
  // the poller doubts the run, whatever the device clock says now
  isInDoubt?: boolean;
}

// what one server answer says about a flight's runs; a higher sequence is newer
export interface FlightReport {
  sequence: number;
  // the snapshot, and the report, are of the flight as it was with this `version_floor`
  versionFloor: number;
  snapshotId: string | null;
  job: BriefingJob | null;
  refreshFailed: boolean;
  // set for a failed refresh which the server confirms; it ends no GREEN
  refreshFailure?: RefreshFailure | null;
  // profiles which changed after the latest snapshot; a status does not say
  changedProfiles?: ChangedProfile[];
  // the flight was not read since a profile was saved or a save of the flight got no answer
  isReadDue?: boolean;
}

export function toFlightReport(
  answer: FlightSummary | FlightDetail | BriefingStatus,
): FlightReport {
  // a detail carries the snapshot, a list entry and a status carry its ID
  const snapshotId =
    (answer as FlightDetail).latest_snapshot?.id ?? (answer as BriefingStatus).latest_snapshot_id;
  return {
    sequence: answer.briefing_sequence,
    versionFloor: answer.version_floor,
    snapshotId: snapshotId ?? null,
    job: answer.briefing_job,
    refreshFailed: answer.refresh_failed,
    refreshFailure: answer.refresh_failure,
    changedProfiles: (answer as FlightSummary).changed_profiles,
  };
}

export interface ResolvedFlightTrust {
  canShowGreen: boolean;
  forceStale: boolean;
  isClockBehind: boolean;
  isStale: boolean;
  bannerMode: TrustBannerMode;
  isRetrying: boolean;
  hasPriorOnlineFailure: boolean;
  isTimeoutFailure: boolean;
  // the server has reported another latest snapshot than the one shown
  isOutdated: boolean;
  // the server has not confirmed the active run for too long, or it should have ended
  isRunInDoubt: boolean;
  errorMessage: string | null;
  asOfLabel: string;
  failureSource: TrustFailureSource | null;
  // the confirmed failed refresh of the shown briefing, for its note alone
  refreshFailure: RefreshFailure | null;
  changedProfiles: ChangedProfile[];
  // the flight was not read since a profile was saved or a save of the flight got no answer
  isReadDue: boolean;
  // nothing but changed profiles or an unanswered save forces the staleness
  isForcedByProfilesOnly: boolean;
}

interface ResolveListTrustInput {
  nowMs: number;
  isOffline: boolean;
  isSessionExpired?: boolean;
  dataUpdatedAt?: number | null;
  timeDisplay?: TimeDisplay;
  listFailure?: OnlineFailureState | null;
}

interface ResolvedListTrust {
  forceStale: boolean;
  bannerMode: "none" | "offline" | "refresh_failed" | "session_expired";
  isRetrying: boolean;
  hasPriorOnlineFailure: boolean;
  errorMessage: string | null;
  asOfLabel: string;
}

export interface EffectiveSummaryDirection {
  rating: Rating;
  subType: AppRatingSubType | null;
  hasExceedsRed: boolean;
  isStale: boolean;
  isClockBehind: boolean;
  isExpired: boolean;
  isCheckedInTime: boolean;
  isEndUnknown: boolean;
  // the end of the weather data of the briefing once it has passed, else null
  expiredAt: string | null;
}

// the notice that it takes longer, from `enqueued_at` on the server's clock; it changes no rating
export const SLOW_RUN_AFTER_MS = 60_000;
// without an answer which confirms the run, on the clock of performance.now()
export const SILENT_RUN_AFTER_MS = 120_000;
// past `expires_at` on the server's clock; covers the sweep of the backend, which runs every 15 s
export const RUN_END_GRACE_MS = 30_000;
export const RUN_FAILED_MESSAGE = "Could not refresh the briefing.";

export function isActiveRun(job: BriefingJob | null | undefined): boolean {
  return job?.state === "queued" || job?.state === "running";
}

export function isFailedRun(job: BriefingJob | null | undefined): boolean {
  return job?.state === "failed" || job?.state === "expired";
}

// the time by which a run ends: online the server's, offline the latest known one, which never goes
// back
export function runEndNowMs(isOffline: boolean, deviceMs = Date.now()): number {
  return isOffline ? latestNowMs(deviceMs) : serverNowMs(deviceMs);
}

// offline nobody can tell how the run ended, so there is no grace
export function hasRunExpired(job: BriefingJob, serverNowMs: number, isOffline: boolean): boolean {
  // an end which cannot be read counts as passed
  return !(serverNowMs < Date.parse(job.expires_at) + (isOffline ? 0 : RUN_END_GRACE_MS));
}

// a failed run which the server does not confirm as a failed refresh of the briefing
export function isUnconfirmedFailure({
  refreshFailed,
  refreshFailure,
  job,
}: FlightReport): boolean {
  return !refreshFailure && (refreshFailed || isFailedRun(job));
}

// derived from what the server reports, so that a reload or a cached list keeps the degradation
function resolveServerFailure(
  report: FlightReport,
  nowMs: number,
  isTimeout: boolean,
): OnlineFailureState | null {
  if (!isTimeout && !isUnconfirmedFailure(report)) {
    return null;
  }
  return {
    kind: "error",
    message: RUN_FAILED_MESSAGE,
    failedAtMs: nowMs,
    retrying: false,
    source: "refresh",
    isTimeout,
  };
}

const flightFailures = new Map<string, OnlineFailureState>();
let listFailure: OnlineFailureState | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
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

export function getFlightFailureState(flightId: string): OnlineFailureState | null {
  if (!flightId) {
    return null;
  }
  return flightFailures.get(flightId) ?? null;
}

export function getListFailureState(): OnlineFailureState | null {
  return listFailure;
}

export function useFlightFailureState(flightId: string): OnlineFailureState | null {
  return useSyncExternalStore(
    subscribe,
    () => getFlightFailureState(flightId),
    () => null,
  );
}

export function useListFailureState(): OnlineFailureState | null {
  return useSyncExternalStore(subscribe, getListFailureState, () => null);
}

export function recordFlightOnlineFailure(
  flightId: string,
  kind: TrustFailureKind,
  message: string,
): void {
  if (!flightId) {
    return;
  }
  flightFailures.set(flightId, {
    kind,
    message,
    failedAtMs: Date.now(),
    retrying: false,
    source: "fetch",
  });
  notifyListeners();
}

export function markFlightRetrying(flightId: string): void {
  if (!flightId) {
    return;
  }
  const existing = flightFailures.get(flightId);
  if (!existing || existing.retrying) {
    return;
  }
  flightFailures.set(flightId, {
    ...existing,
    retrying: true,
  });
  notifyListeners();
}

export function stopFlightRetrying(flightId: string): void {
  if (!flightId) {
    return;
  }
  const existing = flightFailures.get(flightId);
  if (!existing?.retrying) {
    return;
  }
  flightFailures.set(flightId, {
    ...existing,
    retrying: false,
  });
  notifyListeners();
}

export function clearFlightFailure(flightId: string): void {
  if (!flightId || !flightFailures.has(flightId)) {
    return;
  }
  flightFailures.delete(flightId);
  notifyListeners();
}

export function recordListOnlineFailure(
  message: string,
  kind: "error" | "unauthorized" = "error",
  failedAtMs = Date.now(),
): void {
  listFailure = {
    kind,
    message,
    failedAtMs,
    retrying: false,
    source: "fetch",
  };
  notifyListeners();
}

export function markListRetrying(): void {
  if (!listFailure || listFailure.retrying) {
    return;
  }
  listFailure = {
    ...listFailure,
    retrying: true,
  };
  notifyListeners();
}

export function stopListRetrying(): void {
  if (!listFailure?.retrying) {
    return;
  }
  listFailure = {
    ...listFailure,
    retrying: false,
  };
  notifyListeners();
}

export function clearListFailure(): void {
  if (listFailure === null) {
    return;
  }
  listFailure = null;
  notifyListeners();
}

export function resetBriefingTrustStore(): void {
  flightFailures.clear();
  listFailure = null;
  notifyListeners();
}

export function isOfflineNetworkFailure(error: unknown, offlineOverride?: boolean): boolean {
  if (isOfflineAbortError(error)) {
    return true;
  }
  const offline = offlineOverride ?? (typeof navigator !== "undefined" ? !navigator.onLine : false);
  if (!offline) {
    return false;
  }
  const apiStatus = getApiErrorStatus(error);
  if (apiStatus !== null && apiStatus > 0) {
    return false;
  }
  if (typeof error === "object" && error !== null) {
    if ("status" in error && typeof error.status === "number" && error.status > 0) {
      return false;
    }
    if (
      "response" in error &&
      typeof error.response === "object" &&
      error.response !== null &&
      "status" in error.response &&
      typeof error.response.status === "number" &&
      error.response.status > 0
    ) {
      return false;
    }
  }
  return true;
}

export function formatAsOfLabel(
  timestamp: DateInput | null | undefined,
  timeDisplay: TimeDisplay = "utc",
  // on the server's clock
  nowMs = serverNowMs(),
): string {
  if (timestamp === null || timestamp === undefined || timestamp === 0 || timestamp === "") {
    return "";
  }
  try {
    // data of an earlier day carries its date
    const iso = new Date(timestamp).toISOString();
    return tryFormatSinceToday(iso, nowMs, timeDisplay);
  } catch {
    return "";
  }
}

export function resolveEffectiveFindingRating(
  finding: Finding,
  deviceNow: Date,
  forceStale = false,
  isCheckedInTime = false,
): EffectiveRating {
  return getEffectiveFindingRating(finding, deviceNow, forceStale, isCheckedInTime);
}

export function resolveFlightTrust({
  snapshot = null,
  summary = null,
  nowMs,
  isOffline,
  isSessionExpired = false,
  timeDisplay = "utc",
  failureState = null,
  listFailureState = null,
  report = summary ? toFlightReport(summary) : null,
  isInDoubt = false,
}: ResolveFlightTrustInput): ResolvedFlightTrust {
  const deviceNow = new Date(nowMs);
  const shownId = snapshot?.id ?? summary?.latest_snapshot_id ?? null;
  const job = report?.job;
  const isRunInDoubt =
    job != null &&
    isActiveRun(job) &&
    (isInDoubt || hasRunExpired(job, runEndNowMs(isOffline, nowMs), isOffline));
  const serverFailure =
    shownId && report ? resolveServerFailure(report, nowMs, isRunInDoubt) : null;
  // a failed read does not hide the unconfirmed failure which the server reports
  const effectiveFailure =
    failureState?.kind === "error" && serverFailure && report && isUnconfirmedFailure(report)
      ? { ...serverFailure, retrying: failureState.retrying }
      : (failureState ?? serverFailure ?? listFailureState ?? null);

  // `nowMs` may be old, as after a sleep, which must not make newer data look like a clock behind
  const latestNow = new Date(latestNowMs(nowMs));
  // the two checks of the data's times are the only protection when no answer had a `Date`
  const summaryClockBehind = summary
    ? isDeviceClockBehind(summary.oldest_input_at, latestNow) ||
      isDeviceClockBehind(summary.latest_snapshot_created_at, latestNow)
    : false;
  const snapshotClockBehind = snapshot ? isSnapshotClockBehind(snapshot, latestNow) : false;
  const isClockBehind =
    deviceClockLagMs() > CLOCK_SKEW_TOLERANCE_MS || summaryClockBehind || snapshotClockBehind;

  const hasSessionFailure = isSessionExpired || effectiveFailure?.kind === "unauthorized";
  const hasOnlineFailure = effectiveFailure !== null;
  const outdated = report !== null && report.snapshotId !== shownId;
  const changedProfiles = report?.changedProfiles ?? [];
  // no failure: the rating only holds for the profiles and the flight which the briefing used
  const isReadDue = Boolean(report?.isReadDue);
  const isProfileOutdated = changedProfiles.length > 0 || isReadDue;
  const isForcedOtherwise = isClockBehind || hasOnlineFailure || hasSessionFailure || outdated;
  const forceStale = isForcedOtherwise || isProfileOutdated;

  let isStale = forceStale;
  let greenBlockedByStaleness = forceStale;

  if (!forceStale && snapshot) {
    const checkFindings = snapshot.findings.filter((finding) => finding.kind === "check");
    const evaluated = checkFindings.map((finding) => ({
      finding,
      effective: resolveEffectiveFindingRating(finding, deviceNow, false, snapshot.checked_in_time),
    }));
    const anyGreenStale = evaluated.some(
      ({ finding, effective }) =>
        finding.rating === "green" &&
        effective.rating === "purple" &&
        effective.subType === "stale" &&
        effective.isStale,
    );
    const anyFindingStale = evaluated.some(({ effective }) => effective.isStale);
    const hasNoGreenCheck =
      isGreenWithoutCheck(snapshot.auto_direction, snapshot.findings) ||
      hasGreenAerodromeWithoutCheck(snapshot);
    isStale = anyFindingStale || hasNoGreenCheck;
    greenBlockedByStaleness = anyGreenStale || hasNoGreenCheck;
  } else if (!forceStale && summary) {
    const end = summary.earliest_stale_at;
    const isGreen = summary.auto_direction?.rating === "green";
    // an end which cannot be read has passed
    const isPassed = Boolean(end) && !(latestNowMs(nowMs) < Date.parse(end ?? ""));
    // a GREEN without a known end is not known to hold at any time
    isStale = isPassed || isUnknownEnd(end) || (isGreen && !end);
    greenBlockedByStaleness =
      isGreen &&
      (!end || (isPassed && (!summary.checked_in_time || Number.isNaN(Date.parse(end)))));
  }

  let bannerMode: TrustBannerMode = "none";
  if (effectiveFailure?.kind === "not_found") {
    bannerMode = "not_found";
  } else if (hasSessionFailure) {
    bannerMode = "session_expired";
  } else if (isOffline) {
    bannerMode = "offline";
  } else if (effectiveFailure?.kind === "error") {
    bannerMode = "refresh_failed";
  }

  const asOfSource =
    snapshot?.oldest_input_at ??
    snapshot?.created_at ??
    summary?.oldest_input_at ??
    summary?.latest_snapshot_created_at ??
    summary?.updated_at ??
    null;

  return {
    canShowGreen: !greenBlockedByStaleness,
    forceStale,
    isClockBehind,
    isStale,
    bannerMode,
    isRetrying: !isOffline && Boolean(effectiveFailure?.retrying),
    hasPriorOnlineFailure: effectiveFailure?.kind === "error",
    isTimeoutFailure: effectiveFailure?.kind === "error" && Boolean(effectiveFailure.isTimeout),
    isOutdated: outdated,
    isRunInDoubt,
    errorMessage: effectiveFailure?.kind === "error" ? effectiveFailure.message : null,
    asOfLabel: formatAsOfLabel(asOfSource, timeDisplay, serverNowMs(nowMs)),
    failureSource: effectiveFailure?.source ?? null,
    refreshFailure: shownId && !outdated ? (report?.refreshFailure ?? null) : null,
    changedProfiles,
    isReadDue,
    isForcedByProfilesOnly: isProfileOutdated && !isForcedOtherwise,
  };
}

export function resolveListTrust({
  isOffline,
  isSessionExpired = false,
  dataUpdatedAt = null,
  timeDisplay = "utc",
  listFailure: currentListFailure = null,
}: ResolveListTrustInput): ResolvedListTrust {
  const hasSessionFailure = isSessionExpired || currentListFailure?.kind === "unauthorized";
  const hasOnlineFailure = currentListFailure !== null;
  const forceStale = hasOnlineFailure || hasSessionFailure;

  let bannerMode: ResolvedListTrust["bannerMode"] = "none";
  if (hasSessionFailure) {
    bannerMode = "session_expired";
  } else if (isOffline) {
    bannerMode = "offline";
  } else if (currentListFailure?.kind === "error") {
    bannerMode = "refresh_failed";
  }

  return {
    forceStale,
    bannerMode,
    isRetrying: !isOffline && Boolean(currentListFailure?.retrying),
    hasPriorOnlineFailure: currentListFailure?.kind === "error",
    errorMessage: currentListFailure?.kind === "error" ? currentListFailure.message : null,
    asOfLabel: formatAsOfLabel(
      dataUpdatedAt ? toServerTimeMs(dataUpdatedAt) : dataUpdatedAt,
      timeDisplay,
    ),
  };
}

// the causes of a list without entries, which must stay apart
type ListState = "loading" | "unavailable" | "failed" | "empty" | "listed";

export function resolveListState(
  // undefined while the list was never read
  count: number | undefined,
  loadError: unknown,
  trust: Pick<ResolvedListTrust, "bannerMode" | "hasPriorOnlineFailure">,
  isPaused: boolean,
  // a read which runs with a session
  isReading: boolean,
): ListState {
  // what an expired session has left is not the answer anymore once it is read again
  const isExpiredList = isReading && trust.bannerMode === "session_expired";
  if (!count && (isExpiredList || isReadAgain(loadError, isReading))) {
    return "loading";
  }
  if (count === undefined) {
    if (isPaused || trust.bannerMode === "offline" || trust.bannerMode === "session_expired") {
      return "unavailable";
    }
    // a failure which is recorded while the silent retry still runs is not the answer yet
    return loadError !== null ? "failed" : "loading";
  }
  if (count > 0) {
    return "listed";
  }
  // only a read which did not fail since confirms that there is nothing
  if (isApiErrorStatus(loadError, 401)) {
    return "unavailable";
  }
  if (!trust.hasPriorOnlineFailure) {
    return "empty";
  }
  // offline and without a session nothing can be tried again, which one notice says
  return trust.bannerMode === "offline" || trust.bannerMode === "session_expired"
    ? "unavailable"
    : "failed";
}

export function resolveEffectiveAutoDirection(
  snapshot: BriefingSnapshotDetail,
  deviceNow: Date,
  trust: Pick<ResolvedFlightTrust, "forceStale">,
): EffectiveDirection {
  const checkFindings = snapshot.findings.filter((finding) => finding.kind === "check");
  const evaluated = checkFindings.map((finding) => ({
    finding,
    effective: resolveEffectiveFindingRating(
      finding,
      deviceNow,
      trust.forceStale,
      snapshot.checked_in_time,
    ),
  }));
  const direction = getEffectiveAutoDirection(snapshot.auto_direction, evaluated, trust.forceStale);
  if (!hasGreenAerodromeWithoutCheck(snapshot)) {
    return direction;
  }
  // nothing says how long that GREEN holds: the whole is stale, and only a GREEN changes its rating
  return direction.rating === "green"
    ? { rating: "purple", subType: "stale", isStale: true, isExpired: true }
    : { ...direction, isStale: true, isExpired: true };
}

const WAS_GREEN = "was GREEN";

function formatEffectiveRatingLabel(effective: {
  rating: string | null;
  subType: string | null;
}): string {
  if (effective.rating === "purple" && effective.subType === "stale") {
    return WAS_GREEN;
  }
  if (effective.rating === "purple" && effective.subType) {
    return `PURPLE · ${effective.subType}`;
  }
  return effective.rating ? effective.rating.toUpperCase() : "UNKNOWN";
}

export function resolveEffectiveChangeTo(
  change: SnapshotChangeItem,
  effectiveDirection: EffectiveDirection,
  evaluatedFindings: ReadonlyArray<{ finding: Finding; effective: EffectiveRating }>,
  forceStale: boolean,
): string {
  if (change.to.trim().toUpperCase() !== "GREEN") {
    return change.to;
  }

  if (change.subject === "flight") {
    if (effectiveDirection.rating !== "green") {
      return formatEffectiveRatingLabel(effectiveDirection);
    }
    return forceStale ? WAS_GREEN : change.to;
  }

  if (change.check_code) {
    // the two ends of a round trip share their code; a finding without a role is of a quick check
    const matched = evaluatedFindings.find(
      ({ finding }) =>
        finding.subject === change.subject &&
        (finding.subject_role ?? "quick_check") === (change.subject_role ?? "quick_check") &&
        finding.check_code === change.check_code,
    );
    if (matched) {
      if (matched.effective.rating !== "green") {
        return formatEffectiveRatingLabel(matched.effective);
      }
      return forceStale ? WAS_GREEN : change.to;
    }
  }

  if (forceStale || effectiveDirection.isStale) {
    return WAS_GREEN;
  }

  return change.to;
}

interface SummaryOptions {
  cachedDetail?: FlightDetail;
  report?: FlightReport | null;
  forceStale?: boolean;
  flightFailure?: OnlineFailureState | null;
  listFailure?: OnlineFailureState | null;
  isOffline?: boolean;
  isSessionExpired?: boolean;
  isInDoubt?: boolean;
}

// a listed end which is missing or cannot be read, unlike null, which says that there is none
function isUnknownEnd(end: string | null | undefined): boolean {
  return end !== null && Number.isNaN(Date.parse(end ?? ""));
}

// one resolution for both, so that a list row's label and chip cannot disagree
export function resolveSummaryTrust(
  flight: FlightSummary,
  deviceNow: Date,
  options?: SummaryOptions,
): { trust: ResolvedFlightTrust; effective: EffectiveSummaryDirection | null } {
  const cachedDetail = options?.cachedDetail;
  const cachedSnapshot =
    cachedDetail?.latest_snapshot && cachedDetail.latest_snapshot.id === flight.latest_snapshot_id
      ? cachedDetail.latest_snapshot
      : null;

  const trust = resolveFlightTrust({
    flightId: flight.id,
    snapshot: cachedSnapshot,
    summary: flight,
    nowMs: deviceNow.getTime(),
    isOffline: options?.isOffline ?? false,
    isSessionExpired: options?.isSessionExpired ?? false,
    failureState: options?.flightFailure ?? null,
    listFailureState: options?.listFailure ?? null,
    report: options?.report ?? toFlightReport(flight),
    isInDoubt: options?.isInDoubt,
  });

  if (!flight.latest_snapshot_id || !flight.auto_direction) {
    return { trust, effective: null };
  }

  const degradeGreenToStale = trust.forceStale || Boolean(options?.forceStale);

  const isEndUnknown = !cachedSnapshot && isUnknownEnd(flight.earliest_stale_at);
  const end = cachedSnapshot
    ? (earliestWeatherEnd(cachedSnapshot.findings)?.iso ?? null)
    : isEndUnknown
      ? null
      : (flight.earliest_stale_at ?? null);
  const expiredAt = end && !(latestNowMs(deviceNow.getTime()) < Date.parse(end)) ? end : null;
  // a cached briefing and the list can be of different reads, so both have to say it
  const isCheckedInTime = flight.checked_in_time && (cachedSnapshot?.checked_in_time ?? true);

  if (cachedSnapshot) {
    // as the flight page, so that the two cannot differ
    const effective = resolveEffectiveAutoDirection(
      { ...cachedSnapshot, checked_in_time: isCheckedInTime },
      deviceNow,
      { forceStale: degradeGreenToStale },
    );
    const hasExceedsRed = cachedSnapshot.findings.some(
      (finding) => finding.kind === "check" && finding.exceeds_red,
    );
    return {
      trust,
      effective: {
        rating: effective.rating,
        subType: effective.subType,
        hasExceedsRed,
        isStale: effective.isStale,
        isClockBehind: trust.isClockBehind,
        isExpired: effective.isExpired,
        isCheckedInTime,
        isEndUnknown,
        expiredAt,
      },
    };
  }

  const hasExceedsRed = Boolean(flight.has_exceeds_red);
  const isStale = degradeGreenToStale || trust.isStale;

  const isDegraded =
    flight.auto_direction.rating === "green" && (degradeGreenToStale || !trust.canShowGreen);
  return {
    trust,
    effective: {
      rating: isDegraded ? "purple" : flight.auto_direction.rating,
      subType: isDegraded ? "stale" : (flight.auto_direction.sub_type ?? null),
      hasExceedsRed,
      isStale,
      isClockBehind: trust.isClockBehind,
      isExpired: degradeGreenToStale || isEndUnknown || expiredAt !== null,
      isCheckedInTime,
      isEndUnknown,
      expiredAt,
    },
  };
}
