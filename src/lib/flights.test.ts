import { describe, expect, test } from "vitest";

import type { FlightSummary } from "@/api";
import {
  formatFlightTitle,
  formatRouteEnds,
  formatSubject,
  getEffectiveSummaryDirection,
} from "@/lib/flights";

function makeSummary(overrides?: Partial<FlightSummary>): FlightSummary {
  return {
    id: "00000000-0000-4000-8000-000000000701",
    title: "Quick check: LZA1",
    target_aerodrome: "LZA1",
    etd_utc: "2026-12-26T10:00:00Z",
    keep: false,
    briefing_job: null,
    refreshing: false,
    refresh_failed: false,
    changed_profiles: [],
    briefing_sequence: 1,
    version_floor: 0,
    created_at: "2026-12-26T09:00:00Z",
    updated_at: "2026-12-26T09:00:00Z",
    latest_snapshot_id: "00000000-0000-4000-8000-000000000801",
    latest_snapshot_created_at: "2026-12-26T09:00:00Z",
    overall: { rating: "green" },
    auto_direction: { rating: "green" },
    oldest_input_at: "2026-12-26T08:00:00Z",
    earliest_green_stale_at: "2026-12-26T12:00:00Z",
    has_exceeds_red: false,
    ...overrides,
  };
}

describe("getEffectiveSummaryDirection", () => {
  test("uses earliest_green_stale_at instead of oldest_input_at heuristic for uncached GREEN flights", () => {
    const flight = makeSummary({
      oldest_input_at: "2026-12-26T07:00:00Z",
      earliest_green_stale_at: "2026-12-26T12:00:00Z",
    });

    const stillFresh = getEffectiveSummaryDirection(flight, new Date("2026-12-26T11:59:59Z"));
    expect(stillFresh).toEqual({
      rating: "green",
      subType: null,
      hasExceedsRed: false,
      isStale: false,
      isClockBehind: false,
    });

    const atBoundary = getEffectiveSummaryDirection(flight, new Date("2026-12-26T12:00:00Z"));
    expect(atBoundary).toEqual({
      rating: "purple",
      subType: "stale",
      hasExceedsRed: false,
      isStale: true,
      isClockBehind: false,
    });
  });

  test("degrades GREEN to PURPLE stale when earliest_green_stale_at is earlier than oldest_input_at + 60m", () => {
    const flight = makeSummary({
      oldest_input_at: "2026-12-26T09:00:00Z",
      earliest_green_stale_at: "2026-12-26T09:20:00Z",
    });

    const stale = getEffectiveSummaryDirection(flight, new Date("2026-12-26T09:25:00Z"));
    expect(stale).toEqual({
      rating: "purple",
      subType: "stale",
      hasExceedsRed: false,
      isStale: true,
      isClockBehind: false,
    });
  });

  test("fails closed as PURPLE stale when earliest_green_stale_at is malformed on GREEN summary", () => {
    const flight = makeSummary({
      earliest_green_stale_at: "not-a-timestamp",
    });

    const stale = getEffectiveSummaryDirection(flight, new Date("2026-12-26T09:15:00Z"));
    expect(stale).toEqual({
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
    });

    expect(getEffectiveSummaryDirection(amber, new Date("2026-12-26T09:15:00Z"))).toEqual({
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
      earliest_green_stale_at: "2026-12-26T12:00:00Z",
    });

    expect(getEffectiveSummaryDirection(flight, new Date("2026-12-26T08:55:00Z"))).toEqual({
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
      earliest_green_stale_at: "2026-12-26T12:00:00Z",
    });

    expect(
      getEffectiveSummaryDirection(flight, new Date("2026-12-26T09:15:00Z"), undefined, true),
    ).toEqual({
      rating: "purple",
      subType: "stale",
      hasExceedsRed: false,
      isStale: true,
      isClockBehind: false,
    });
  });
});

describe("route names", () => {
  test("shows an end without a code by its name, else its coordinates", () => {
    const departure = { icao: "LZA1", name: "Alpha", lat: 48, lon: 17 };

    expect(formatRouteEnds({ departure, destination: { name: "Meadow", lat: 1, lon: 2 } })).toBe(
      "LZA1 → Meadow",
    );
    expect(formatRouteEnds({ departure, destination: { lat: 46.48, lon: -15.682 } })).toBe(
      "LZA1 → 46.480 N 15.682 W",
    );
    expect(formatRouteEnds({ departure: null, destination: null })).toBeNull();
    expect(formatFlightTitle({ departure, destination: departure })).toBe("LZA1 → LZA1");
    expect(formatSubject("-46.4800, 15.6820")).toBe("46.480 S 15.682 E");
    expect(formatSubject("LZA1")).toBe("LZA1");
  });
});
