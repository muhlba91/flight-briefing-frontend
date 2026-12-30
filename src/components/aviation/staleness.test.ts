import { act, renderHook } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { resetServerTime } from "@/lib/api-client";

import { makeAerodrome, makeRouteFinding, makeRouteSnapshot } from "@/test/route";

import {
  getEffectiveAutoDirection,
  getEffectiveFindingRating,
  getEndedDepartureWindowMin,
  hasGreenAerodromeWithoutCheck,
  isSnapshotClockBehind,
  sortFindingsForDisplay,
  useDeviceClock,
} from "./staleness";
import type { BriefingSnapshotDetail, Finding } from "./types";

function makeFinding(overrides: Partial<Finding>): Finding {
  return {
    id: "f-1",
    kind: "check",
    check_code: "visibility",
    subject: "LZA1",
    subject_role: "quick_check",
    rating: "green",
    sub_type: undefined,
    basis: "legal",
    exceeds_red: false,
    reason: "VIS 10 km",
    stale_at: "2026-12-26T10:30:00Z",
    input_ids: [],
    ...overrides,
  };
}

describe("getEffectiveFindingRating", () => {
  test("degrades GREEN to PURPLE stale at and past stale_at boundary", () => {
    const finding = makeFinding({ rating: "green", stale_at: "2026-12-26T10:30:00Z" });

    const justBefore = getEffectiveFindingRating(finding, new Date("2026-12-26T10:29:59Z"));
    expect(justBefore).toEqual({ rating: "green", subType: null, isStale: false });

    const exactBoundary = getEffectiveFindingRating(finding, new Date("2026-12-26T10:30:00Z"));
    expect(exactBoundary).toEqual({ rating: "purple", subType: "stale", isStale: true });

    const afterBoundary = getEffectiveFindingRating(finding, new Date("2026-12-26T10:45:00Z"));
    expect(afterBoundary).toEqual({ rating: "purple", subType: "stale", isStale: true });
  });

  test("shows a GREEN without an end as stale", () => {
    const finding = makeFinding({ rating: "green", stale_at: null });
    const effective = getEffectiveFindingRating(finding, new Date("2027-06-01T12:00:00Z"));
    expect(effective).toEqual({ rating: "purple", subType: "stale", isStale: true });
  });

  test("leaves another rating without an end as it is", () => {
    const finding = makeFinding({ rating: "amber", stale_at: null });
    const effective = getEffectiveFindingRating(finding, new Date("2027-06-01T12:00:00Z"));
    expect(effective).toEqual({ rating: "amber", subType: null, isStale: false });
  });

  test("fails closed as stale when stale_at is present but malformed", () => {
    const green = makeFinding({ rating: "green", stale_at: "not-a-date" });
    expect(getEffectiveFindingRating(green, new Date("2026-12-26T09:00:00Z"))).toEqual({
      rating: "purple",
      subType: "stale",
      isStale: true,
    });

    const amber = makeFinding({ rating: "amber", stale_at: "invalid" });
    expect(getEffectiveFindingRating(amber, new Date("2026-12-26T09:00:00Z"))).toEqual({
      rating: "amber",
      subType: null,
      isStale: true,
    });
  });

  test("preserves RED, AMBER, PURPLE and UNKNOWN ratings when stale", () => {
    const past = new Date("2026-12-26T11:00:00Z");

    expect(getEffectiveFindingRating(makeFinding({ rating: "red" }), past)).toEqual({
      rating: "red",
      subType: null,
      isStale: true,
    });

    expect(
      getEffectiveFindingRating(makeFinding({ rating: "amber", sub_type: "incomplete" }), past),
    ).toEqual({ rating: "amber", subType: "incomplete", isStale: true });

    expect(
      getEffectiveFindingRating(makeFinding({ rating: "purple", sub_type: "judgement" }), past),
    ).toEqual({ rating: "purple", subType: "judgement", isStale: true });

    expect(getEffectiveFindingRating(makeFinding({ rating: "unknown" }), past)).toEqual({
      rating: "unknown",
      subType: null,
      isStale: true,
    });
  });

  test("downgrades GREEN finding to PURPLE stale when device clock is behind", () => {
    const finding = makeFinding({ rating: "green", stale_at: "2027-01-01T00:00:00Z" });
    expect(getEffectiveFindingRating(finding, new Date("2026-12-26T09:00:00Z"), true)).toEqual({
      rating: "purple",
      subType: "stale",
      isStale: true,
    });

    const noStaleAt = makeFinding({ rating: "green", stale_at: null });
    expect(getEffectiveFindingRating(noStaleAt, new Date("2026-12-26T09:00:00Z"), true)).toEqual({
      rating: "purple",
      subType: "stale",
      isStale: true,
    });

    const amber = makeFinding({ rating: "amber", stale_at: "2027-01-01T00:00:00Z" });
    expect(getEffectiveFindingRating(amber, new Date("2026-12-26T09:00:00Z"), true)).toEqual({
      rating: "amber",
      subType: null,
      isStale: true,
    });
  });

  test("leaves awareness notes unrated", () => {
    const note = makeFinding({
      kind: "note",
      rating: undefined,
      check_code: null,
      reason: "Estimated runway heading",
    });
    expect(getEffectiveFindingRating(note, new Date("2026-12-26T12:00:00Z"))).toEqual({
      rating: null,
      subType: null,
      isStale: false,
    });
  });
});

