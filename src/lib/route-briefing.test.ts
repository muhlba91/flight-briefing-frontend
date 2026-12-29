import { describe, expect, test } from "vitest";

import {
  describeDeciding,
  isAlternateDestination,
  toRouteAerodromeViews,
  toRouteNotChecked,
  withoutRouteTimes,
} from "@/lib/route-briefing";
import { makeAerodrome, makeRoute, makeRouteFinding } from "@/test/route";

describe("an alternate by its distance", () => {
  test.each<[number, boolean]>([
    [0.1, true],
    [0.11, false],
  ])("of %s NM is the destination: %s", (distance, expected) => {
    const route = makeRoute();
    const totals = { ...route.totals, alternate_distance_nm: distance };

    expect(isAlternateDestination({ ...route, totals })).toBe(expected);
  });
});

describe("the not checked list of a route", () => {
  const gap = (item: string) => ({
    item,
    reason: "not_provided" as const,
    subject: "LZB2",
    subject_role: "destination" as const,
  });

  test("names an aerodrome without arrival time once", () => {
    const item = "Destination aerodrome (LZB2): no arrival time";

    expect(toRouteNotChecked([gap(item)], [makeAerodrome("destination")])[0]?.item).toBe(
      "LZB2: no arrival time",
    );
  });

  test("says of an aerodrome without data that it has none", () => {
    const [entry] = toRouteNotChecked(
      [gap("Destination aerodrome (LZB2): outside verified reference data")],
      [makeAerodrome("destination", { reference_data: false })],
    );

    expect(entry).toMatchObject({ item: "LZB2 Bravo", detail: "Not in the aerodrome data" });
  });
});

describe("a name from right to left", () => {
  const name = "\u05D0\u05D1";

  test("is closed off in the not checked list and the deciding line", () => {
    const [entry] = toRouteNotChecked(
      [{ item: "x", reason: "not_provided", subject: name, subject_role: "destination" }],
      [makeAerodrome("destination", { subject: name })],
    );
    const deciding = { role: "destination" as const, subject: name };
    const checks = [makeRouteFinding("destination", name, { reason: "No report" })];

    expect(entry?.item).toBe(`\u2068${name}\u2069: x`);
    expect(describeDeciding(deciding, checks, { rating: "unknown" })).toContain(
      `\u2068${name}\u2069`,
    );
  });
});

describe("the deciding aerodrome", () => {
  const checks = [
    makeRouteFinding("destination", "LZB2", {
      check_code: "crosswind",
      rating: "amber",
      exceeds_red: true,
      reason: "Too much crosswind",
    }),
    makeRouteFinding("destination", "LZB2", { rating: "unknown", reason: "No report" }),
  ];
  const deciding = { role: "destination" as const, subject: "LZB2" };

  test("quotes a check with its rating, and without one the first", () => {
    expect(describeDeciding(deciding, checks, { rating: "unknown" })).toContain("No report");
    expect(describeDeciding(deciding, checks, { rating: "red" })).toContain("Too much crosswind");
  });
});

describe("a time which cannot be parsed", () => {
  test("does not break the lines", () => {
    const aerodrome = makeAerodrome("destination", { time_utc: "later" });

    expect(
      toRouteAerodromeViews([aerodrome], [], new Date(), false, "utc", "also later")[0]?.times,
    ).toContain("later");
  });
});

describe("a route whose values no longer hold", () => {
  test("names no cruise setting", () => {
    const route = makeRoute({ perf_options: { options: ["eco"], default: "eco" } });

    expect(withoutRouteTimes(route).perf_options).toBeNull();
  });
});
