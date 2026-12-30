import { describe, expect, test } from "vitest";

import {
  buildStationGaps,
  buildValuePairs,
  formatStationCategory,
} from "@/components/aviation/finding-detail-values";
import type { Finding, SnapshotInput } from "@/components/aviation/types";

describe("station gaps of a round trip", () => {
  const input = (role: "departure" | "destination", status: SnapshotInput["status"]) =>
    ({
      id: `in-${role}`,
      source: "metar",
      subject: "LZA1",
      subject_role: role,
      station_icao: "LZA2",
      status,
    }) as SnapshotInput;
  const finding = (role: "departure" | "destination") =>
    ({ kind: "check", check_code: "visibility", subject: "LZA1", subject_role: role }) as Finding;
  const inputs = [input("departure", "ok"), input("destination", "stale")];
  const missing = [{ subject: "LZA2", source: "metar" as const, status: "stale" as const }];

  test("lists a gap only at the end which has it", () => {
    expect(buildStationGaps(finding("departure"), inputs, missing)).toEqual([]);
    expect(buildStationGaps(finding("destination"), inputs, missing)).toHaveLength(1);
  });
});

describe("station gaps", () => {
  test("list no gap of the aircraft or the reference data", () => {
    const finding = { kind: "check", check_code: "visibility", subject: "LZA1" } as Finding;
    const missing = (["aircraft", "reference"] as const).map((source) => ({
      subject: "LZA1",
      source,
      status: "missing" as const,
    }));

    expect(buildStationGaps(finding, [], missing)).toEqual([]);
  });
});

describe("values of a route and its stations", () => {
  test("name the latest takeoff", () => {
    const finding: Finding = {
      id: "f-day",
      kind: "check",
      check_code: "daylight",
      subject: "LZA1",
      subject_role: "departure",
      rating: "green",
      exceeds_red: false,
      reason: "Takeoff 1000Z is in daylight at LZA1; latest takeoff 1511Z",
      input_ids: [],
      values: { latest_takeoff_utc: "2026-12-21T15:11:00Z" },
    };

    expect(buildValuePairs(finding, "utc")).toEqual([{ label: "Latest takeoff", value: "1511Z" }]);
  });

  test("label a distant pin", () => {
    expect(formatStationCategory("distant_pin")).toBe("Distant pin");
  });
});
