import { useSyncExternalStore } from "react";

import type {
  BriefingJob,
  BriefingSnapshotDetail,
  BriefingStatus,
  Finding,
  FlightDetail,
  FlightSummary,
  Rating,
  RatingSubType,
  SnapshotChangeItem,
} from "@/api";
import {
  type EffectiveDirection,
  type EffectiveRating,
  getEffectiveAutoDirection,
  getEffectiveFindingRating,
  isSnapshotClockBehind,
} from "@/components/aviation/staleness";
import {
  getApiErrorStatus,
  isOfflineAbortError,
  latestNowMs,
  toServerTimeMs,
} from "@/lib/api-client";
import {
  CLOCK_SKEW_TOLERANCE_MS,
  type DateInput,
  formatAviationTime,
  isDeviceClockBehind,
  type TimeDisplay,
} from "@/lib/time";

export type TrustFailureKind = "error" | "unauthorized" | "not_found";
export type TrustFailureSource = "refresh" | "fetch";

export interface OnlineFailureState {
  kind: TrustFailureKind;
  message: string;
  failedAtMs: number;
  retrying: boolean;
  source?: TrustFailureSource;
  snapshotIdAtFailure?: string | null;
  isTimeout?: boolean;
}

export interface RecordFailureOptions {
  source?: TrustFailureSource;
  snapshotIdAtFailure?: string | null;
  failedAtMs?: number;
  isTimeout?: boolean;
}

export type TrustBannerMode =
  "none" | "offline" | "refresh_failed" | "session_expired" | "not_found";

export interface ResolveFlightTrustInput {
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
  // the run passed the limit, whatever the device clock says now
  isOverdue?: boolean;
}

// what one server answer says about a flight's runs; a higher sequence is newer
export interface FlightReport {
  sequence: number;
  snapshotId: string | null;
  job: BriefingJob | null;
  refreshFailed: boolean;
}

