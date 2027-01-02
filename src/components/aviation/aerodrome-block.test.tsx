import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { AerodromeBlock } from "./aerodrome-block";
import type { Finding, SnapshotInput } from "./types";

const sampleInputs: SnapshotInput[] = [
  {
    id: "in-metar",
    source: "metar",
    subject: "LZA1",
    station_icao: "LZA1",
    station_category: "own",
    status: "ok",
    issued_at: "2026-12-26T09:00:00Z",
    fetched_at: "2026-12-26T09:05:00Z",
    payload: "METAR LZA1 260900Z 04011G18KT 9999 FEW045 04/M02 Q1022",
  },
];

function buildAllGreenFindings(): Finding[] {
  return [
    {
      id: "f-vis",
      kind: "check",
      check_code: "visibility",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "green",
      exceeds_red: false,
      reason: "Visibility 10 km",
      stale_at: "2026-12-26T10:20:00Z",
      input_ids: ["in-metar"],
    },
    {
      id: "f-day",
      kind: "check",
      check_code: "daylight",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "green",
      exceeds_red: false,
      reason: "4 h before sunset",
      stale_at: "2027-01-20T23:59:59Z",
      input_ids: [],
    },
  ];
}

describe("AerodromeBlock", () => {
  test("starts collapsed when all findings are GREEN and auto-expands on client-side staleness", () => {
    const findings = buildAllGreenFindings();
    const { container, rerender } = render(
      <AerodromeBlock
        icao="LZA1"
        roleLabel="Departure"
        findings={findings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Departure LZA1" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);

    rerender(
      <AerodromeBlock
        icao="LZA1"
        roleLabel="Departure"
        findings={findings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T10:25:00Z")}
      />,
    );

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByText("was GREEN").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("starts expanded when flagged, switches backend-evaluated runway ends, renders Keep in mind and sorts findings", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    const findings: Finding[] = [
      {
        id: "f-vis",
        kind: "check",
        check_code: "visibility",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        exceeds_red: false,
        reason: "Visibility 10 km",
        input_ids: [],
      },
      {
        id: "f-sw",
        kind: "check",
        check_code: "surface_wind",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "amber",
        basis: "personal",
        exceeds_red: false,
        reason: "Wind gusts 18 kt",
        input_ids: [],
      },
      {
        id: "f-xw",
        kind: "check",
        check_code: "crosswind",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "purple",
        sub_type: "judgement",
        basis: "aircraft",
        exceeds_red: true,
        reason: "Steady 11 kt, gusts 18 kt > 14 kt aircraft RED limit",
        input_ids: ["in-metar"],
        values: {
          chosen_designator: "31L",
          reciprocal_designator: "13R",
          heading_true_deg: 310,
          heading_source: "estimated",
          surface: "Bitumen",
          length_m: 950,
          steady_crosswind_kt: 10.4,
          steady_crosswind_display_kt: 11,
          gust_crosswind_kt: 17.9,
          gust_crosswind_display_kt: 18,
          wind_dir_true_deg: 40,
          wind_speed_kt: 11,
          personal_limit_kt: 10,
          red_limit_kt: 14,
          poh_limit_kt: 17,
          runway_ends: [
            {
              designator: "31L",
              reciprocal: "13R",
              heading_true_deg: 310,
              heading_source: "estimated",
              steady_crosswind_kt: 10.4,
              steady_crosswind_display_kt: 11,
              gust_crosswind_kt: 17.9,
              gust_crosswind_display_kt: 18,
              surface: "Bitumen",
              length_m: 950,
            },
            {
              designator: "13R",
              reciprocal: "31L",
              heading_true_deg: 130,
              heading_source: "estimated",
              steady_crosswind_kt: 11.0,
              steady_crosswind_display_kt: 11,
              gust_crosswind_kt: 18.0,
              gust_crosswind_display_kt: 18,
              surface: "Bitumen",
              length_m: 950,
            },
          ],
        },
      },
      {
        id: "f-cig",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "amber",
        basis: "personal",
        exceeds_red: false,
        reason: "BKN018 at 1,800 ft",
        input_ids: ["in-metar"],
        values: {
          ceiling_at_field_ft: 1800,
          cloud_label: "BKN018",
          personal_limit_ft: 2500,
          red_limit_ft: 1500,
        },
      },
      {
        id: "f-day",
        kind: "check",
        check_code: "daylight",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        exceeds_red: false,
        reason: "3 h before sunset",
        input_ids: [],
        values: {
          bcmt_utc: "2026-12-26T06:08:00Z",
          sunrise_utc: "2026-12-26T06:44:00Z",
          sunset_utc: "2026-12-26T15:07:00Z",
          ecet_utc: "2026-12-26T15:43:00Z",
          margin_before_sunset_min: 180,
        },
      },
      {
        id: "n-1",
        kind: "note",
        subject: "LZA1",
        subject_role: "quick_check",
        exceeds_red: false,
        reason: "Runway direction estimated with ±7 deg uncertainty",
        input_ids: [],
      },
    ];

    const { container } = render(
      <AerodromeBlock
        icao="LZA1"
        name="Test Airfield"
        roleLabel="Departure"
        etaLabel="ETD 0930Z"
        findings={findings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
        unverifiedAircraft
        onSelectFinding={onSelect}
      />,
    );

    expect(screen.getByText("RWY 31L")).toBeInTheDocument();
    // the header names the time, which the ceiling drawing does not repeat
    expect(screen.getAllByText("ETD 0930Z")).toHaveLength(1);
    expect(screen.getByText("estimated ±7°")).toBeInTheDocument();
    expect(screen.getByText("Keep in mind")).toBeInTheDocument();
    expect(
      screen.getByText("Runway direction estimated with ±7 deg uncertainty"),
    ).toBeInTheDocument();
    expect(screen.getByText("unverified")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "13R" }));
    expect(screen.getByText("RWY 13R")).toBeInTheDocument();
    expect(screen.getByText("Assumed RWY 31L")).toBeInTheDocument();

    const rowButtons = container.querySelectorAll('[data-slot="finding-rows"] button');
    expect(rowButtons[0]).toHaveTextContent("Crosswind");
    expect(container.querySelector('[data-slot="daylight-row"]')).toHaveTextContent("Daylight");
    for (const button of rowButtons) {
      expect(button).not.toHaveTextContent("Daylight");
    }

    const rawLimitButtons = screen.getAllByRole("button", { name: "Raw & limits ›" });
    for (const button of rawLimitButtons) {
      expect(button.className).toContain("text-instrument-link");
    }

    await user.click(rawLimitButtons[0]);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "f-xw" }));

    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("does not invent fallback limits when backend values omit limits", () => {
    const findings: Finding[] = [
      {
        id: "f-xw",
        kind: "check",
        check_code: "crosswind",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "amber",
        exceeds_red: false,
        reason: "Crosswind 8 kt",
        input_ids: ["in-metar"],
        values: {
          chosen_designator: "31L",
          heading_true_deg: 310,
          steady_crosswind_kt: 8,
          steady_crosswind_display_kt: 8,
        },
      },
      {
        id: "f-cig",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "unknown",
        exceeds_red: false,
        reason: "Ceiling unavailable",
        input_ids: ["in-metar"],
        values: {
          cloud_label: "BKN",
        },
      },
    ];

    render(
      <AerodromeBlock
        icao="LZA1"
        findings={findings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.queryByText("10 pers")).not.toBeInTheDocument();
    expect(screen.queryByText("2,500 ft personal")).not.toBeInTheDocument();
    expect(screen.queryByText("1,500 ft legal RED")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: /^Ceiling unavailable/ })).toBeInTheDocument();
  });

  test("renders non-green CrosswindScale safe zone when stale, displays CAVOK on purple ceiling, and uses ceiling_display_ft for negative adjusted ceilings", () => {
    const findings: Finding[] = [
      {
        id: "f-xw-stale",
        kind: "check",
        check_code: "crosswind",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        exceeds_red: false,
        reason: "Crosswind 6 kt",
        stale_at: "2026-12-26T09:00:00Z",
        input_ids: ["in-metar"],
        values: {
          chosen_designator: "31L",
          heading_true_deg: 310,
          steady_crosswind_kt: 6,
          steady_crosswind_display_kt: 6,
          personal_limit_kt: 10,
          red_limit_kt: 14,
        },
      },
      {
        id: "f-cig-neg",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "red",
        exceeds_red: false,
        reason: "VV001 adjusted to 0 ft",
        input_ids: ["in-metar"],
        values: {
          ceiling_at_field_ft: -100,
          ceiling_display_ft: 0,
          base_at_station_ft: 100,
          cloud_label: "VV001",
          personal_limit_ft: 2500,
          red_limit_ft: 1500,
        },
      },
    ];

    const { rerender } = render(
      <AerodromeBlock
        icao="LZA1"
        findings={findings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByTestId("zone-safe")).not.toHaveAttribute("fill", "var(--zone-safe)");
    expect(screen.getByTestId("zone-safe")).toHaveAttribute("data-stale", "true");
    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent(
      "VV001 · 0 ft field (100 ft stn)",
    );
    expect(screen.getByTestId("ceiling-cloud-pill")).not.toHaveTextContent("-100 ft");

    const cavokPurpleFindings: Finding[] = [
      {
        id: "f-cig-cavok",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "purple",
        sub_type: "incomplete",
        exceeds_red: false,
        reason: "CAVOK from distant proxy",
        input_ids: ["in-metar"],
        values: {
          ceiling_state: "no_ceiling",
          cloud_label: "CAVOK",
          personal_limit_ft: 2500,
          red_limit_ft: 1500,
        },
      },
    ];

    rerender(
      <AerodromeBlock
        icao="LZA1"
        findings={cavokPurpleFindings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent(/CAVOK/);
    expect(screen.getByTestId("ceiling-cloud-pill")).not.toHaveTextContent("Ceiling unavailable");

    const staleTafTrendFindings: Finding[] = [
      {
        id: "f-cig-stale-trend",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        exceeds_red: false,
        reason: "BKN035 with improving TAF",
        stale_at: "2026-12-26T09:00:00Z",
        input_ids: ["in-metar"],
        values: {
          ceiling_at_field_ft: 3500,
          ceiling_display_ft: 3500,
          cloud_label: "BKN035",
          taf_trend_label: "BECMG SCT050",
          taf_trend_rating: "green",
          personal_limit_ft: 2500,
          red_limit_ft: 1500,
        },
      },
    ];

    rerender(
      <AerodromeBlock
        icao="LZA1"
        findings={staleTafTrendFindings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    const trendPill = screen.getByTestId("ceiling-taf-trend-pill");
    expect(trendPill.querySelector("rect")).toHaveAttribute("fill", "none");
    expect(trendPill.querySelector("text")).toHaveClass("aviation-svg-pill-ended");
  });

  test("renders Ceiling unavailable for unreadable CAVOK ceiling (VV///) and preserves CAVOK for stale GREEN ceiling from ceiling_state", () => {
    const unreadableCavokFindings: Finding[] = [
      {
        id: "f-cig-unreadable-cavok",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "purple",
        sub_type: "incomplete",
        exceeds_red: false,
        reason: "CAVOK with unreadable vertical visibility",
        input_ids: ["in-metar"],
        values: {
          ceiling_state: "unreadable",
          cloud_label: "CAVOK",
          personal_limit_ft: 2500,
          red_limit_ft: 1500,
        },
      },
    ];

    const { rerender } = render(
      <AerodromeBlock
        icao="LZA1"
        findings={unreadableCavokFindings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByRole("img", { name: /^Ceiling unavailable/ })).toBeInTheDocument();
    expect(screen.queryByTestId("ceiling-cloud-pill")).not.toBeInTheDocument();

    const staleGreenCavokFindings: Finding[] = [
      {
        id: "f-cig-stale-cavok",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        exceeds_red: false,
        reason: "No ceiling layer",
        stale_at: "2026-12-26T09:00:00Z",
        input_ids: ["in-metar"],
        values: {
          ceiling_state: "no_ceiling",
          cloud_label: "CAVOK",
          personal_limit_ft: 2500,
          red_limit_ft: 1500,
        },
      },
    ];

    rerender(
      <AerodromeBlock
        icao="LZA1"
        findings={staleGreenCavokFindings}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent(
      "CAVOK · No ceiling reported",
    );
  });
});

test("shows no GREEN TAF trend for a ceiling without an end", () => {
  const ceiling: Finding = {
    id: "f-cig",
    kind: "check",
    check_code: "ceiling",
    subject: "LZA1",
    subject_role: "quick_check",
    rating: "amber",
    exceeds_red: false,
    reason: "BKN018",
    input_ids: [],
    values: {
      ceiling_at_field_ft: 1800,
      ceiling_state: "measured",
      taf_trend_label: "BECMG",
      taf_trend_rating: "green",
    },
  };

  const { container } = render(
    <AerodromeBlock
      icao="LZA1"
      findings={[ceiling]}
      inputs={[]}
      deviceNow={new Date("2026-12-26T09:15:00Z")}
      onSelectFinding={() => {}}
    />,
  );

  const pill = container.querySelector('[data-testid="ceiling-taf-trend-pill"] rect');
  expect(pill?.getAttribute("fill")).toBe("none");
});

describe("AerodromeBlock notes and checks", () => {
  const taf = (id: string, from: string, to: string): SnapshotInput => ({
    id,
    source: "taf",
    subject: "LZA1",
    station_icao: "LZA1",
    station_category: "own",
    status: "ok",
    valid_from: from,
    valid_to: to,
  });

  function check(values: Record<string, unknown>, overrides?: Partial<Finding>): Finding {
    return {
      id: "f-ts",
      kind: "check",
      check_code: "thunderstorm",
      subject: "LZA1",
      subject_role: "departure",
      rating: "red",
      exceeds_red: false,
      reason: "Thunderstorm in the forecast.",
      input_ids: [],
      values,
      ...overrides,
    };
  }

  const renderBlock = (
    findings: Finding[],
    inputs: SnapshotInput[] = [],
    props?: { forceStale?: boolean; roleLabel?: string },
  ) =>
    render(
      <AerodromeBlock
        {...props}
        icao="LZA1"
        findings={findings}
        inputs={inputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

  test("keeps the notes visible, collapsed and expanded", async () => {
    const user = userEvent.setup();
    renderBlock([
      ...buildAllGreenFindings(),
      {
        id: "n-1",
        kind: "note",
        note_id: "after_window_hazard",
        subject: "LZA1",
        subject_role: "quick_check",
        exceeds_red: false,
        reason: "Forecast shortly after the window: hail.",
        input_ids: [],
      },
    ]);

    const trigger = screen.getByRole("button", { name: "LZA1" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Forecast shortly after the window: hail.")).toBeVisible();

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Forecast shortly after the window: hail.")).toBeVisible();
  });

  test.each([
    [{ via_station: "LZE5", distance_nm: 37.2, elev_diff_ft: 1500 }, "via LZE5 (37 NM, +1,500 ft)"],
    [{ via_station: "LZB2", distance_nm: 9, elev_diff_ft: -30 }, "via LZB2 (9 NM, -30 ft)"],
    [{ via_station: "LZB2" }, "via LZB2"],
    // as the server rounds in its sentences: half to even, and never "-0"
    [{ via_station: "LZB2", distance_nm: 8.5, elev_diff_ft: -0.4 }, "via LZB2 (8 NM, +0 ft)"],
  ])("writes the station of a check from %o", (values, text) => {
    renderBlock([check(values)]);

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  test.each([
    [undefined, "Keep in mind, LZA1"],
    ["Departure", "Keep in mind, Departure LZA1"],
  ])("names the notes of an aerodrome with the role %s", (roleLabel, name) => {
    renderBlock(
      [
        {
          id: "n-1",
          kind: "note",
          note_id: "after_window_hazard",
          subject: "LZA1",
          subject_role: "departure",
          exceeds_red: false,
          reason: "Hail.",
          input_ids: [],
        },
      ],
      [],
      { roleLabel },
    );

    expect(screen.getByRole("region", { name })).toBeInTheDocument();
  });

  test("shows no station without via_station", () => {
    renderBlock([check({ station_icao: "LZB2", distance_nm: 9 })]);

    expect(screen.queryByText(/^via /)).not.toBeInTheDocument();
  });

  const ceiling = (inputIds: string[], sourceLabel = "LZA1 TAF") =>
    check(
      { ceiling_state: "measured", ceiling_at_field_ft: 2500, source_label: sourceLabel },
      { id: "f-ceil", check_code: "ceiling", input_ids: inputIds },
    );
  const old = taf("old", "2026-12-26T06:00:00Z", "2026-12-26T15:00:00Z");

  const metar: SnapshotInput = {
    id: "metar",
    source: "metar",
    subject: "LZA1",
    station_icao: "LZA1",
    station_category: "own",
    status: "ok",
  };
  const next = taf("new", "2026-12-26T12:00:00Z", "2026-12-26T21:00:00Z");
  const skyLines = (container: HTMLElement) =>
    container.querySelector('[data-slot="ceiling-sky-lines"]');

  test("tells two TAFs of a station apart below the sky lines, the earlier one first", () => {
    const { container } = renderBlock([ceiling(["metar", "new", "old"])], [metar, next, old]);

    const line = screen.getByText("LZA1 TAF 0600Z to 1500Z / LZA1 TAF 1200Z to 2100Z");
    // text in the drawing does not wrap
    expect(line.closest("svg")).toBeNull();
    expect(skyLines(container)).not.toHaveTextContent("LZA1 TAF");
  });

  test("keeps a source of the server which two TAFs do not make ambiguous", () => {
    const { container } = renderBlock(
      [ceiling(["metar", "new", "old"], "LZA1 METAR")],
      [metar, next, old],
    );

    expect(skyLines(container)).toHaveTextContent("LZA1 METAR");
    expect(screen.queryByText(/0600Z to 1500Z/)).not.toBeInTheDocument();
  });

  test("keeps the source which the server names for a single TAF", () => {
    const { container } = renderBlock([ceiling(["old"])], [old]);

    expect(container.querySelector('[data-slot="ceiling-sky-lines"]')).toHaveTextContent(
      "LZA1 TAF",
    );
    expect(screen.queryByText(/0600Z to 1500Z/)).not.toBeInTheDocument();
  });

  test("adds the dates to the validities of two days", () => {
    renderBlock(
      [ceiling(["old", "new"])],
      [old, taf("new", "2026-12-26T18:00:00Z", "2026-12-27T03:00:00Z")],
    );

    expect(
      screen.getByText(
        "LZA1 TAF 26 Dec 0600Z to 26 Dec 1500Z / LZA1 TAF 26 Dec 1800Z to 27 Dec 0300Z",
      ),
    ).toBeInTheDocument();
  });

  const end = (designator: string, heading: number, rating?: string, subType?: string) => ({
    designator,
    heading_true_deg: heading,
    steady_crosswind_kt: 3,
    ...(rating ? { rating } : {}),
    ...(subType ? { sub_type: subType } : {}),
  });
  const unknownCrosswind = (ends: ReturnType<typeof end>[], overrides?: Partial<Finding>) =>
    check(
      { chosen_designator: "31", heading_true_deg: 310, steady_crosswind_kt: 3, runway_ends: ends },
      { id: "f-xw", check_code: "crosswind", rating: "unknown", ...overrides },
    );
  const well = (container: HTMLElement) =>
    container.querySelector('[data-slot="crosswind-instrument-well"]');
  const scale = () => screen.getByRole("img", { name: /^Crosswind scale/ });
  const expectNoBand = () => {
    expect(screen.getByTestId("zone-safe")).toHaveAttribute("fill", "var(--surface-subtle)");
    expect(screen.getByTestId("zone-safe")).not.toHaveAttribute("data-stale");
  };

  test.each([false, true])(
    "shows the rating of a bad end of an unknown crosswind, stale: %s",
    async (forceStale) => {
      const user = userEvent.setup();
      const values = [end("31", 310, "purple", "incomplete"), end("13", 130, "red")];
      const { container } = renderBlock(
        [
          {
            ...unknownCrosswind(values),
            values: {
              chosen_designator: "31",
              heading_true_deg: 310,
              steady_crosswind_kt: 3,
              personal_limit_kt: 10,
              runway_ends: values,
            },
          },
        ],
        [],
        { forceStale },
      );

      expect(well(container)).toHaveTextContent("? UNKNOWN");
      expect(scale()).toHaveAccessibleName(/not rated/);
      expectNoBand();

      await user.click(screen.getByRole("button", { name: "13" }));

      expect(well(container)).toHaveTextContent("■ RED");
      expect(well(container)).not.toHaveTextContent("UNKNOWN");
      expect(scale()).not.toHaveAccessibleName(/not rated|stale data/);
      expectNoBand();
      // the data of a rated end can be old, as that of a row
      expect(well(container)?.querySelector("[data-expired]") !== null).toBe(forceStale);
      // the check itself stays without a rating
      expect(screen.getByRole("button", { name: /^Crosswind/ })).toHaveTextContent("? UNKNOWN");
    },
  );

  test.each([
    ["amber", undefined, "▲ AMBER"],
    ["purple", "judgement", "◆ PURPLE · judgement"],
    ["purple", "incomplete", "? UNKNOWN"],
    ["green", undefined, "? UNKNOWN"],
    ["unknown", undefined, "? UNKNOWN"],
    [undefined, undefined, "? UNKNOWN"],
  ])("shows for an end rated %s %s of an unknown crosswind: %s", (rating, subType, chip) => {
    const { container } = renderBlock([unknownCrosswind([end("31", 310, rating, subType)])]);

    expect(well(container)).toHaveTextContent(chip);
  });

  test("shows no chip of an end beside a rated crosswind", () => {
    const { container } = renderBlock([
      unknownCrosswind([end("31", 310, "red")], { rating: "amber" }),
    ]);

    expect(well(container)).not.toHaveTextContent("RED");
  });

  test.each([false, true])("does not look rated when unknown, stale: %s", (forceStale) => {
    const values = {
      chosen_designator: "31",
      heading_true_deg: 310,
      steady_crosswind_kt: 3,
      personal_limit_kt: 10,
    };
    const { container } = renderBlock(
      [check(values, { id: "f-xw", check_code: "crosswind", rating: "unknown" })],
      [],
      { forceStale },
    );

    const well = container.querySelector('[data-slot="crosswind-instrument-well"]');
    expect(well).toHaveTextContent("UNKNOWN");
    expect(screen.getByTestId("zone-safe")).toHaveAttribute("fill", "var(--surface-subtle)");
    expect(screen.getByTestId("zone-safe")).not.toHaveAttribute("data-stale");
    expect(container.querySelector('[stroke="var(--rating-purple-border)"]')).toBeNull();
    const scale = screen.getByRole("img", { name: /^Crosswind scale/ });
    expect(scale).toHaveAccessibleName(/not rated/);
    expect(scale).not.toHaveAccessibleName(/stale data/);
  });
});

describe("the ages of the reports in the header of an aerodrome", () => {
  const ETD = "2026-12-26T10:00:00Z";
  const report = (id: string, source: string, issued: string, more?: Partial<SnapshotInput>) => ({
    id,
    source,
    subject: "LZA1",
    station_icao: "LZA1",
    status: "ok" as const,
    issued_at: issued,
    valid_from: issued,
    ...more,
  });
  const header = (inputs: SnapshotInput[], now = "2026-12-26T09:55:00Z") =>
    render(
      <AerodromeBlock
        icao="LZA1"
        findings={buildAllGreenFindings()}
        inputs={inputs}
        etdUtc={ETD}
        deviceNow={new Date(now)}
      />,
    ).container.querySelector('[data-slot="report-ages"]');

  test("names each METAR with its age and each TAF by its issue", () => {
    expect(
      header([
        report("m", "metar", "2026-12-26T09:20:00Z"),
        report("t2", "taf", "2026-12-26T11:00:00Z"),
        report("t1", "taf", "2026-12-26T05:00:00Z"),
      ]),
    ).toHaveTextContent(/^METAR 0920Z, 35 min · TAF 0500Z and 1100Z$/);
  });

  test("counts an old report in minutes and dates one of another day", () => {
    expect(header([report("m", "metar", "2026-12-26T08:50:00Z")])).toHaveTextContent(
      /^METAR 0850Z, 65 min$/,
    );
    expect(header([report("t", "taf", "2026-12-25T23:00:00Z")])).toHaveTextContent(
      /^TAF 25 Dec 2300Z$/,
    );
  });

  test("takes no held, failed or other station's report for the station's", () => {
    expect(
      header([
        report("held", "metar", "2026-12-26T09:20:00Z", { held: true }),
        report("failed", "metar", "2026-12-26T09:20:00Z", { status: "failed" }),
        report("other", "metar", "2026-12-26T09:20:00Z", {
          subject: "LZB2",
          station_icao: "LZB2",
        }),
      ]),
    ).toBeNull();
  });
});

describe("the ceiling drawing of a GREEN which has ended", () => {
  const ceiling: Finding = {
    id: "f-cig",
    kind: "check",
    check_code: "ceiling",
    subject: "LZA1",
    subject_role: "quick_check",
    rating: "green",
    exceeds_red: false,
    reason: "Ceiling 5,000 ft",
    stale_at: "2026-12-26T09:00:00Z",
    input_ids: ["in-metar"],
    values: {
      ceiling_at_field_ft: 5000,
      ceiling_display_ft: 5000,
      cloud_label: "BKN050",
      taf_trend_label: "TAF BKN040",
      taf_trend_rating: "green",
    },
  };

  const crosswind: Finding = {
    ...ceiling,
    id: "f-xw",
    check_code: "crosswind",
    reason: "Crosswind 6 kt",
    values: {
      chosen_designator: "31L",
      heading_true_deg: 310,
      steady_crosswind_kt: 6,
      steady_crosswind_display_kt: 6,
      personal_limit_kt: 10,
      red_limit_kt: 14,
    },
  };

  const renderEnded = (isCheckedInTime: boolean, forceStale = false) =>
    render(
      <AerodromeBlock
        icao="LZA1"
        findings={[crosswind, ceiling]}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
        isCheckedInTime={isCheckedInTime}
        forceStale={forceStale}
      />,
    );

  const pill = (id: string) => screen.getByTestId(id).querySelector("rect");

  test.each([
    ["checked too early", false, false],
    ["forced stale", true, true],
  ])("is gray without a fill and reads was GREEN, %s", (_, isCheckedInTime, forceStale) => {
    renderEnded(isCheckedInTime, forceStale);

    for (const id of ["ceiling-cloud-pill", "ceiling-taf-trend-pill"]) {
      expect(pill(id)).toHaveAttribute("fill", "none");
      expect(pill(id)).toHaveAttribute("stroke", "var(--muted-foreground)");
      expect(pill(id)).toHaveAttribute("stroke-dasharray");
    }
    expect(screen.getByRole("img", { name: /^Ceiling/ })).toHaveAccessibleName(
      expect.stringContaining("was GREEN"),
    );
    expect(screen.getByTestId("zone-safe")).toHaveAttribute("fill", "none");
  });

  test("keeps the green of the drawings of an expired AMBER which was checked in time", () => {
    render(
      <AerodromeBlock
        icao="LZA1"
        findings={[
          { ...crosswind, rating: "amber" },
          { ...ceiling, rating: "amber" },
        ]}
        inputs={sampleInputs}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
        isCheckedInTime
      />,
    );

    expect(pill("ceiling-taf-trend-pill")).toHaveAttribute("fill", "var(--rating-green-tint)");
    expect(screen.getByTestId("zone-safe")).toHaveAttribute("fill", "var(--zone-safe)");
  });

  test("looks as before while it keeps its color, and says that it expired", () => {
    renderEnded(true);

    for (const id of ["ceiling-cloud-pill", "ceiling-taf-trend-pill"]) {
      expect(pill(id)).toHaveAttribute("fill", "var(--rating-green-tint)");
    }
    expect(screen.getByRole("img", { name: /^Ceiling/ })).toHaveAccessibleName(
      expect.stringContaining("expired"),
    );
    expect(screen.getByTestId("zone-safe")).toHaveAttribute("fill", "var(--zone-safe)");
    expect(screen.getByTestId("zone-safe")).not.toHaveAttribute("data-stale");
  });
});
