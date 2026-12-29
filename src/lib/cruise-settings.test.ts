import { describe, expect, test } from "vitest";

import {
  cruiseOptions,
  isSamePerfOptions,
  pruneOptions,
  resolvePerfOptions,
  toggleDefault,
  toggleOption,
} from "@/lib/cruise-settings";
import { makeCruiseType, makeRegistration } from "@/test/cruise";

describe("the cruise settings of a type", () => {
  test("are its profiles with their speeds over the whole table", () => {
    expect(cruiseOptions(makeCruiseType())).toEqual([
      { key: "eco", label: "Economy 55 %", range: "95 to 104 kt by altitude" },
      { key: "fast", label: "fast", range: "114 kt by altitude" },
      { key: "long", label: "Long range 45 %", range: null },
      { key: "normal", label: "Normal 65 %", range: "105 to 114 kt by altitude" },
    ]);
  });

  test("leave out of the speeds the points which give no time", () => {
    const points = [
      { pressure_alt_ft: 0, tas_kt: 9 },
      { tas_kt: 130 },
      { pressure_alt_ft: 2000, tas_kt: 100 },
    ];
    expect(cruiseOptions(makeCruiseType({ profiles: { eco: { points } } }))).toEqual([
      { key: "eco", label: "eco", range: "100 kt by altitude" },
    ]);
  });

  test("are none without cruise tables", () => {
    expect(cruiseOptions(makeCruiseType({ profiles: null }))).toEqual([]);
    expect(cruiseOptions(undefined)).toEqual([]);
  });
});

describe("the choice", () => {
  test("has the first one ticked as default and moves it on with the default unticked", () => {
    const one = toggleOption(null, "eco");
    expect(one).toEqual({ options: ["eco"], default: "eco" });
    const two = toggleOption(one, "normal");
    expect(two).toEqual({ options: ["eco", "normal"], default: "eco" });
    expect(toggleDefault(two, "normal")).toEqual({ options: ["eco", "normal"], default: "normal" });
    expect(toggleOption(two, "eco")).toEqual({ options: ["normal"], default: "normal" });
    expect(toggleOption(one, "eco")).toBeNull();
  });

  test("takes at most three", () => {
    const full = { options: ["eco", "fast", "long"], default: "eco" };
    expect(toggleOption(full, "normal")).toEqual(full);
  });

  test("is the same in any order", () => {
    const one = { options: ["eco", "fast"], default: "eco" };
    expect(isSamePerfOptions(one, { options: ["fast", "eco"], default: "eco" })).toBe(true);
    expect(isSamePerfOptions(one, { ...one, default: "fast" })).toBe(false);
    expect(isSamePerfOptions(one, null)).toBe(false);
    expect(isSamePerfOptions(null, null)).toBe(true);
  });

  test("of an aircraft is the preferred one, else the default of its type", () => {
    const preferred = { options: ["eco"], default: "eco" };
    const type = makeCruiseType({ defaultProfile: "normal" });
    expect(
      resolvePerfOptions(makeRegistration({ preferred_perf_options: preferred }), type),
    ).toEqual(preferred);
    expect(resolvePerfOptions(makeRegistration(), type)).toEqual({
      options: ["normal"],
      default: "normal",
    });
    expect(resolvePerfOptions(makeRegistration(), makeCruiseType())).toBeNull();
  });

  test("leaves out of the preferred one what the type lost", () => {
    const type = makeCruiseType({ defaultProfile: "normal" });
    const of = (options: string[], chosen: string) =>
      resolvePerfOptions(
        makeRegistration({ preferred_perf_options: { options, default: chosen } }),
        type,
      );
    expect(of(["eco", "gone"], "eco")).toEqual({ options: ["eco"], default: "eco" });
    expect(of(["eco", "gone"], "gone")).toEqual({ options: ["normal"], default: "normal" });
  });

  test("keeps nothing of a type without settings, and all of one which is not loaded", () => {
    const value = { options: ["eco"], default: "eco" };
    expect(pruneOptions(value, [])).toBeNull();
    expect(pruneOptions(value, undefined)).toEqual(value);
  });
});
