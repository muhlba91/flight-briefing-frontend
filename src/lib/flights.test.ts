import { describe, expect, test } from "vitest";

import {
  formatCheckedWindow,
  formatFlightTitle,
  formatRouteEnds,
  formatSubject,
} from "@/lib/flights";

test("keeps two route ends from right to left in their order", () => {
  const end = (name: string) => ({ icao: null, name, lat: 47, lon: 16 });

  expect(formatRouteEnds({ departure: end("\u05D0"), destination: end("\u05D1") })).toBe(
    "\u2068\u05D0\u2069 → \u2068\u05D1\u2069",
  );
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

describe("formatCheckedWindow over midnight", () => {
  test("dates the end which falls on another day than the departure", () => {
    expect(formatCheckedWindow(new Date("2026-12-26T23:30:00Z"), 15, 60)).toBe(
      "2315Z - 27 Dec 0030Z",
    );
    expect(formatCheckedWindow(new Date("2026-12-27T00:05:00Z"), 15, 60)).toBe(
      "26 Dec 2350Z - 0105Z",
    );
  });
});