export function toFlightReport(
  answer: FlightSummary | FlightDetail | BriefingStatus,
): FlightReport {
  // a detail carries the snapshot, a list entry and a status carry its ID
  const snapshotId =
    (answer as FlightDetail).latest_snapshot?.id ?? (answer as BriefingStatus).latest_snapshot_id;
  return {
    sequence: answer.briefing_sequence,
    snapshotId: snapshotId ?? null,
    job: answer.briefing_job,
    refreshFailed: answer.refresh_failed,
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
  // the active run is older than the limit, online or offline
  isRunOverdue: boolean;
  errorMessage: string | null;
  asOfLabel: string;
  failureSource: TrustFailureSource | null;
}

export interface ResolveListTrustInput {
  nowMs: number;
  isOffline: boolean;
  isSessionExpired?: boolean;
  dataUpdatedAt?: number | null;
  timeDisplay?: TimeDisplay;
  listFailure?: OnlineFailureState | null;
}

export interface ResolvedListTrust {
  forceStale: boolean;
  bannerMode: "none" | "offline" | "refresh_failed" | "session_expired";
  isRetrying: boolean;
  hasPriorOnlineFailure: boolean;
  errorMessage: string | null;
  asOfLabel: string;
}

export interface EffectiveSummaryDirection {
  rating: Rating;
  subType: RatingSubType | null;
  hasExceedsRed: boolean;
  isStale: boolean;
  isClockBehind: boolean;
}

// after this long without a final state the result of a run is unknown
export const RESULT_UNKNOWN_AFTER_MS = 120_000;
export const RUN_FAILED_MESSAGE = "Could not refresh the briefing.";

export function isActiveRun(job: BriefingJob | null | undefined): boolean {
  return job?.state === "queued" || job?.state === "running";
}

export function isFailedRun(job: BriefingJob | null | undefined): boolean {
  return job?.state === "failed" || job?.state === "expired";
}

export function isReportedFailure({ refreshFailed, job }: FlightReport): boolean {
  return refreshFailed || isFailedRun(job);
}

// derived from what the server reports, so that a reload or a cached list keeps the degradation
function resolveServerFailure(
  report: FlightReport,
  nowMs: number,
  isTimeout: boolean,
): OnlineFailureState | null {
  if (!isTimeout && !isReportedFailure(report)) {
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
  options?: RecordFailureOptions,
): void {
  if (!flightId) {
    return;
  }
  const previous = flightFailures.get(flightId);
  // only the app knows a failed refresh, so that a failed read or session must not replace it
  const preserveRefreshSource = previous?.source === "refresh";
  flightFailures.set(flightId, {
    kind,
    message,
    failedAtMs: options?.failedAtMs ?? Date.now(),
    retrying: false,
    source: preserveRefreshSource ? "refresh" : (options?.source ?? previous?.source ?? "fetch"),
    snapshotIdAtFailure: preserveRefreshSource
      ? (previous.snapshotIdAtFailure ?? null)
      : options?.snapshotIdAtFailure !== undefined
        ? options.snapshotIdAtFailure
        : (previous?.snapshotIdAtFailure ?? null),
    isTimeout:
      options?.isTimeout !== undefined
        ? options.isTimeout
        : preserveRefreshSource
          ? Boolean(previous.isTimeout)
          : false,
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

export function handleFlightFetchSuccess(flightId: string, snapshotId: string | null): void {
  if (!flightId) {
    return;
  }
  const existing = flightFailures.get(flightId);
  if (!existing) {
    return;
  }
  // a GET returning the exact same snapshot does not resolve a failed manual weather Refresh
  if (existing.source === "refresh" && snapshotId === (existing.snapshotIdAtFailure ?? null)) {
    // the read succeeded, which ends a session or read failure on top of the failed refresh
    if (existing.retrying || existing.kind !== "error") {
      const message = existing.kind === "error" ? existing.message : RUN_FAILED_MESSAGE;
      flightFailures.set(flightId, { ...existing, kind: "error", message, retrying: false });
      notifyListeners();
    }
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
): string {
  if (timestamp === null || timestamp === undefined || timestamp === 0 || timestamp === "") {
    return "";
  }
  try {
    return formatAviationTime(timestamp, timeDisplay);
  } catch {
    return "";
  }
}

export function resolveEffectiveFindingRating(
  finding: Finding,
  deviceNow: Date,
  forceStale = false,
): EffectiveRating {
  return getEffectiveFindingRating(finding, deviceNow, forceStale);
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
  isOverdue = false,
}: ResolveFlightTrustInput): ResolvedFlightTrust {
  const deviceNow = new Date(nowMs);
  const shownId = snapshot?.id ?? summary?.latest_snapshot_id ?? null;
  const job = report?.job;
  const isRunOverdue =
    job != null &&
    isActiveRun(job) &&
    (isOverdue || toServerTimeMs(nowMs) - Date.parse(job.enqueued_at) >= RESULT_UNKNOWN_AFTER_MS);
  const serverFailure =
    shownId && report ? resolveServerFailure(report, nowMs, isRunOverdue) : null;
  // a failed read does not hide the failed refresh which the server reports
  const effectiveFailure =
    failureState?.source === "fetch" &&
    failureState.kind === "error" &&
    serverFailure &&
    report &&
    isReportedFailure(report)
      ? { ...serverFailure, retrying: failureState.retrying }
      : (failureState ?? serverFailure ?? listFailureState ?? null);

  const summaryClockBehind = summary
    ? isDeviceClockBehind(summary.oldest_input_at, deviceNow) ||
      isDeviceClockBehind(summary.latest_snapshot_created_at, deviceNow)
    : false;
  const snapshotClockBehind = snapshot ? isSnapshotClockBehind(snapshot, deviceNow) : false;
  const isClockBehind =
    toServerTimeMs(nowMs) - nowMs > CLOCK_SKEW_TOLERANCE_MS ||
    summaryClockBehind ||
    snapshotClockBehind;

  const hasSessionFailure = isSessionExpired || effectiveFailure?.kind === "unauthorized";
  const hasOnlineFailure = effectiveFailure !== null;
  const outdated = report !== null && report.snapshotId !== shownId;
  const forceStale = isClockBehind || hasOnlineFailure || hasSessionFailure || outdated;

  let isStale = forceStale;
  let greenBlockedByStaleness = forceStale;

  if (!forceStale && snapshot) {
    const checkFindings = snapshot.findings.filter((finding) => finding.kind === "check");
    const evaluated = checkFindings.map((finding) => ({
      finding,
      effective: resolveEffectiveFindingRating(finding, deviceNow, false),
    }));
    const anyGreenStale = evaluated.some(
      ({ finding, effective }) =>
        finding.rating === "green" &&
        effective.rating === "purple" &&
        effective.subType === "stale" &&
        effective.isStale,
    );
    const anyFindingStale = evaluated.some(({ effective }) => effective.isStale);
    isStale = anyFindingStale;
    greenBlockedByStaleness = anyGreenStale;
  } else if (!forceStale && summary) {
    if (summary.earliest_green_stale_at) {
      const parsed = Date.parse(summary.earliest_green_stale_at);
      if (Number.isNaN(parsed) || latestNowMs(nowMs) >= parsed) {
        isStale = true;
        greenBlockedByStaleness = true;
      }
    }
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
    isRunOverdue,
    errorMessage: effectiveFailure?.kind === "error" ? effectiveFailure.message : null,
    asOfLabel: formatAsOfLabel(asOfSource, timeDisplay),
    failureSource: effectiveFailure?.source ?? null,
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
    asOfLabel: formatAsOfLabel(dataUpdatedAt, timeDisplay),
  };
}

export function resolveEffectiveAutoDirection(
  snapshot: BriefingSnapshotDetail,
  deviceNow: Date,
  trust: Pick<ResolvedFlightTrust, "forceStale">,
): EffectiveDirection {
  const checkFindings = snapshot.findings.filter((finding) => finding.kind === "check");
  const evaluated = checkFindings.map((finding) => ({
    finding,
    effective: resolveEffectiveFindingRating(finding, deviceNow, trust.forceStale),
  }));
  return getEffectiveAutoDirection(snapshot.auto_direction, evaluated, trust.forceStale);
}

function formatEffectiveRatingLabel(effective: {
  rating: string | null;
  subType: string | null;
}): string {
  if (effective.rating === "purple" && effective.subType === "stale") {
    return "PURPLE · stale";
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
    return forceStale ? "PURPLE · stale" : change.to;
  }

  if (change.check_code) {
    const matched = evaluatedFindings.find(
      ({ finding }) =>
        finding.subject === change.subject && finding.check_code === change.check_code,
    );
    if (matched) {
      if (matched.effective.rating !== "green") {
        return formatEffectiveRatingLabel(matched.effective);
      }
      return forceStale ? "PURPLE · stale" : change.to;
    }
  }

  if (forceStale || effectiveDirection.isStale) {
    return "PURPLE · stale";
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
  isOverdue?: boolean;
}

export function resolveEffectiveSummaryDirection(
  flight: FlightSummary,
  deviceNow: Date,
  options?: SummaryOptions,
): EffectiveSummaryDirection | null {
  return resolveSummaryTrust(flight, deviceNow, options).effective;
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
    isOverdue: options?.isOverdue,
  });

  if (!flight.latest_snapshot_id || !flight.auto_direction) {
    return { trust, effective: null };
  }

  const degradeGreenToStale = trust.forceStale || Boolean(options?.forceStale);

  if (cachedSnapshot) {
    const evaluated = cachedSnapshot.findings.map((finding) => ({
      finding,
      effective: resolveEffectiveFindingRating(finding, deviceNow, degradeGreenToStale),
    }));
    const effective = getEffectiveAutoDirection(
      cachedSnapshot.auto_direction,
      evaluated,
      degradeGreenToStale,
    );
    const hasExceedsRed = cachedSnapshot.findings.some((finding) => finding.exceeds_red);
    return {
      trust,
      effective: {
        rating: effective.rating,
        subType: effective.subType,
        hasExceedsRed,
        isStale: effective.isStale,
        isClockBehind: trust.isClockBehind,
      },
    };
  }

  const hasExceedsRed = Boolean(flight.has_exceeds_red);
  const isStale = degradeGreenToStale || trust.isStale;

  const isDegraded = flight.auto_direction.rating === "green" && isStale;
  return {
    trust,
    effective: {
      rating: isDegraded ? "purple" : flight.auto_direction.rating,
      subType: isDegraded ? "stale" : (flight.auto_direction.sub_type ?? null),
      hasExceedsRed,
      isStale,
      isClockBehind: trust.isClockBehind,
    },
  };
}
