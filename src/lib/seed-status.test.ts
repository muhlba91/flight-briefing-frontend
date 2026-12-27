import { describe, expect, test } from "vitest";

import type { DefaultSeedStatus } from "@/api";
import {
  formatSeedDate,
  resolveSeedStatus,
  seedEndWarning,
  seedStatusBadgeLabel,
} from "@/lib/seed-status";

describe("seedStatus helpers", () => {
  test("distinguishes not_yet_effective from expired via server status and UTC date fallback", () => {
    expect(seedStatusBadgeLabel("not_yet_effective")).toBe("Not yet effective");
    expect(seedStatusBadgeLabel("expired")).toBe("Expired");
    expect(seedStatusBadgeLabel("missing")).toBe("Missing");
    expect(seedStatusBadgeLabel("ok")).toBeNull();

    const now = new Date("2026-12-10T12:00:00Z");
    expect(resolveSeedStatus(undefined, "2026-12-15", "2026-12-30", now)).toBe("not_yet_effective");
    expect(resolveSeedStatus(undefined, "2026-11-01", "2026-12-01", now)).toBe("expired");
    expect(resolveSeedStatus(undefined, "2026-12-01", "2026-12-28", now)).toBe("ok");
  });

  test.each([
    { days: 8, now: "2027-01-12T23:59:59Z", status: "ok", badge: null },
    { days: 7, now: "2027-01-13T00:00:00Z", status: "ok", badge: "Ends in 7 days" },
    { days: 2, now: "2027-01-18T12:00:00Z", status: "ok", badge: "Ends in 2 days" },
    { days: 1, now: "2027-01-19T12:00:00Z", status: "ok", badge: "Ends tomorrow" },
    { days: 0, now: "2027-01-20T23:59:59Z", status: "ok", badge: "Ends today" },
    { days: -1, now: "2027-01-21T00:00:00Z", status: "expired", badge: null },
  ])("warns of the end with $days days left in UTC", ({ now, status, badge }) => {
    const at = new Date(now);
    const resolved = resolveSeedStatus("ok", "2026-12-25", "2027-01-20", at);
    expect(resolved).toBe(status);
    expect(seedEndWarning(resolved, "2027-01-20", at)?.badge ?? null).toBe(badge);
  });

  test("never improves on another server state", () => {
    const before = new Date("2027-01-15T12:00:00Z");
    const after = new Date("2027-01-21T12:00:00Z");
    for (const status of ["not_yet_effective", "expired", "missing"] as const) {
      expect(resolveSeedStatus(status, "2026-12-25", "2027-01-20", before)).toBe(status);
      expect(resolveSeedStatus(status, "2026-12-25", "2027-01-20", after)).toBe(status);
    }
    for (const status of ["not_yet_effective", "expired", "missing"] as const) {
      expect(seedEndWarning(status, "2027-01-20", before)).toBeNull();
    }
  });

  test("gives no end warning without a readable end", () => {
    const now = new Date("2027-01-15T12:00:00Z");
    expect(seedEndWarning("ok", "2027-01-20T12:00:00Z", now)).toBeNull();
    expect(seedEndWarning("ok", "2027-01-20T00:00:00Z", now)).toBeNull();
    expect(seedEndWarning("ok", "2027-02-30", new Date("2027-02-26T12:00:00Z"))).toBeNull();
    expect(seedEndWarning("ok", null, now)).toBeNull();
    expect(seedEndWarning("ok", "not-a-date", now)).toBeNull();
  });

  test.each([null, undefined, "", "not-a-date", "2027-02-30", "2027-13-01", "2027-1-20"])(
    'shows a server "ok" with the end %j as missing',
    (validTo) => {
      const now = new Date("2027-01-15T12:00:00Z");
      expect(resolveSeedStatus("ok", "2026-12-25", validTo, now)).toBe("missing");
    },
  );

  test("shows an unreadable date as missing, also without a server state", () => {
    const now = new Date("2027-01-15T12:00:00Z");
    expect(resolveSeedStatus("ok", "2026-02-30", "2027-01-20", now)).toBe("missing");
    expect(resolveSeedStatus(undefined, "2026-12-25", "not-a-date", now)).toBe("missing");
    expect(resolveSeedStatus(undefined, "not-a-date", "2027-01-20", now)).toBe("missing");
    expect(resolveSeedStatus(undefined, "2026-12-25", null, now)).toBe("missing");
  });

  test("labels a state it does not know, and does not take it for ok", () => {
    const state = "withdrawn" as DefaultSeedStatus;
    const now = new Date("2027-01-15T12:00:00Z");
    expect(resolveSeedStatus(state, "2026-12-25", "2027-01-20", now)).toBe(state);
    expect(seedStatusBadgeLabel(state)).toBe("Unknown");
    expect(resolveSeedStatus("" as DefaultSeedStatus, "2026-12-25", "2027-01-20", now)).toBe("");
  });

  test("formats seed dates in UTC and falls back cleanly on missing or unparseable values", () => {
    expect(formatSeedDate("2026-12-01")).toBe("2026-12-01");
    expect(formatSeedDate(null)).toBe("Unknown");
    expect(formatSeedDate(undefined)).toBe("Unknown");
    expect(formatSeedDate("not-a-date")).toBe("not-a-date");
  });

  test("reads an empty start as an invalid one", () => {
    const now = new Date("2027-01-15T12:00:00Z");

    expect(resolveSeedStatus("ok", "", "2027-01-20", now)).toBe("missing");
  });
});
