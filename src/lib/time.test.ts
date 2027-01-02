import { describe, expect, test } from "vitest";

import {
  CLOCK_SKEW_TOLERANCE_MS,
  ceilToWholeMinute,
  floorToWholeMinute,
  formatAviationDateTime,
  formatAviationTime,
  formatDataAge,
  formatDaylightEventTime,
  formatDaylightMargin,
  formatRunDuration,
  formatUtcDate,
  isDeviceClockBehind,
  tryFormatSinceToday,
} from "@/lib/time";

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

describe("formatAviationDateTime", () => {
  test("formats UTC date and time as DD Mon hhmmZ", () => {
    expect(formatAviationDateTime("2026-12-26T10:00:00Z", "utc")).toBe("26 Dec 1000Z");
    expect(formatAviationDateTime("2026-01-05T08:30:00Z", "utc")).toBe("05 Jan 0830Z");
  });

  test("includes Vienna local time when display is local", () => {
    expect(formatAviationDateTime("2026-12-26T10:00:00Z", "local")).toBe("26 Dec 1000Z (1100 LT)");
    expect(formatAviationDateTime("2026-07-15T10:00:00Z", "local")).toBe("15 Jul 1000Z (1200 LT)");
  });
});

describe("formatDaylightEventTime", () => {
  test("ceils morning events and floors evening events", () => {
    expect(formatDaylightEventTime("2026-12-21T06:05:19Z", "morning", "utc")).toBe("0606Z");
    expect(formatDaylightEventTime("2026-12-21T06:05:19Z", "morning", "local")).toBe(
      "0606Z (0706 LT)",
    );
    expect(formatDaylightEventTime("2026-12-21T15:04:59Z", "evening", "utc")).toBe("1504Z");
    expect(formatDaylightEventTime("2026-12-21T15:04:59Z", "evening", "local")).toBe(
      "1504Z (1604 LT)",
    );
  });

  test("returns empty string for missing or invalid timestamps", () => {
    expect(formatDaylightEventTime(null, "morning", "utc")).toBe("");
    expect(formatDaylightEventTime(undefined, "evening", "utc")).toBe("");
    expect(formatDaylightEventTime("not-a-date", "morning", "utc")).toBe("");
  });
});

describe("formatUtcDate", () => {
  test("formats UTC calendar date as YYYY-MM-DD", () => {
    expect(formatUtcDate("2026-12-26T23:30:00Z")).toBe("2026-12-26");
    expect(formatUtcDate("2027-01-05T00:10:00Z")).toBe("2027-01-05");
  });
});

describe("isDeviceClockBehind", () => {
  const now = new Date("2026-12-26T12:00:00Z");

  test("returns true only when reference time is more than CLOCK_SKEW_TOLERANCE_MS ahead", () => {
    expect(CLOCK_SKEW_TOLERANCE_MS).toBe(2 * 60 * 1000);
    expect(isDeviceClockBehind("2026-12-26T12:02:00Z", now)).toBe(false);
    expect(isDeviceClockBehind("2026-12-26T12:02:01Z", now)).toBe(true);
    expect(isDeviceClockBehind("2026-12-26T11:50:00Z", now)).toBe(false);
    expect(isDeviceClockBehind(null, now)).toBe(false);
    expect(isDeviceClockBehind("invalid", now)).toBe(false);
  });
});

describe("formatDataAge", () => {
  const now = new Date("2026-12-26T12:00:00Z");

  test.each([
    ["under one minute", "2026-12-26T11:59:25Z", "< 1 min ago"],
    ["future timestamp within skew tolerance", "2026-12-26T12:02:00Z", "< 1 min ago"],
    [
      "future timestamp beyond skew tolerance",
      "2026-12-26T12:02:01Z",
      "device clock behind server",
    ],
    ["five minutes in future", "2026-12-26T12:05:00Z", "device clock behind server"],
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

describe("ceilToWholeMinute and floorToWholeMinute", () => {
  test("rounds up non-zero seconds and milliseconds to the next whole minute", () => {
    expect(ceilToWholeMinute("2026-12-21T06:05:19Z").toISOString()).toBe(
      "2026-12-21T06:06:00.000Z",
    );
    expect(ceilToWholeMinute("2026-12-21T06:05:00.001Z").toISOString()).toBe(
      "2026-12-21T06:06:00.000Z",
    );
    expect(ceilToWholeMinute("2026-12-21T06:05:00.000Z").toISOString()).toBe(
      "2026-12-21T06:05:00.000Z",
    );
  });

  test("rounds down seconds and milliseconds to the whole minute", () => {
    expect(floorToWholeMinute("2026-12-21T15:04:16Z").toISOString()).toBe(
      "2026-12-21T15:04:00.000Z",
    );
    expect(floorToWholeMinute("2026-12-21T15:04:59.999Z").toISOString()).toBe(
      "2026-12-21T15:04:00.000Z",
    );
    expect(floorToWholeMinute("2026-12-21T15:04:00.000Z").toISOString()).toBe(
      "2026-12-21T15:04:00.000Z",
    );
  });
});

describe("formatRunDuration", () => {
  test.each([
    [-5_000, "0 s"],
    [999, "0 s"],
    [59_999, "59 s"],
    [60_000, "1 min"],
    [3_900_000, "1 h 5 min"],
  ])("formats %i ms", (milliseconds, expected) => {
    expect(formatRunDuration(milliseconds).replace(/\s/g, " ")).toBe(expected);
  });
});

describe("tryFormatSinceToday beside a departure", () => {
  test.each([
    ["2026-12-26T22:09:00Z", "2026-12-26T23:00:00Z", "2026-12-27T10:00:00Z", "26 Dec 2209Z"],
    ["2026-12-26T22:09:00Z", "2026-12-27T01:00:00Z", "2026-12-27T10:00:00Z", "26 Dec 2209Z"],
    ["2026-12-27T00:09:00Z", "2026-12-27T01:00:00Z", "2026-12-27T10:00:00Z", "0009Z"],
    ["2026-12-26T22:09:00Z", "2026-12-26T23:00:00Z", undefined, "2209Z"],
  ])("writes %s at %s before a departure at %s as %s", (iso, now, etd, text) => {
    expect(tryFormatSinceToday(iso, Date.parse(now), "utc", etd)).toBe(text);
  });
});
