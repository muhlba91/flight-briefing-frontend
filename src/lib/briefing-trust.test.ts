import { afterEach, describe, expect, test } from "vitest";

import type { BriefingJobState, BriefingSnapshotDetail, FlightSummary } from "@/api";
import {
  clearFlightFailure,
  clearListFailure,
  getFlightFailureState,
  getListFailureState,
  handleFlightFetchSuccess,
  isOfflineNetworkFailure,
  markFlightRetrying,
  markListRetrying,
  RESULT_UNKNOWN_AFTER_MS,
  recordFlightOnlineFailure,
  recordListOnlineFailure,
  resetBriefingTrustStore,
  resolveEffectiveAutoDirection,
  resolveEffectiveChangeTo,
  resolveEffectiveFindingRating,
  resolveEffectiveSummaryDirection,
  resolveFlightTrust,
  resolveListTrust,
  stopFlightRetrying,
  stopListRetrying,
} from "@/lib/briefing-trust";
import { makeRun } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";

function makeSnapshot(overrides?: Partial<BriefingSnapshotDetail>): BriefingSnapshotDetail {
  return {
    id: "00000000-0000-4000-8000-000000000801",
    created_at: "2026-12-26T09:05:00Z",
    trigger: "create",
    overall: { rating: "green" },
    auto_direction: { rating: "green" },
    inputs_status: {
      degraded_checks: 0,
      missing_inputs: [],
      later_phase_count: 6,
      summary: "All weather inputs current.",
    },
    oldest_input_at: "2026-12-26T09:00:00Z",
    inputs: [
      {
        id: "in-1",
        source: "metar",
        subject: "LZA1",
        station_icao: "LZA2",
        station_category: "reference",
        status: "ok",
        issued_at: "2026-12-26T08:50:00Z",
        fetched_at: "2026-12-26T09:00:00Z",
        payload: "METAR LZA2 260850Z 31006KT 9999 FEW045 04/M02 Q1022",
      },
    ],
    findings: [
      {
        id: "f-vis",
        kind: "check",
        check_code: "visibility",
        subject: "LZA1",
        rating: "green",
        basis: "legal",
        exceeds_red: false,
        reason: "Visibility 10 km",
        stale_at: "2026-12-26T10:20:00Z",
        input_ids: ["in-1"],
      },
    ],
    not_checked: [],
    references: [],
    ...overrides,
  };
}

function makeSummary(overrides?: Partial<FlightSummary>): FlightSummary {
  return {
    id: FLIGHT_ID,
    title: "Quick check: LZA1",
    target_aerodrome: "LZA1",
    etd_utc: "2026-12-26T10:00:00Z",
    keep: false,
    briefing_job: null,
    refreshing: false,
    refresh_failed: false,
    briefing_sequence: 1,
    created_at: "2026-12-26T09:00:00Z",
    updated_at: "2026-12-26T09:00:00Z",
    latest_snapshot_id: "00000000-0000-4000-8000-000000000801",
    latest_snapshot_created_at: "2026-12-26T09:05:00Z",
    overall: { rating: "green" },
    auto_direction: { rating: "green" },
    oldest_input_at: "2026-12-26T09:00:00Z",
    earliest_green_stale_at: "2026-12-26T10:20:00Z",
    has_exceeds_red: false,
    ...overrides,
  };
}

afterEach(() => {
  resetBriefingTrustStore();
});

