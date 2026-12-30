import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { LatestReportsCard } from "./latest-reports-card";
import type { Finding } from "./types";

function report(
  id: string,
  subject: string,
  reason: string,
  values: Record<string, unknown>,
): Finding {
  return {
    id,
    kind: "note",
    note_id: "latest_report",
    subject,
    subject_role: "departure",
    exceeds_red: false,
    reason,
    values,
    input_ids: [],
  };
}

const OWN = report("a", "LZA1", "Latest report from LZA1, 0750Z. Fog. Not part of the rating.", {
  station_icao: "LZA1",
  issued_at_utc: "2026-12-26T07:50:00Z",
});
const OTHER = report(
  "b",
  "LZC3",
  "Latest report from LZD4 (12 NM), 0750Z (0850 LT). Thunderstorm, +TSRA. Not part of the rating.",
  { station_icao: "LZD4", issued_at_utc: "2026-12-26T07:50:00Z", distance_nm: 12.3 },
);

const names = new Map([
  ["LZA1", "Alpha"],
  ["LZC3", "Bravo"],
]);

const NOW = Date.parse("2026-12-26T08:00:00Z");

const entries = () => screen.getAllByRole("listitem").map((item) => item.textContent);

describe("LatestReportsCard", () => {
  test("names the aerodrome and the time, and another station with its distance", () => {
    render(<LatestReportsCard nowMs={NOW} findings={[OWN, OTHER]} aerodromeNames={names} />);

    expect(screen.getByRole("region", { name: "Latest reports" })).toBeInTheDocument();
    expect(entries()).toEqual([
      "iLZA1 Alpha · 0750ZFog. Not part of the rating.",
      "iLZC3 Bravo · 0750ZFrom LZD4 (12 NM)Thunderstorm, +TSRA. Not part of the rating.",
    ]);
    expect(screen.queryByText(/Latest report from/)).not.toBeInTheDocument();
  });

  test("shows the report of an aerodrome with two roles once", () => {
    render(
      <LatestReportsCard
        nowMs={NOW}
        findings={[OWN, { ...OWN, id: "c", subject_role: "destination" }]}
        aerodromeNames={new Map()}
      />,
    );

    expect(entries()).toEqual(["iLZA1 · 0750ZFog. Not part of the rating."]);
  });

  test("keeps a sentence which it cannot shorten", () => {
    render(
      <LatestReportsCard
        nowMs={NOW}
        findings={[report("a", "LZA1", "A sentence of another kind.", {})]}
        aerodromeNames={new Map()}
      />,
    );

    expect(entries()).toEqual(["iLZA1A sentence of another kind."]);
  });

  test("names the role when the report counts for another role of the aerodrome", () => {
    render(
      <LatestReportsCard
        nowMs={NOW}
        findings={[{ ...OWN, subject_role: "destination" }]}
        aerodromes={[
          { subject: "LZA1", role: "departure" },
          { subject: "LZA1", role: "destination" },
        ]}
        aerodromeNames={names}
      />,
    );

    expect(entries()).toEqual(["iDestination LZA1 Alpha · 0750ZFog. Not part of the rating."]);
  });

  test("names no role when every role of the aerodrome has the report", () => {
    render(
      <LatestReportsCard
        nowMs={NOW}
        findings={[OWN, { ...OWN, id: "c", subject_role: "destination" }]}
        aerodromes={[
          { subject: "LZA1", role: "departure" },
          { subject: "LZA1", role: "destination" },
          { subject: "LZC3", role: "alternate" },
        ]}
        aerodromeNames={new Map()}
      />,
    );

    expect(entries()).toEqual(["iLZA1 · 0750ZFog. Not part of the rating."]);
  });

  test.each<[string, Record<string, unknown>]>([
    ["station", { issued_at_utc: "2026-12-26T07:50:00Z", distance_nm: 12 }],
    ["time", { station_icao: "LZD4", distance_nm: 12 }],
    ["distance", { station_icao: "LZD4", issued_at_utc: "2026-12-26T07:50:00Z" }],
    ["readable time", { station_icao: "LZD4", distance_nm: 12, issued_at_utc: "soon" }],
  ])("shows the whole sentence without the %s", (_missing, values) => {
    const reason = "Latest report from LZD4 (12 NM), 0750Z. Fog. Not part of the rating.";
    render(
      <LatestReportsCard
        nowMs={NOW}
        findings={[report("a", "LZC3", reason, values)]}
        aerodromeNames={new Map()}
      />,
    );

    // the line above gives no time beside the one of the sentence
    expect(entries()).toEqual([`iLZC3${reason}`]);
  });

  test("adds the date to a report which is not from today", () => {
    render(
      <LatestReportsCard
        nowMs={Date.parse("2026-12-27T00:10:00Z")}
        findings={[OWN]}
        aerodromeNames={new Map()}
      />,
    );

    expect(entries()).toEqual(["iLZA1 · 26 Dec 0750ZFog. Not part of the rating."]);
  });

  test("is left out without such a note", () => {
    const { container } = render(
      <LatestReportsCard
        nowMs={NOW}
        findings={[{ ...OWN, note_id: "other" }]}
        aerodromeNames={names}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
