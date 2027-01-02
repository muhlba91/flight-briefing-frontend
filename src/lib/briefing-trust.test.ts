import { afterEach, describe, expect, test } from "vitest";

import type {
  BriefingJobState,
  BriefingSnapshotDetail,
  ChangedProfile,
  FlightSummary,
} from "@/api";
import { resetServerTime } from "@/lib/api-client";
import {
  clearFlightFailure,
  clearListFailure,
  getFlightFailureState,
  getListFailureState,
  isOfflineNetworkFailure,
  markFlightRetrying,
  markListRetrying,
  RUN_END_GRACE_MS,
  recordFlightOnlineFailure,
  recordListOnlineFailure,
  resetBriefingTrustStore,
  resolveEffectiveAutoDirection,
  resolveEffectiveChangeTo,
  resolveEffectiveFindingRating,
  resolveFlightTrust,
  resolveListTrust,
  resolveSummaryTrust,
  stopFlightRetrying,
  stopListRetrying,
  toFlightReport,
} from "@/lib/briefing-trust";
import { makeRouteFinding, makeRouteFlight, makeRouteSnapshot } from "@/test/route";
import { makeRun } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";

function makeSnapshot(overrides?: Partial<BriefingSnapshotDetail>): BriefingSnapshotDetail {
  return {
    id: "00000000-0000-4000-8000-000000000801",
    created_at: "2026-12-26T09:05:00Z",
    trigger: "create",
    checked_in_time: false,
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
        subject_role: "quick_check",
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
    sources: [],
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
    refresh_failure: null,
    changed_profiles: [],
    briefing_sequence: 1,
    version_floor: 0,
    created_at: "2026-12-26T09:00:00Z",
    updated_at: "2026-12-26T09:00:00Z",
    latest_snapshot_id: "00000000-0000-4000-8000-000000000801",
    latest_snapshot_created_at: "2026-12-26T09:05:00Z",
    overall: { rating: "green" },
    auto_direction: { rating: "green" },
    oldest_input_at: "2026-12-26T09:00:00Z",
    earliest_stale_at: "2026-12-26T10:20:00Z",
    has_exceeds_red: false,
    checked_in_time: false,
    ...overrides,
  };
}

afterEach(() => {
  resetBriefingTrustStore();
});

