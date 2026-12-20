import { describe, expect, test } from "vitest";

import { formatSeedDate, resolveSeedStatus, seedStatusBadgeLabel } from "@/lib/seed-status";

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

  test("formats seed dates in UTC and falls back cleanly on missing or unparseable values", () => {
    expect(formatSeedDate("2026-12-01")).toBe("2026-12-01");
    expect(formatSeedDate(null)).toBe("Unknown");
    expect(formatSeedDate(undefined)).toBe("Unknown");
    expect(formatSeedDate("not-a-date")).toBe("not-a-date");
  });
});