describe("getEffectiveAutoDirection", () => {
  test("transitions GREEN auto_direction to PURPLE stale when any GREEN finding becomes stale", () => {
    const now = new Date("2026-12-26T10:35:00Z");
    const staleGreen = makeFinding({
      id: "f-vis",
      rating: "green",
      stale_at: "2026-12-26T10:20:00Z",
    });
    const freshGreen = makeFinding({
      id: "f-day",
      rating: "green",
      stale_at: "2027-01-20T23:59:59Z",
    });

    const effective = getEffectiveAutoDirection({ rating: "green" }, [
      { finding: staleGreen, effective: getEffectiveFindingRating(staleGreen, now) },
      { finding: freshGreen, effective: getEffectiveFindingRating(freshGreen, now) },
    ]);

    expect(effective).toEqual({ rating: "purple", subType: "stale", isStale: true });
  });

  test("downgrades GREEN auto_direction to PURPLE stale when device clock is behind", () => {
    const now = new Date("2026-12-26T09:00:00Z");
    const freshGreen = makeFinding({
      id: "f-day",
      rating: "green",
      stale_at: "2027-01-20T23:59:59Z",
    });

    const effective = getEffectiveAutoDirection(
      { rating: "green" },
      [{ finding: freshGreen, effective: getEffectiveFindingRating(freshGreen, now, true) }],
      true,
    );

    expect(effective).toEqual({ rating: "purple", subType: "stale", isStale: true });
  });

  test("preserves non-GREEN auto_direction verbatim even when findings become stale", () => {
    const now = new Date("2026-12-26T10:35:00Z");
    const amber = makeFinding({ id: "f-xw", rating: "amber", stale_at: "2026-12-26T10:30:00Z" });
    const staleGreen = makeFinding({
      id: "f-vis",
      rating: "green",
      stale_at: "2026-12-26T10:20:00Z",
    });

    const effective = getEffectiveAutoDirection({ rating: "amber" }, [
      { finding: amber, effective: getEffectiveFindingRating(amber, now) },
      { finding: staleGreen, effective: getEffectiveFindingRating(staleGreen, now) },
    ]);

    expect(effective).toEqual({ rating: "amber", subType: null, isStale: true });
  });
});

