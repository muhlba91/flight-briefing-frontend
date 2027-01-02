import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { AerodromeNotes } from "./aerodrome-notes";
import type { Finding } from "./types";

function note(
  id: string,
  noteId: string,
  reason: string,
  values: Record<string, unknown>,
): Finding {
  return {
    id,
    kind: "note",
    note_id: noteId,
    subject: "LZA1",
    subject_role: "departure",
    exceeds_red: false,
    reason,
    values,
    input_ids: [],
  };
}

const NOT_RATED = "Not part of the rating.";
const HAZARDS = "Only hazards count.";

function stationNote(
  id: string,
  kind: "report" | "forecast",
  station: string,
  conditions: string[],
  closing: "not_rated" | "hazards_only" | undefined,
  issuedAt: string | undefined = "2026-12-26T11:50:00Z",
): Finding {
  const sentence = closing === "not_rated" ? NOT_RATED : closing === "hazards_only" ? HAZARDS : "";
  return note(
    id,
    kind === "report" ? "other_station_report" : "other_station_forecast",
    `${kind} of ${station}: ${conditions.join(", ")}. ${sentence}`.trim(),
    {
      station_icao: station,
      distance_nm: 8.5,
      conditions,
      ...(closing ? { closing } : {}),
      ...(issuedAt ? { issued_at_utc: issuedAt } : {}),
    },
  );
}

const groups = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-slot="note-station"]')].map((group) => group.textContent);
const lines = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-slot="note-line"]')].map((line) => line.textContent);

