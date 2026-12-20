import { describe, expect, test } from "vitest";

import { formatAviationTime, formatDataAge, formatDaylightMargin, formatUtcDate } from "@/lib/time";

describe("formatAviationTime", () => {
  test("formats UTC time as hhmmZ", () => {
    expect(formatAviationTime("2026-12-26T09:30:00Z", "utc")).toBe("0930Z");
    expect(formatAviationTime(new Date("2026-07-15T00:05:00Z"), "utc")).toBe("0005Z");
  });

  test("formats local time in Europe/Vienna during CET (winter, UTC+1)", () => {
    expect(formatAviationTime("2026-12-26T09:30:00Z", "local")).toBe("0930Z (1030 LT)");
  });

  test("formats local time in Europe/Vienna during CEST (summer, UTC+2)", () => {
    expect(formatAviationTime("2026-07-15T09:30:00Z", "local")).toBe("0930Z (1130 LT)");
  });

  test("handles midnight rollover into next local day cleanly", () => {
    expect(formatAviationTime("2026-12-26T23:15:00Z", "local")).toBe("2315Z (0015 LT)");
    expect(formatAviationTime("2026-07-15T22:00:00Z", "local")).toBe("2200Z (0000 LT)");
  });

  test("handles DST spring-forward boundary in Europe/Vienna", () => {
    // 2026-03-29 01:00Z transitions CET (+1) to CEST (+2)
    expect(formatAviationTime("2026-03-29T00:30:00Z", "local")).toBe("0030Z (0130 LT)");
    expect(formatAviationTime("2026-03-29T01:30:00Z", "local")).toBe("0130Z (0330 LT)");
  });

  test("handles DST autumn fall-back boundary in Europe/Vienna", () => {
    // 2026-10-25 01:00Z transitions CEST (+2) to CET (+1)
    expect(formatAviationTime("2026-10-25T00:30:00Z", "local")).toBe("0030Z (0230 LT)");
    expect(formatAviationTime("2026-10-25T01:30:00Z", "local")).toBe("0130Z (0230 LT)");
    expect(formatAviationTime("2026-10-25T02:30:00Z", "local")).toBe("0230Z (0330 LT)");
  });

  test("rejects invalid dates", () => {
    expect(() => formatAviationTime("not-a-date", "utc")).toThrow(RangeError);
  });
});

describe("formatUtcDate", () => {
  test("formats UTC calendar date as YYYY-MM-DD", () => {
    expect(formatUtcDate("2026-12-26T23:30:00Z")).toBe("2026-12-26");
    expect(formatUtcDate("2027-01-05T00:10:00Z")).toBe("2027-01-05");
  });
});

describe("formatDataAge", () => {
  const now = new Date("2026-12-26T12:00:00Z");

  test.each([
    ["under one minute", "2026-12-26T11:59:25Z", "< 1 min ago"],
    ["future timestamp clamped to zero", "2026-12-26T12:05:00Z", "< 1 min ago"],
    ["twelve minutes", "2026-12-26T11:48:00Z", "12 min ago"],
    ["exact two hours", "2026-12-26T10:00:00Z", "2 h ago"],
    ["two hours five minutes", "2026-12-26T09:55:00Z", "2 h 5 min ago"],
    ["exact one day", "2026-12-25T12:00:00Z", "1 d ago"],
    ["one day three hours", "2026-12-25T08:40:00Z", "1 d 3 h ago"],
  ])("formats %s", (_, from, expected) => {
    expect(formatDataAge(from, now)).toBe(expected);
  });
});

describe("formatDaylightMargin", () => {
  test.each([
    [302, "5 h 2 min before sunset"],
    [120, "2 h before sunset"],
    [25, "25 min before sunset"],
    [0, "0 min before sunset"],
    [-15, "15 min after sunset"],
    [-75, "1 h 15 min after sunset"],
    [25.9, "25 min before sunset"],
  ])("formats %s minutes", (minutes, expected) => {
    expect(formatDaylightMargin(minutes)).toBe(expected);
  });

  test("rejects non-finite input", () => {
    expect(() => formatDaylightMargin(Number.NaN)).toThrow(RangeError);
  });
});