describe("sortFindingsForDisplay", () => {
  test("orders findings by exact severity and exceeds_red precedence", () => {
    const items: Finding[] = [
      makeFinding({ id: "note", kind: "note", rating: undefined }),
      makeFinding({ id: "green", rating: "green" }),
      makeFinding({ id: "purple-incomplete", rating: "purple", sub_type: "incomplete" }),
      makeFinding({
        id: "purple-judge",
        rating: "purple",
        sub_type: "judgement",
        exceeds_red: false,
      }),
      makeFinding({ id: "amber", rating: "amber", exceeds_red: false }),
      makeFinding({ id: "unknown", rating: "unknown" }),
      makeFinding({
        id: "purple-judge-red",
        rating: "purple",
        sub_type: "judgement",
        exceeds_red: true,
      }),
      makeFinding({ id: "amber-red", rating: "amber", exceeds_red: true }),
      makeFinding({ id: "red", rating: "red" }),
    ];

    const sorted = sortFindingsForDisplay(items);
    expect(sorted.map((item) => item.id)).toEqual([
      "red",
      "amber-red",
      "purple-judge-red",
      "unknown",
      "amber",
      "purple-judge",
      "purple-incomplete",
      "green",
      "note",
    ]);
  });

  test("promotes stale GREEN findings ahead of fresh GREEN when deviceNow is supplied", () => {
    const now = new Date("2026-12-26T10:30:00Z");
    const fresh = makeFinding({ id: "fresh", rating: "green", stale_at: "2026-12-26T12:00:00Z" });
    const stale = makeFinding({ id: "stale", rating: "green", stale_at: "2026-12-26T10:00:00Z" });

    const sorted = sortFindingsForDisplay([fresh, stale], now);
    expect(sorted.map((item) => item.id)).toEqual(["stale", "fresh"]);
  });
});