function summaryDirection(...args: Parameters<typeof resolveSummaryTrust>) {
  return resolveSummaryTrust(...args).effective;
}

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

    // the app remembers the latest time it has seen, and this is an earlier reading
    resetServerTime();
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

  test.each([
    ["no check finding", []],
    ["an amber check finding only", [{ ...makeSnapshot().findings[0], rating: "amber" as const }]],
  ])("ends a GREEN direction of a cached snapshot with %s", (_name, findings) => {
    const trust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot: makeSnapshot({ findings }),
      nowMs: Date.parse("2026-12-26T09:10:00Z"),
      isOffline: false,
    });

    expect(trust.isStale).toBe(true);
    expect(trust.canShowGreen).toBe(false);
  });

  test("online failure degrades GREEN and stays active while retrying until fetch succeeds", () => {
    const snapshot = makeSnapshot();
    recordFlightOnlineFailure(FLIGHT_ID, "error", "upstream weather 500");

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

    // explicit clear (after a read succeeds) clears failure and restores GREEN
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

    const degraded = summaryDirection(summary, new Date("2026-12-26T09:15:00Z"), {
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
    const recovered = summaryDirection(summary, new Date("2026-12-26T09:15:00Z"), {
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
    expect(direction).toMatchObject({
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
    ).toBe("was GREEN");
  });

  test("treats network failures while offline as offline rather than online failure", () => {
    expect(isOfflineNetworkFailure(new TypeError("Failed to fetch"), true)).toBe(true);
    expect(isOfflineNetworkFailure(new TypeError("Failed to fetch"), false)).toBe(false);
    expect(isOfflineNetworkFailure({ status: 500 }, true)).toBe(false);
  });

  test("stopFlightRetrying and stopListRetrying clear retrying without clearing the active failure", () => {
    recordFlightOnlineFailure(FLIGHT_ID, "error", "refresh 500");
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
    recordFlightOnlineFailure(FLIGHT_ID, "error", "Could not refresh the briefing.");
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
});

describe("degradation derived from what the server reports", () => {
  const nowMs = Date.parse("2026-12-26T09:10:00Z");
  // from `enqueued_at` to `expires_at` of makeRun
  const RUN_MS = 360_000;

  function resolve(state: BriefingJobState, ageMs = 0, isOffline = false, refreshFailed = false) {
    const enqueuedAt = new Date(nowMs - ageMs).toISOString();
    // the latest time seen by an earlier call would move on with the elapsed time, past the 1 ms
    // before the end of a run
    resetServerTime();
    return summaryDirection(
      makeSummary({
        briefing_job: makeRun(state, { enqueued_at: enqueuedAt }),
        refresh_failed: refreshFailed,
        changed_profiles: [],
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

  // the grace applies only online
  test.each(["queued", "running"] as const)("degrades GREEN for a %s run past its end", (state) => {
    expect(resolve(state, RUN_MS + RUN_END_GRACE_MS - 1)).toBe("green");
    expect(resolve(state, RUN_MS + RUN_END_GRACE_MS)).toBe("purple");
    expect(resolve(state, RUN_MS - 1, true)).toBe("green");
    expect(resolve(state, RUN_MS, true)).toBe("purple");
  });

  test.each(["succeeded", "canceled"] as const)("keeps GREEN for a %s run", (state) => {
    expect(resolve(state, RUN_MS + RUN_END_GRACE_MS)).toBe("green");
  });
});

describe("changed profiles", () => {
  const NOW_MS = Date.parse("2026-12-26T09:15:00Z");
  const CAUSES: ChangedProfile[][] = [
    ["personal_minima"],
    ["aircraft"],
    ["personal_minima", "aircraft"],
    ["reference_data"],
  ];

  function resolveAll(overrides: Partial<FlightSummary>, isOffline = false) {
    const summary = makeSummary(overrides);
    return {
      trust: resolveFlightTrust({ flightId: FLIGHT_ID, summary, nowMs: NOW_MS, isOffline }),
      rating: summaryDirection(summary, new Date(NOW_MS), { isOffline }),
    };
  }

  test.each(CAUSES)("ends a GREEN for %s, online and offline, without a failure", (...changed) => {
    for (const isOffline of [false, true]) {
      const { trust, rating } = resolveAll({ changed_profiles: changed }, isOffline);

      expect(rating).toMatchObject({ rating: "purple", subType: "stale" });
      expect(trust.forceStale).toBe(true);
      expect(trust.changedProfiles).toEqual(changed);
      expect(trust.bannerMode).toBe(isOffline ? "offline" : "none");
      expect(trust.hasPriorOnlineFailure).toBe(false);
    }
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });

  test.each(["amber", "red", "unknown", "purple"] as const)("keeps %s", (worse) => {
    const { rating } = resolveAll({
      changed_profiles: ["aircraft"],
      auto_direction: { rating: worse },
    });

    expect(rating?.rating).toBe(worse);
    expect(rating?.isStale).toBe(true);
  });

  test("keeps a GREEN without a change, also while a refresh runs", () => {
    const job = makeRun("running", { enqueued_at: new Date(NOW_MS).toISOString() });

    expect(resolveAll({ briefing_job: job }).rating?.rating).toBe("green");
    expect(resolveAll({ briefing_job: job, changed_profiles: ["aircraft"] }).rating?.rating).toBe(
      "purple",
    );
  });

  test("ends the GREEN findings and the change since the mark of the briefing", () => {
    const snapshot = makeSnapshot();
    const trust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      snapshot,
      report: toFlightReport(makeSummary({ changed_profiles: ["personal_minima"] })),
      nowMs: NOW_MS,
      isOffline: false,
    });
    const direction = resolveEffectiveAutoDirection(snapshot, new Date(NOW_MS), trust);
    const change = { subject: "flight", label: "Overall", from: "AMBER", to: "GREEN" };

    expect(direction).toMatchObject({ rating: "purple", subType: "stale" });
    expect(resolveEffectiveChangeTo(change, direction, [], trust.forceStale)).toBe("was GREEN");
    expect(trust.isForcedByProfilesOnly).toBe(true);
  });

  test("ends a GREEN while the flight is not read again after a save", () => {
    const summary = makeSummary();
    const trust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      summary,
      report: { ...toFlightReport(summary), isReadDue: true },
      nowMs: NOW_MS,
      isOffline: false,
    });

    expect(trust.forceStale).toBe(true);
    expect(trust.changedProfiles).toEqual([]);
    expect(trust.bannerMode).toBe("none");
  });
});

describe("a listed GREEN without an end", () => {
  test("is stale", () => {
    const trust = resolveFlightTrust({
      flightId: FLIGHT_ID,
      summary: makeSummary({
        auto_direction: { rating: "green" },
        earliest_stale_at: null,
      }),
      nowMs: Date.parse("2026-12-26T09:15:00Z"),
      isOffline: false,
      failureState: null,
    });

    expect(trust.isStale).toBe(true);
    expect(trust.canShowGreen).toBe(false);
  });
});

describe("a route with a GREEN aerodrome without a check", () => {
  const NOW = new Date("2026-12-26T09:15:00Z");
  const snapshot = (rating: "green" | "amber") =>
    makeRouteSnapshot({
      overall: { rating },
      auto_direction: { rating },
      findings: [makeRouteFinding("departure", "LZA1"), makeRouteFinding("alternate", "LZC3")],
    });

  test.each<["green" | "amber", string]>([
    ["green", "purple"],
    ["amber", "amber"],
  ])("is stale when rated %s, and shown %s", (rating, shown) => {
    const direction = resolveEffectiveAutoDirection(snapshot(rating), NOW, { forceStale: false });

    expect(direction).toMatchObject({ rating: shown, isStale: true });
  });

  test("turns no change since the mark GREEN", () => {
    const direction = resolveEffectiveAutoDirection(snapshot("amber"), NOW, { forceStale: false });
    const change = { subject: "LZB2", label: "Destination", from: "AMBER", to: "GREEN" };

    expect(resolveEffectiveChangeTo(change, direction, [], false)).toBe("was GREEN");
  });

  test("has a stale row, which looks at checks only for a value beyond RED", () => {
    const note = makeRouteFinding("departure", "LZA1", { kind: "note", exceeds_red: true });
    const amber = snapshot("amber");
    const flight = makeRouteFlight({
      latest_snapshot: { ...amber, findings: [...amber.findings, note] },
    });

    const { effective } = resolveSummaryTrust(
      {
        ...flight,
        has_exceeds_red: false,
        checked_in_time: false,
        latest_snapshot_id: amber.id,
        auto_direction: { rating: "amber" },
      },
      NOW,
      { cachedDetail: flight },
    );

    expect(effective).toMatchObject({ rating: "amber", isStale: true, hasExceedsRed: false });
  });
});

describe("the summary trust of a list row", () => {
  test("uses earliest_stale_at instead of oldest_input_at heuristic for uncached GREEN flights", () => {
    const flight = makeSummary({
      oldest_input_at: "2026-12-26T07:00:00Z",
      earliest_stale_at: "2026-12-26T12:00:00Z",
    });

    const stillFresh = summaryDirection(flight, new Date("2026-12-26T11:59:59Z"));
    expect(stillFresh).toMatchObject({
      rating: "green",
      subType: null,
      hasExceedsRed: false,
      isStale: false,
      isClockBehind: false,
    });

    const atBoundary = summaryDirection(flight, new Date("2026-12-26T12:00:00Z"));
    expect(atBoundary).toMatchObject({
      rating: "purple",
      subType: "stale",
      hasExceedsRed: false,
      isStale: true,
      isClockBehind: false,
    });
  });

  test("degrades GREEN to PURPLE stale when earliest_stale_at is earlier than oldest_input_at + 60m", () => {
    const flight = makeSummary({
      oldest_input_at: "2026-12-26T09:00:00Z",
      earliest_stale_at: "2026-12-26T09:20:00Z",
    });

    const stale = summaryDirection(flight, new Date("2026-12-26T09:25:00Z"));
    expect(stale).toMatchObject({
      rating: "purple",
      subType: "stale",
      hasExceedsRed: false,
      isStale: true,
      isClockBehind: false,
    });
  });

  test("takes a briefing as checked in time only when the list says so too", () => {
    const detail = makeRouteFlight({
      latest_snapshot: makeSnapshot({
        checked_in_time: true,
        findings: [makeRouteFinding("departure", "LZA1", { stale_at: "2026-12-26T09:00:00Z" })],
      }),
    });
    const flight = makeSummary({
      latest_snapshot_id: detail.latest_snapshot?.id,
      checked_in_time: false,
    });

    expect(
      summaryDirection(flight, new Date("2026-12-26T09:15:00Z"), { cachedDetail: detail }),
    ).toMatchObject({ rating: "purple", subType: "stale" });
  });

  test.each([undefined, "not-a-timestamp"])(
    "takes an unknown end of any rating as stale, without a time: %s",
    (end) => {
      const flight = makeSummary({
        auto_direction: { rating: "amber" },
        earliest_stale_at: end,
      });

      expect(summaryDirection(flight, new Date("2026-12-26T09:15:00Z"))).toMatchObject({
        rating: "amber",
        isStale: true,
        isExpired: true,
        expiredAt: null,
      });
    },
  );

  test("takes null as no weather deadline", () => {
    const flight = makeSummary({ auto_direction: { rating: "amber" }, earliest_stale_at: null });

    expect(summaryDirection(flight, new Date("2026-12-26T09:15:00Z"))).toMatchObject({
      isStale: false,
      isExpired: false,
    });
  });

  test("fails closed as PURPLE stale when earliest_stale_at is malformed on GREEN summary", () => {
    const flight = makeSummary({
      earliest_stale_at: "not-a-timestamp",
    });

    const stale = summaryDirection(flight, new Date("2026-12-26T09:15:00Z"));
    expect(stale).toMatchObject({
      rating: "purple",
      subType: "stale",
      hasExceedsRed: false,
      isStale: true,
      isClockBehind: false,
    });
  });

  test("preserves has_exceeds_red on uncached rows", () => {
    const amber = makeSummary({
      overall: { rating: "amber" },
      auto_direction: { rating: "amber" },
      has_exceeds_red: true,
      checked_in_time: false,
    });

    expect(summaryDirection(amber, new Date("2026-12-26T09:15:00Z"))).toMatchObject({
      rating: "amber",
      subType: null,
      hasExceedsRed: true,
      isStale: false,
      isClockBehind: false,
    });
  });

  test("downgrades GREEN summary to PURPLE stale when device clock is behind server timestamps", () => {
    const flight = makeSummary({
      oldest_input_at: "2026-12-26T09:00:00Z",
      latest_snapshot_created_at: "2026-12-26T09:05:00Z",
      earliest_stale_at: "2026-12-26T12:00:00Z",
    });

    expect(summaryDirection(flight, new Date("2026-12-26T08:55:00Z"))).toMatchObject({
      rating: "purple",
      subType: "stale",
      hasExceedsRed: false,
      isStale: true,
      isClockBehind: true,
    });
  });

  test("downgrades fresh GREEN summary to PURPLE stale when forceStale is true", () => {
    const flight = makeSummary({
      oldest_input_at: "2026-12-26T09:00:00Z",
      latest_snapshot_created_at: "2026-12-26T09:05:00Z",
      earliest_stale_at: "2026-12-26T12:00:00Z",
    });

    expect(
      summaryDirection(flight, new Date("2026-12-26T09:15:00Z"), {
        forceStale: true,
      }),
    ).toMatchObject({
      rating: "purple",
      subType: "stale",
      hasExceedsRed: false,
      isStale: true,
      isClockBehind: false,
    });
  });
});

describe("a failed refresh which the server confirms", () => {
  const NOW_MS = Date.parse("2026-12-26T09:15:00Z");
  const FAILURE = { failed_at: "2026-12-26T09:12:00Z", error_code: "weather_unavailable" } as const;

  function resolve(
    options: Partial<Parameters<typeof resolveSummaryTrust>[2]> = {},
    overrides: Partial<FlightSummary> = {},
    nowMs = NOW_MS,
  ) {
    const summary = makeSummary({
      refresh_failed: true,
      refresh_failure: FAILURE,
      briefing_job: makeRun("failed", { error_code: "weather_unavailable" }),
      ...overrides,
    });
    return resolveSummaryTrust(summary, new Date(nowMs), options);
  }

  test.each([false, true])("keeps GREEN and records no failure state, offline %s", (isOffline) => {
    const { trust, effective } = resolve({ isOffline });

    expect(effective?.rating).toBe("green");
    expect(trust.forceStale).toBe(false);
    expect(trust.hasPriorOnlineFailure).toBe(false);
    expect(trust.failureSource).toBeNull();
    expect(trust.bannerMode).toBe(isOffline ? "offline" : "none");
    expect(trust.refreshFailure).toEqual(FAILURE);
  });

  test("keeps GREEN for an expired run", () => {
    const { effective } = resolve(
      {},
      {
        refresh_failure: { ...FAILURE, error_code: null },
        briefing_job: makeRun("expired"),
      },
    );

    expect(effective?.rating).toBe("green");
  });

  test("ends GREEN at its normal end", () => {
    const { trust, effective } = resolve({}, {}, Date.parse("2026-12-26T10:25:00Z"));

    expect(effective?.rating).toBe("purple");
    expect(trust.forceStale).toBe(false);
  });

  const failedRead = {
    kind: "error",
    message: "failed",
    failedAtMs: NOW_MS,
    retrying: false,
    source: "fetch",
  } as const;
  const laterRun = makeRun("running", { id: "j2", enqueued_at: "2026-12-26T09:14:00Z" });

  test.each([
    ["a failed flight read", { flightFailure: failedRead }, {}],
    ["a failed flight read, offline", { flightFailure: failedRead, isOffline: true }, {}],
    ["a failed list read", { listFailure: failedRead }, {}],
    ["a failed list read, offline", { listFailure: failedRead, isOffline: true }, {}],
    ["a later run in doubt", { isInDoubt: true }, { briefing_job: laterRun }],
    ["an expired session", { isSessionExpired: true }, {}],
    ["changed profiles", {}, { changed_profiles: ["aircraft" as const] }],
    ["a device clock behind", {}, { oldest_input_at: "2026-12-26T09:30:00Z" }],
  ])("ends GREEN with %s", (_name, options, overrides) => {
    const { trust, effective } = resolve(options, overrides);

    expect(effective?.rating).toBe("purple");
    expect(trust.refreshFailure).toEqual(FAILURE);
  });

  test("ends GREEN when another briefing than the shown one is reported", () => {
    const report = toFlightReport(
      makeSummary({ latest_snapshot_id: "00000000-0000-4000-8000-000000000802" }),
    );
    const { trust, effective } = resolve({
      report: { ...report, refreshFailed: true, refreshFailure: FAILURE },
    });

    expect(effective?.rating).toBe("purple");
    // the note would speak about the briefing which is not shown
    expect(trust.refreshFailure).toBeNull();
  });

  test.each([
    ["a failed refresh which the server does not confirm", { briefing_job: null }],
    ["a failed run which the server does not confirm", { refresh_failed: false }],
  ])("ends GREEN after %s", (_name, overrides) => {
    const { trust, effective } = resolve({}, { refresh_failure: null, ...overrides });

    expect(effective?.rating).toBe("purple");
    expect(trust.refreshFailure).toBeNull();
  });
});