describe("briefing-trust store and resolver", () => {
  test("offline alone keeps GREEN while data is fresh, shows Offline as of label, and degrades once stale or clock-skewed", () => {
    const snapshot = makeSnapshot();
    const freshOffline = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: true,
      failureState: null,
    });

    expect(freshOffline.canShowGreen).toBe(true);
    expect(freshOffline.forceStale).toBe(false);
    expect(freshOffline.bannerMode).toBe("offline");
    expect(freshOffline.asOfLabel).toBe("0900Z");

    const staleOffline = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: Date.parse("2026-12-26T10:25:00Z"),
      isOffline: true,
      failureState: null,
    });

    expect(staleOffline.canShowGreen).toBe(false);
    expect(staleOffline.forceStale).toBe(false);
    expect(staleOffline.isStale).toBe(true);
    expect(staleOffline.bannerMode).toBe("offline");

    const clockSkewOffline = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: Date.parse("2026-12-26T08:50:00Z"),
      isOffline: true,
      failureState: null,
    });

    expect(clockSkewOffline.canShowGreen).toBe(false);
    expect(clockSkewOffline.forceStale).toBe(true);
    expect(clockSkewOffline.isClockBehind).toBe(true);
  });

  test("online failure degrades GREEN and stays active while retrying until fetch succeeds", () => {
    const snapshot = makeSnapshot();
    recordFlightOnlineFailure(FLIGHT_ID, "error", "upstream weather 500", {
      source: "refresh",
      snapshotIdAtFailure: snapshot.id,
    });

    const failedState = getFlightFailureState(FLIGHT_ID);
    expect(failedState).toMatchObject({
      kind: "error",
      message: "upstream weather 500",
      retrying: false,
    });

    const failedTrust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: false,
      failureState: failedState,
    });
    expect(failedTrust.canShowGreen).toBe(false);
    expect(failedTrust.forceStale).toBe(true);
    expect(failedTrust.bannerMode).toBe("refresh_failed");
    expect(failedTrust.isRetrying).toBe(false);
    expect(failedTrust.errorMessage).toBe("upstream weather 500");

    markFlightRetrying(FLIGHT_ID);
    const retryingState = getFlightFailureState(FLIGHT_ID);
    expect(retryingState).toMatchObject({
      kind: "error",
      message: "upstream weather 500",
      retrying: true,
    });

    const retryingTrust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: false,
      failureState: retryingState,
    });
    expect(retryingTrust.canShowGreen).toBe(false);
    expect(retryingTrust.forceStale).toBe(true);
    expect(retryingTrust.bannerMode).toBe("refresh_failed");
    expect(retryingTrust.isRetrying).toBe(true);

    // a GET returning the same old snapshot does not clear a manual Refresh failure
    handleFlightFetchSuccess(FLIGHT_ID, snapshot.id);
    expect(getFlightFailureState(FLIGHT_ID)).not.toBeNull();

    // explicit clear (after Refresh succeeds) clears failure and restores GREEN
    clearFlightFailure(FLIGHT_ID);
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();

    const recoveredTrust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: false,
      failureState: getFlightFailureState(FLIGHT_ID),
    });
    expect(recoveredTrust.canShowGreen).toBe(true);
    expect(recoveredTrust.forceStale).toBe(false);
    expect(recoveredTrust.bannerMode).toBe("none");
  });

  test("list failure degrades summary rows and stays active while retrying until clearListFailure", () => {
    const summary = makeSummary();
    recordListOnlineFailure("flights backend down");
    expect(getListFailureState()).toMatchObject({
      kind: "error",
      message: "flights backend down",
      retrying: false,
    });

    const degraded = resolveEffectiveSummaryDirection(summary, new Date("2026-12-26T09:15:00Z"), {
      listFailure: getListFailureState(),
    });
    expect(degraded).toMatchObject({
      rating: "purple",
      subType: "stale",
      isStale: true,
    });

    markListRetrying();
    const listTrust = resolveListTrust({
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: false,
      dataUpdatedAt: Date.parse("2026-12-26T09:05:00Z"),
      listFailure: getListFailureState(),
    });
    expect(listTrust.bannerMode).toBe("refresh_failed");
    expect(listTrust.forceStale).toBe(true);
    expect(listTrust.isRetrying).toBe(true);

    clearListFailure();
    const recovered = resolveEffectiveSummaryDirection(summary, new Date("2026-12-26T09:15:00Z"), {
      listFailure: getListFailureState(),
    });
    expect(recovered).toMatchObject({
      rating: "green",
      subType: null,
      isStale: false,
    });
  });

  test("derives effective direction, finding ratings, and change-since-mark targets from trust", () => {
    const snapshot = makeSnapshot();
    const now = new Date("2026-12-26T09:15:00Z");
    recordFlightOnlineFailure(FLIGHT_ID, "error", "refresh timeout");
    const trust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: now.getTime(),
      isOffline: false,
      failureState: getFlightFailureState(FLIGHT_ID),
    });

    const evaluated = snapshot.findings.map((finding) => ({
      finding,
      effective: resolveEffectiveFindingRating(finding, now, trust.forceStale),
    }));
    const direction = resolveEffectiveAutoDirection(snapshot, now, trust);

    expect(evaluated[0]?.effective).toEqual({
      rating: "purple",
      subType: "stale",
      isStale: true,
    });
    expect(direction).toEqual({
      rating: "purple",
      subType: "stale",
      isStale: true,
    });
    expect(
      resolveEffectiveChangeTo(
        { subject: "flight", label: "Overall direction", from: "AMBER", to: "GREEN" },
        direction,
        evaluated,
        trust.forceStale,
      ),
    ).toBe("PURPLE · stale");
  });

  test("treats network failures while offline as offline rather than online failure", () => {
    expect(isOfflineNetworkFailure(new TypeError("Failed to fetch"), true)).toBe(true);
    expect(isOfflineNetworkFailure(new TypeError("Failed to fetch"), false)).toBe(false);
    expect(isOfflineNetworkFailure({ status: 500 }, true)).toBe(false);
  });

  test("preserves refresh source and snapshotIdAtFailure across an intervening online GET failure", () => {
    const snapshot = makeSnapshot({ id: "snap-1" });
    recordFlightOnlineFailure(FLIGHT_ID, "error", "refresh 500", {
      source: "refresh",
      snapshotIdAtFailure: "snap-1",
    });

    // intervening GET failure must not downgrade source from refresh to fetch
    recordFlightOnlineFailure(FLIGHT_ID, "error", "get 500", {
      source: "fetch",
    });

    expect(getFlightFailureState(FLIGHT_ID)).toMatchObject({
      kind: "error",
      source: "refresh",
      snapshotIdAtFailure: "snap-1",
    });

    // subsequent GET returning the same old snapshot still cannot clear the failed Refresh
    handleFlightFetchSuccess(FLIGHT_ID, "snap-1");
    const stillFailed = getFlightFailureState(FLIGHT_ID);
    expect(stillFailed).not.toBeNull();
    expect(stillFailed?.source).toBe("refresh");

    const trust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: false,
      failureState: stillFailed,
    });
    expect(trust.canShowGreen).toBe(false);
    expect(trust.forceStale).toBe(true);
    expect(trust.bannerMode).toBe("refresh_failed");
  });

  test("stopFlightRetrying and stopListRetrying clear retrying without clearing the active failure", () => {
    recordFlightOnlineFailure(FLIGHT_ID, "error", "refresh 500", { source: "refresh" });
    markFlightRetrying(FLIGHT_ID);
    expect(getFlightFailureState(FLIGHT_ID)?.retrying).toBe(true);

    stopFlightRetrying(FLIGHT_ID);
    expect(getFlightFailureState(FLIGHT_ID)).toMatchObject({
      kind: "error",
      message: "refresh 500",
      retrying: false,
    });

    recordListOnlineFailure("list 500");
    markListRetrying();
    expect(getListFailureState()?.retrying).toBe(true);

    stopListRetrying();
    expect(getListFailureState()).toMatchObject({
      kind: "error",
      message: "list 500",
      retrying: false,
    });
  });

  test("resolves a single offline banner while preserving degraded staleness when offline after an online failure", () => {
    const snapshot = makeSnapshot();
    recordFlightOnlineFailure(FLIGHT_ID, "error", "Could not refresh the briefing.", {
      source: "refresh",
      snapshotIdAtFailure: snapshot.id,
    });
    markFlightRetrying(FLIGHT_ID);

    const offlineFlightTrust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: true,
      failureState: getFlightFailureState(FLIGHT_ID),
    });

    expect(offlineFlightTrust.bannerMode).toBe("offline");
    expect(offlineFlightTrust.hasPriorOnlineFailure).toBe(true);
    expect(offlineFlightTrust.forceStale).toBe(true);
    expect(offlineFlightTrust.canShowGreen).toBe(false);
    expect(offlineFlightTrust.isRetrying).toBe(false);

    recordListOnlineFailure("Could not load your flights.");
    markListRetrying();
    const offlineListTrust = resolveListTrust({
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: true,
      dataUpdatedAt: Date.parse("2026-12-26T09:05:00Z"),
      listFailure: getListFailureState(),
    });

    expect(offlineListTrust.bannerMode).toBe("offline");
    expect(offlineListTrust.hasPriorOnlineFailure).toBe(true);
    expect(offlineListTrust.forceStale).toBe(true);
    expect(offlineListTrust.isRetrying).toBe(false);
  });

  test("handleFlightFetchSuccess clears failed manual refresh only when snapshot ID advances", () => {
    recordFlightOnlineFailure(FLIGHT_ID, "error", "refresh failed", {
      source: "refresh",
      snapshotIdAtFailure: "snap-1",
    });

    handleFlightFetchSuccess(FLIGHT_ID, "snap-1");
    expect(getFlightFailureState(FLIGHT_ID)).not.toBeNull();

    handleFlightFetchSuccess(FLIGHT_ID, "snap-2");
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();

    // null -> null also stays failed until a real snapshot exists
    recordFlightOnlineFailure(FLIGHT_ID, "error", "refresh failed", {
      source: "refresh",
      snapshotIdAtFailure: null,
    });
    handleFlightFetchSuccess(FLIGHT_ID, null);
    expect(getFlightFailureState(FLIGHT_ID)).not.toBeNull();

    handleFlightFetchSuccess(FLIGHT_ID, "snap-1");
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });
});