describe("useDeviceClock", () => {
  test("returns injected date directly without polling", () => {
    const fixed = new Date("2026-12-26T09:15:00Z");
    const { result } = renderHook(() => useDeviceClock(30_000, fixed));
    expect(result.current).toBe(fixed);
  });

  test("ticks on interval when no injected date is provided", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-26T09:00:00Z"));
      const { result, unmount } = renderHook(() => useDeviceClock(10_000));
      expect(result.current.toISOString()).toBe("2026-12-26T09:00:00.000Z");

      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(result.current.toISOString()).toBe("2026-12-26T09:00:10.000Z");
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test("updates immediately on visibilitychange and focus events and cleans up listeners", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-26T09:00:00Z"));
      const { result, unmount } = renderHook(() => useDeviceClock(30_000));
      expect(result.current.toISOString()).toBe("2026-12-26T09:00:00.000Z");

      vi.setSystemTime(new Date("2026-12-26T09:40:00Z"));
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(result.current.toISOString()).toBe("2026-12-26T09:40:00.000Z");

      vi.setSystemTime(new Date("2026-12-26T10:15:00Z"));
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      expect(result.current.toISOString()).toBe("2026-12-26T10:15:00.000Z");

      const docRemoveSpy = vi.spyOn(document, "removeEventListener");
      const winRemoveSpy = vi.spyOn(window, "removeEventListener");
      unmount();
      expect(docRemoveSpy).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
      expect(winRemoveSpy).toHaveBeenCalledWith("focus", expect.any(Function));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("isSnapshotClockBehind", () => {
  test("detects device clock behind snapshot oldest_input_at, created_at or input fetched_at", () => {
    const snapshot: BriefingSnapshotDetail = {
      id: "snap-1",
      created_at: "2026-12-26T09:10:00Z",
      trigger: "create",
      overall: { rating: "green" },
      auto_direction: { rating: "green" },
      inputs_status: { degraded_checks: 0, missing_inputs: [], later_phase_count: 0, summary: "" },
      oldest_input_at: "2026-12-26T09:05:00Z",
      inputs: [
        {
          id: "in-1",
          source: "metar",
          subject: "LZA1",
          status: "ok",
          fetched_at: "2026-12-26T09:12:00Z",
        },
      ],
      findings: [],
      not_checked: [],
      references: [],
      sources: [],
    };

    expect(isSnapshotClockBehind(snapshot, new Date("2026-12-26T09:11:00Z"))).toBe(false);
    expect(isSnapshotClockBehind(snapshot, new Date("2026-12-26T09:09:00Z"))).toBe(true);
  });
});

describe("getEndedDepartureWindowMin", () => {
  const ETD = "2026-12-26T12:00:00Z";
  const DUE = "2026-12-26T10:00:00Z";
  const windowOf = (
    staleAt: Array<string | null>,
    overrides?: Partial<BriefingSnapshotDetail>,
    now = DUE,
    refresh: string | null = DUE,
  ) => {
    // each reading stands for itself: the app remembers the latest time it has seen
    resetServerTime();
    return getEndedDepartureWindowMin(
      {
        created_at: "2026-12-26T09:00:00Z",
        auto_direction: { rating: "green" },
        findings: staleAt.map((stale_at) =>
          makeFinding({
            stale_at,
            values: refresh ? { departure_refresh_utc: refresh } : null,
          }),
        ),
        ...overrides,
      } as BriefingSnapshotDetail,
      ETD,
      new Date(now),
    );
  };

  const ends = (...args: Parameters<typeof windowOf>) => windowOf(...args) !== null;

  test("takes the window from the findings", () => {
    const early = "2026-12-26T11:00:00Z";
    expect(windowOf([DUE])).toBe(120);
    expect(windowOf([early], {}, early, early)).toBe(60);
    // a briefing which names no window has none to speak of
    expect(windowOf([DUE], {}, DUE, null)).toBeNull();
    expect(windowOf([DUE], {}, DUE, "unreadable")).toBeNull();
  });

  test("ends at the departure time", () => {
    expect(ends([DUE], {}, "2026-12-26T11:59:59Z")).toBe(true);
    expect(ends([DUE], {}, ETD)).toBe(false);
  });

  test("holds from 2 h before departure for a briefing made earlier", () => {
    expect(ends([DUE, "2026-12-26T11:00:00Z"])).toBe(true);
    // a GREEN without an end is stale, which this notice does not explain
    expect(ends([DUE, null])).toBe(false);
    expect(ends([DUE], {}, "2026-12-26T09:59:59Z")).toBe(false);
  });

  test("holds for a run which crossed the 2 h point", () => {
    // the end is set from the start of the evaluation, `created_at` comes later
    expect(ends([DUE], { created_at: "2026-12-26T10:00:20Z" }, "2026-12-26T10:01:00Z")).toBe(true);
  });

  test("does not hold for any other cause", () => {
    expect(ends([DUE], { auto_direction: { rating: "amber" } })).toBe(false);
    expect(ends([DUE, "2026-12-26T09:30:00Z"])).toBe(false);
    expect(ends([DUE, "unreadable"])).toBe(false);
    expect(ends(["2026-12-26T10:30:00Z"], {}, "2026-12-26T11:00:00Z")).toBe(false);
    expect(ends([])).toBe(false);
  });
});

describe("a GREEN direction without a GREEN check", () => {
  test("is shown as stale", () => {
    const effective = getEffectiveAutoDirection({ rating: "green" }, []);

    expect(effective).toEqual({ rating: "purple", subType: "stale", isStale: true });
  });
});

describe("an aerodrome of a route rated GREEN without a check", () => {
  const findings = [makeRouteFinding("departure", "LZA1")];
  const green = [makeAerodrome("departure"), makeAerodrome("destination")];

  test.each<[string, Parameters<typeof hasGreenAerodromeWithoutCheck>[0], boolean]>([
    ["one lacks its own", { aerodromes: green, findings }, true],
    ["each has one", { aerodromes: green.slice(0, 1), findings }, false],
    ["a quick check", { findings }, false],
    [
      "it has no data",
      { aerodromes: [makeAerodrome("destination", { reference_data: false })], findings },
      false,
    ],
  ])("is found when %s: %s", (_case, snapshot, expected) => {
    expect(hasGreenAerodromeWithoutCheck(snapshot)).toBe(expected);
  });

  test("is not one of which only the two hours before departure ended the GREEN", () => {
    const due = "2026-12-26T08:00:00Z";
    const snapshot = makeRouteSnapshot({
      auto_direction: { rating: "green" },
      findings: [
        makeRouteFinding("departure", "LZA1", {
          stale_at: due,
          values: { departure_refresh_utc: due },
        }),
      ],
    });
    const at = new Date("2026-12-26T09:00:00Z");
    const only = { ...snapshot, aerodromes: snapshot.aerodromes?.slice(0, 1) };

    expect(getEndedDepartureWindowMin(only, "2026-12-26T10:00:00Z", at)).toBe(120);
    expect(getEndedDepartureWindowMin(snapshot, "2026-12-26T10:00:00Z", at)).toBeNull();
  });
});