describe("AerodromeNotes", () => {
  test("groups the notes by station with one closing for each", () => {
    const { container } = render(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[
          stationNote("a", "report", "LZB2", ["BR", "Temp/dewpoint spread 1.0 C"], "not_rated"),
          stationNote("b", "report", "LZF6", ["Thunderstorm"], "hazards_only"),
          stationNote("c", "forecast", "LZB2", ["-RA"], "not_rated", "2026-12-26T11:00:00Z"),
        ]}
      />,
    );

    expect(screen.getByRole("region", { name: "Keep in mind, LZA1" })).toBeInTheDocument();
    expect(groups(container)).toEqual([
      "LZB2 · 8 NMNot part of the ratingReport 1150Z BR, temp/dewpoint spread 1.0 CForecast issued 1100Z -RA",
      "LZF6 · 8 NMOnly hazards countReport 1150Z Thunderstorm",
    ]);
  });

  test("marks each line when the closings of a station differ", () => {
    const { container } = render(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[
          stationNote("a", "report", "LZB2", ["Thunderstorm"], "hazards_only"),
          stationNote("c", "forecast", "LZB2", ["-RA"], "not_rated"),
        ]}
      />,
    );

    expect(lines(container)).toEqual([
      "Report 1150Z Thunderstorm · Only hazards count",
      "Forecast issued 1150Z -RA · Not part of the rating",
    ]);
  });

  test("gives a note without a closing none beside one which has one", () => {
    const { container } = render(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[
          stationNote("a", "report", "LZB2", ["unreadable groups"], undefined),
          stationNote("c", "forecast", "LZB2", ["Fog", "after the window: CB"], "not_rated"),
        ]}
      />,
    );

    expect(lines(container)).toEqual([
      "Report 1150Z unreadable groups",
      "Forecast issued 1150Z FogAfter the window CB · Not part of the rating",
    ]);
  });

  test("keeps what applies only after the window on a line of its own", () => {
    const { container } = render(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[
          stationNote("a", "report", "LZB2", ["Fog", "after the window: CB"], "not_rated"),
          stationNote(
            "c",
            "forecast",
            "LZB2",
            ["after the window: gust spread over your limit"],
            "not_rated",
          ),
        ]}
      />,
    );

    expect(lines(container)).toEqual([
      "Report 1150Z FogAfter the window CB",
      "Forecast issued 1150Z After the window: gust spread over your limit",
    ]);
  });

  test("says no time which is not known and writes local time when chosen", () => {
    const unread = stationNote("a", "report", "LZB2", ["unreadable groups"], undefined, undefined);
    delete unread.values?.issued_at_utc;
    const { container, rerender } = render(<AerodromeNotes aerodrome="LZA1" notes={[unread]} />);

    expect(lines(container)).toEqual(["Report unreadable groups"]);

    rerender(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[stationNote("b", "report", "LZB2", ["BR"], "not_rated")]}
        timeDisplay="local"
      />,
    );
    expect(lines(container)).toEqual(["Report 1150Z (1250 LT) BR"]);
  });

  test("words a distant forecast and keeps what the server says about other reports", () => {
    const values = { station_icao: "LZE5", distance_nm: 37 };
    const { container, rerender } = render(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[
          note(
            "d",
            "distant_forecast",
            "Forecast from LZE5, 37 NM away. No report from LZA1 or nearby.",
            values,
          ),
        ]}
      />,
    );

    expect(groups(container)).toEqual([
      "LZE5 · 37 NMForecast from this station. No report from LZA1 or nearby.",
    ]);

    rerender(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[
          note("d", "distant_forecast", "Forecast from LZE5, 8 NM away.", {
            ...values,
            distance_nm: 8.2,
          }),
          stationNote("a", "report", "LZE5", ["BR"], "not_rated"),
        ]}
      />,
    );
    // the forecast rates, so the closing of the report is not the one of the station
    expect(groups(container)).toEqual([
      "LZE5 · 8 NMReport 1150Z BR · Not part of the ratingForecast from this station.",
    ]);
  });

  test("shows the sentence of a note which it cannot take apart", () => {
    const old = stationNote("a", "report", "LZB2", ["BR"], "not_rated");
    delete old.values?.closing;
    render(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[old, note("e", "estimated_runway_heading", "RWY 09 heading is estimated.", {})]}
      />,
    );

    expect(screen.getByText("report of LZB2: BR. Not part of the rating.")).toBeInTheDocument();
    expect(screen.getByText("RWY 09 heading is estimated.")).toBeInTheDocument();
  });

  test.each([
    ["Forecast from LZE5, 37 NM away. Its TAF is amended.", { distance_nm: 37 }],
    [
      "Forecast from LZE5, 37 NM away. No report from LZA1 or nearby. One more.",
      { distance_nm: 37 },
    ],
    ["Forecast from LZE5, 37 NM away.", {}],
  ])("shows a distant forecast which it cannot word as the server does: %s", (reason, distance) => {
    const { container } = render(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[note("d", "distant_forecast", reason, { station_icao: "LZE5", ...distance })]}
      />,
    );

    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(groups(container)).toEqual([]);
  });

  const timed = (kind: "report" | "forecast", values: Record<string, unknown>) =>
    note(
      "a",
      kind === "report" ? "other_station_report" : "other_station_forecast",
      `${kind === "report" ? "Report of LZB2 (8 NM), 0850Z" : "Forecast of LZB2 (8 NM), issued 0800Z"}: BR. Not part of the rating.`,
      { station_icao: "LZB2", conditions: ["BR"], closing: "not_rated", ...values },
    );

  test.each<[string, "report" | "forecast", Record<string, unknown>]>([
    ["a report without a distance", "report", { issued_at_utc: "2026-12-26T08:50:00Z" }],
    ["a forecast without a distance", "forecast", { issued_at_utc: "2026-12-26T08:00:00Z" }],
    ["a report without its time", "report", { distance_nm: 8 }],
    ["a forecast without its time", "forecast", { distance_nm: 8 }],
    ["an unreadable time", "report", { distance_nm: 8, issued_at_utc: "soon" }],
  ])("shows the sentence of %s", (_case, kind, values) => {
    const shown = timed(kind, values);
    const { container } = render(<AerodromeNotes aerodrome="LZA1" notes={[shown]} />);

    expect(screen.getByText(shown.reason)).toBeInTheDocument();
    expect(groups(container)).toEqual([]);
  });

  test("leaves out an unreadable time of a sentence which names none", () => {
    const { container } = render(
      <AerodromeNotes
        aerodrome="LZA1"
        notes={[stationNote("a", "report", "LZB2", ["BR"], "not_rated", "soon")]}
      />,
    );

    expect(lines(container)).toEqual(["Report BR"]);
  });

  test("shows nothing without notes", () => {
    const { container } = render(<AerodromeNotes aerodrome="LZA1" notes={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});

test("shows an overdue forecast as the server words it", () => {
  render(
    <AerodromeNotes
      aerodrome="Departure LZA1"
      notes={[note("n-overdue", "overdue_forecast", "The 1115Z forecast is overdue.", {})]}
    />,
  );

  expect(screen.getByText("The 1115Z forecast is overdue.")).toBeVisible();
});
