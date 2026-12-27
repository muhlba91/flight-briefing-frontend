import { describe, expect, test } from "vitest";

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
    expect(seedEndWarning("ok", "2027-01-20T12:00:00Z", before)).toBeNull();
    expect(seedEndWarning("ok", null, before)).toBeNull();
    expect(seedEndWarning("ok", "not-a-date", before)).toBeNull();
  });

  test("formats seed dates in UTC and falls back cleanly on missing or unparseable values", () => {
    expect(formatSeedDate("2026-12-01")).toBe("2026-12-01");
    expect(formatSeedDate(null)).toBe("Unknown");
    expect(formatSeedDate(undefined)).toBe("Unknown");
    expect(formatSeedDate("not-a-date")).toBe("not-a-date");
  });
});