describe("degradation derived from what the server reports", () => {
  const nowMs = Date.parse("2026-12-26T09:10:00Z");

  function resolve(state: BriefingJobState, ageMs = 0, isOffline = false, refreshFailed = false) {
    const enqueuedAt = new Date(nowMs - ageMs).toISOString();
    return resolveEffectiveSummaryDirection(
      makeSummary({
        briefing_job: makeRun(state, { enqueued_at: enqueuedAt }),
        refresh_failed: refreshFailed,
        briefing_sequence: 1,
      }),
      new Date(nowMs),
      { isOffline },
    )?.rating;
  }

  test.each(["queued", "running", "canceled", "failed"] as const)(
    "degrades GREEN after a failed refresh while the newest run is %s",
    (state) => {
      expect(resolve(state, 0, false, true)).toBe("purple");
    },
  );

  test.each(["queued", "running"] as const)("degrades GREEN for a %s run past 2 min", (state) => {
    expect(resolve(state, RESULT_UNKNOWN_AFTER_MS - 1)).toBe("green");
    expect(resolve(state, RESULT_UNKNOWN_AFTER_MS)).toBe("purple");
    expect(resolve(state, RESULT_UNKNOWN_AFTER_MS - 1, true)).toBe("green");
    expect(resolve(state, RESULT_UNKNOWN_AFTER_MS, true)).toBe("purple");
  });

  test.each(["succeeded", "canceled"] as const)("keeps GREEN for a %s run", (state) => {
    expect(resolve(state, RESULT_UNKNOWN_AFTER_MS)).toBe("green");
  });
});

describe("a refresh failure which only the app knows", () => {
  test.each(["unauthorized", "not_found", "error"] as const)(
    "outlasts a %s read and the good read which follows",
    (kind) => {
      recordFlightOnlineFailure("flight", "error", "refused", {
        source: "refresh",
        snapshotIdAtFailure: "v1",
      });
      recordFlightOnlineFailure("flight", kind, "no read", { source: "fetch" });

      handleFlightFetchSuccess("flight", "v1");

      expect(getFlightFailureState("flight")).toMatchObject({ kind: "error", source: "refresh" });
    },
  );
});
