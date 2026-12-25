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
    expect(screen.getAllByText("◆ PURPLE · stale").length).toBeGreaterThan(0);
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
    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent("Ceiling unavailable");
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
          cavok: true,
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
    expect(trendPill.querySelector("rect")).toHaveAttribute("fill", "var(--rating-purple-tint)");
    expect(trendPill.querySelector("text")).toHaveClass("aviation-svg-pill-purple");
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
          cavok: true,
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

    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent("Ceiling unavailable");
    expect(screen.getByTestId("ceiling-cloud-pill")).not.toHaveTextContent(/CAVOK/);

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
          cavok: true,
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
  expect(pill?.getAttribute("fill")).toContain("purple");
});
