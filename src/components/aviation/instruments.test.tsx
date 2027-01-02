import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { BeforeYouGoCard } from "./before-you-go-card";
import { CeilingSkyLines } from "./ceiling-sky-lines";
import { CrosswindScale } from "./crosswind-scale";
import { DaylightRow } from "./daylight-row";
import { DEFAULT_LATER_NOT_CHECKED, NotCheckedCard } from "./not-checked-card";
import type { AppNotCheckedItem, Finding } from "./types";
import { normalizeRunwayRotation, RunwayWindDial } from "./wind-dial";
import { YourMarkCard } from "./your-mark-card";

afterEach(() => {
  vi.useRealTimers();
});

describe("RunwayWindDial", () => {
  test("normalizes every runway heading to [-90, 90] so labels are never upside down", () => {
    for (let hdg = 0; hdg < 360; hdg += 15) {
      const { angleDeg } = normalizeRunwayRotation(hdg);
      expect(angleDeg).toBeGreaterThanOrEqual(-90);
      expect(angleDeg).toBeLessThanOrEqual(90);
    }
  });

  test("renders standard wind arrow, variable sector, estimated wedge, VRB and CALM with zero inline styles", () => {
    const { container } = render(
      <div>
        <RunwayWindDial
          runwayDesignator="31L"
          reciprocalDesignator="13R"
          runwayHeadingTrueDeg={310}
          windDirTrueDeg={40}
          windSpeedKt={12}
          varFromDeg={10}
          varToDeg={70}
          headingSource="estimated"
        />
        <RunwayWindDial
          runwayDesignator="14L"
          runwayHeadingTrueDeg={145}
          isVariable
          windSpeedKt={6}
        />
        <RunwayWindDial runwayDesignator="09" runwayHeadingTrueDeg={90} isCalm />
      </div>,
    );

    expect(screen.getAllByRole("img")).toHaveLength(3);
    expect(screen.getByTestId("estimated-heading-wedge")).toBeInTheDocument();
    expect(screen.getByTestId("variable-wind-sector")).toBeInTheDocument();
    expect(screen.getByTestId("vrb-ring")).toBeInTheDocument();
    expect(screen.getByText("CALM")).toBeInTheDocument();
    expect(screen.getByText("31L")).toBeInTheDocument();
    expect(screen.getByText("13R")).toBeInTheDocument();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });
});

describe("CrosswindScale", () => {
  test("renders safe, amber dotted and red hatched zones with steady and gust pins", () => {
    const { container } = render(
      <CrosswindScale
        steadyKt={10.4}
        steadyDisplayKt={11}
        gustKt={17.9}
        gustDisplayKt={18}
        personalLimitKt={10}
        redLimitKt={14}
        pohLimitKt={17}
      />,
    );

    expect(screen.getByRole("img")).toHaveAttribute(
      "aria-label",
      expect.stringContaining("steady 11 kt"),
    );
    expect(screen.getByTestId("zone-safe")).toBeInTheDocument();
    expect(screen.getByTestId("zone-amber")).toBeInTheDocument();
    expect(screen.getByTestId("zone-red")).toBeInTheDocument();
    expect(screen.getByTestId("steady-pin")).toHaveTextContent("steady 11");
    expect(screen.getByTestId("gust-pin")).toHaveTextContent("gust 18");
    expect(screen.getByText("10 pers")).toBeInTheDocument();
    expect(screen.getByText("14 RED")).toBeInTheDocument();
    expect(screen.getByText("17 POH")).toBeInTheDocument();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("omits RED zone and RED/POH ticks when noAircraft is set", () => {
    const { container } = render(
      <CrosswindScale
        steadyKt={8.2}
        steadyDisplayKt={9}
        personalLimitKt={10}
        redLimitKt={14}
        pohLimitKt={17}
        noAircraft
      />,
    );

    expect(screen.getByTestId("zone-safe")).toBeInTheDocument();
    expect(screen.getByTestId("zone-amber")).toBeInTheDocument();
    expect(screen.queryByTestId("zone-red")).not.toBeInTheDocument();
    expect(screen.queryByText("14 RED")).not.toBeInTheDocument();
    expect(screen.queryByText("17 POH")).not.toBeInTheDocument();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("draws zero invented limit zones or ticks when backend limits are omitted", () => {
    const { container } = render(
      <CrosswindScale steadyKt={6.4} steadyDisplayKt={7} personalLimitKt={null} />,
    );

    expect(screen.getByTestId("steady-pin")).toHaveTextContent("steady 7 kt");
    expect(screen.queryByTestId("zone-safe")).not.toBeInTheDocument();
    expect(screen.queryByTestId("zone-amber")).not.toBeInTheDocument();
    expect(screen.queryByTestId("zone-red")).not.toBeInTheDocument();
    expect(screen.queryByText(/pers/)).not.toBeInTheDocument();
    expect(screen.queryByText(/RED/)).not.toBeInTheDocument();
    expect(screen.queryByText(/POH/)).not.toBeInTheDocument();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("does not paint the safe zone band green when isStale is true", () => {
    const { container } = render(
      <CrosswindScale
        steadyKt={6}
        steadyDisplayKt={6}
        personalLimitKt={10}
        redLimitKt={14}
        isStale
      />,
    );

    const safeZone = screen.getByTestId("zone-safe");
    expect(safeZone).not.toHaveAttribute("fill", "var(--zone-safe)");
    expect(safeZone).toHaveAttribute("data-stale", "true");
    // gray without a fill, as a "was GREEN" pill
    expect(safeZone).toHaveAttribute("fill", "none");
    expect(container.innerHTML).not.toContain("purple");
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });
});

describe("CeilingSkyLines", () => {
  test("shows both field-adjusted ceiling and station base plus optional TAF trend", () => {
    const { container } = render(
      <CeilingSkyLines
        rating="red"
        ceilingFieldFt={1433}
        baseStationFt={1600}
        cloudLabel="BKN016"
        personalLimitFt={2500}
        redLimitFt={1500}
        tafTrendLabel="TEMPO BKN012"
        tafTrendRating="red"
        sourceLabel="LZA2 METAR 0900Z"
      />,
    );

    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent(
      "BKN016 · 1,433 ft field (1,600 ft stn)",
    );
    expect(screen.getByTestId("ceiling-taf-trend-pill")).toHaveTextContent("TEMPO BKN012");
    expect(screen.getByText("2,500 ft personal")).toBeInTheDocument();
    expect(screen.getByText("1,500 ft legal RED")).toBeInTheDocument();

    const redLabel = screen.getByText("1,500 ft legal RED");
    const pillRect = screen.getByTestId("ceiling-cloud-pill").querySelector("rect");
    expect(Number(redLabel.getAttribute("y"))).toBeLessThan(Number(pillRect?.getAttribute("y")));
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("says Ceiling unavailable for unknown or purple rating when ceilingFieldFt is null even if cloudLabel is set", () => {
    const { rerender } = render(
      <CeilingSkyLines
        rating="unknown"
        ceilingFieldFt={null}
        cloudLabel="BKN"
        personalLimitFt={4000}
        redLimitFt={1500}
      />,
    );
    expect(screen.getByRole("img")).toHaveAccessibleName(/^Ceiling unavailable/);
    expect(screen.queryByTestId("ceiling-cloud-pill")).not.toBeInTheDocument();

    rerender(
      <CeilingSkyLines
        rating="purple"
        ceilingFieldFt={null}
        cloudLabel="BKN"
        personalLimitFt={4000}
        redLimitFt={1500}
      />,
    );
    expect(screen.getByRole("img")).toHaveAccessibleName(/^Ceiling unavailable/);
    expect(screen.queryByTestId("ceiling-cloud-pill")).not.toBeInTheDocument();

    rerender(
      <CeilingSkyLines
        rating="green"
        ceilingState="no_ceiling"
        ceilingFieldFt={null}
        personalLimitFt={4000}
        redLimitFt={1500}
      />,
    );
    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent("No ceiling reported");
  });

  test.each([
    // above the personal limit, below it and below the legal one: the mark stands in that band
    { ft: 4500, text: "BKN · 4,500 ft, group unreadable", y: "16" },
    { ft: 2000, text: "BKN · 2,000 ft, group unreadable", y: "16" },
    { ft: 1999, text: "BKN · 1,999 ft, group unreadable", y: "82" },
    { ft: 999, text: "BKN · 999 ft, group unreadable", y: "129" },
    { ft: 0, text: "BKN · 0 ft, group unreadable", y: "129" },
  ])("shows $ft ft beside an unreadable group", ({ ft, text, y }) => {
    render(
      <CeilingSkyLines
        rating="amber"
        ceilingState="unreadable"
        ceilingDisplayFt={ft}
        cloudLabel="BKN"
        personalLimitFt={2000}
        redLimitFt={1000}
      />,
    );

    const pill = screen.getByTestId("ceiling-cloud-pill");
    expect(pill).toHaveTextContent(text);
    expect(pill.querySelector("rect")).toHaveAttribute("y", y);
    expect(screen.queryByText("Ceiling unavailable")).not.toBeInTheDocument();
  });

  test("keeps a long text beside an unreadable group within the drawing", () => {
    render(
      <CeilingSkyLines
        rating="unknown"
        ceilingState="unreadable"
        ceilingDisplayFt={12_500}
        baseStationFt={11_200}
        cloudLabel="BKN125"
        personalLimitFt={2000}
        redLimitFt={1000}
      />,
    );

    const pill = screen.getByTestId("ceiling-cloud-pill");
    expect(pill).toHaveTextContent("12,500 ft field (11,200 ft stn), group unreadable");
    expect(pill).not.toHaveTextContent("BKN125");
    expect(Number(pill.querySelector("rect")?.getAttribute("width"))).toBeLessThanOrEqual(336);
  });

  test.each(["BKN125CB", "SCT125TCU"])(
    "keeps the dangerous cloud of %s when the group does not fit",
    (cloudLabel) => {
      render(
        <CeilingSkyLines
          rating="unknown"
          ceilingState="unreadable"
          ceilingDisplayFt={12_500}
          baseStationFt={11_200}
          cloudLabel={cloudLabel}
          personalLimitFt={2000}
          redLimitFt={1000}
        />,
      );

      expect(screen.getByText(cloudLabel)).toBeInTheDocument();
      expect(screen.getByRole("img")).toHaveAccessibleName(expect.stringContaining(cloudLabel));
    },
  );

  test.each(["unreadable", "unavailable"] as const)(
    "puts no mark in the clear band without a height, %s",
    (ceilingState) => {
      render(
        <CeilingSkyLines
          rating="unknown"
          ceilingState={ceilingState}
          cloudLabel="BKN"
          personalLimitFt={2000}
          redLimitFt={1000}
        />,
      );

      expect(screen.queryByTestId("ceiling-cloud-pill")).not.toBeInTheDocument();
      expect(screen.getByText("Ceiling unavailable")).toBeInTheDocument();
      expect(screen.getByText("2,000 ft personal")).toBeInTheDocument();
      expect(screen.getByText("1,000 ft legal RED")).toBeInTheDocument();
    },
  );

  test("omits personal and legal RED threshold lines when backend limits are null", () => {
    const { container } = render(
      <CeilingSkyLines
        rating="green"
        ceilingFieldFt={3500}
        cloudLabel="BKN035"
        personalLimitFt={null}
        redLimitFt={null}
      />,
    );

    expect(screen.queryByText(/personal/)).not.toBeInTheDocument();
    expect(screen.queryByText(/legal RED/)).not.toBeInTheDocument();
    expect(container.querySelectorAll("line")).toHaveLength(0);
  });

  test("renders strictly from structured ceilingState for measured, no_ceiling, unreadable, unavailable and legacy snapshots", () => {
    const { rerender } = render(
      <CeilingSkyLines
        rating="green"
        ceilingState="unreadable"
        ceilingFieldFt={null}
        cloudLabel="CAVOK"
        personalLimitFt={2500}
        redLimitFt={1500}
      />,
    );

    expect(screen.getByRole("img", { name: /^Ceiling unavailable/ })).toBeInTheDocument();
    expect(screen.queryByTestId("ceiling-cloud-pill")).not.toBeInTheDocument();

    rerender(
      <CeilingSkyLines
        rating="purple"
        ceilingState="unavailable"
        ceilingFieldFt={null}
        cloudLabel="CAVOK"
        personalLimitFt={2500}
        redLimitFt={1500}
      />,
    );
    expect(screen.getByRole("img", { name: /^Ceiling unavailable/ })).toBeInTheDocument();
    expect(screen.queryByTestId("ceiling-cloud-pill")).not.toBeInTheDocument();

    rerender(
      <CeilingSkyLines
        rating="purple"
        ceilingState="no_ceiling"
        ceilingFieldFt={null}
        cloudLabel="CAVOK"
        personalLimitFt={2500}
        redLimitFt={1500}
      />,
    );
    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent(
      "CAVOK · No ceiling reported",
    );

    rerender(
      <CeilingSkyLines
        rating="green"
        ceilingState="no_ceiling"
        ceilingFieldFt={null}
        cloudLabel="FEW040"
        personalLimitFt={2500}
        redLimitFt={1500}
      />,
    );
    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent(
      "FEW040 · No ceiling reported",
    );

    rerender(
      <CeilingSkyLines
        rating="green"
        ceilingState="no_ceiling"
        ceilingFieldFt={null}
        personalLimitFt={2500}
        redLimitFt={1500}
      />,
    );
    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent("No ceiling reported");

    // legacy snapshot with no ceilingState and no numeric ceiling falls back conservatively to Ceiling unavailable
    rerender(
      <CeilingSkyLines
        rating="green"
        ceilingFieldFt={null}
        cloudLabel="CAVOK"
        personalLimitFt={2500}
        redLimitFt={1500}
      />,
    );
    expect(screen.getByRole("img", { name: /^Ceiling unavailable/ })).toBeInTheDocument();
  });

  test("displays 0 ft instead of negative ceiling_at_field_ft when ceilingDisplayFt is 0", () => {
    render(
      <CeilingSkyLines
        rating="red"
        ceilingFieldFt={-100}
        ceilingDisplayFt={0}
        baseStationFt={100}
        cloudLabel="VV001"
        personalLimitFt={2500}
        redLimitFt={1500}
      />,
    );

    expect(screen.getByTestId("ceiling-cloud-pill")).toHaveTextContent(
      "VV001 · 0 ft field (100 ft stn)",
    );
    expect(screen.getByTestId("ceiling-cloud-pill")).not.toHaveTextContent("-100 ft");
  });

  test("parseCeilingValues preserves raw ceiling_at_field_ft separately from clamped ceilingDisplayFt while detail values clamp display to 0 ft AAL", async () => {
    const { parseCeilingValues } = await import("./types");
    const { buildValuePairs } = await import("./finding-detail-values");

    const values = {
      ceiling_at_field_ft: -80,
      ceiling_display_ft: 0,
      base_at_station_ft: 100,
      personal_limit_ft: 2500,
      red_limit_ft: 1500,
    };
    const parsed = parseCeilingValues(values);
    expect(parsed.ceilingFieldFt).toBe(-80);
    expect(parsed.ceilingDisplayFt).toBe(0);

    const pairs = buildValuePairs(
      {
        id: "f-cig-neg",
        kind: "check",
        check_code: "ceiling",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "red",
        basis: "legal",
        reason: "CIG 0 ft at LZA1",
        values,
        input_ids: [],
        stale_at: null,
        exceeds_red: false,
      },
      "utc",
    );
    expect(pairs.find((p) => p.label === "Field ceiling")?.value).toBe("0 ft AAL");
  });
});

describe("DaylightRow", () => {
  test("shows the latest takeoff in its reason and no sunset margin beside it", () => {
    render(
      <DaylightRow
        finding={{
          id: "f-day",
          kind: "check",
          check_code: "daylight",
          subject: "LZA1",
          subject_role: "departure",
          rating: "green",
          exceeds_red: false,
          reason: "Takeoff 1000Z is in daylight at LZA1; latest takeoff 1511Z",
          input_ids: [],
          values: { latest_takeoff_utc: "2026-12-21T15:11:00Z", margin_before_sunset_min: 300 },
        }}
        deviceNow={new Date("2026-12-21T09:00:00Z")}
      />,
    );

    expect(screen.getByText(/latest takeoff 1511Z/)).toBeInTheDocument();
    expect(screen.queryByText(/before sunset/)).not.toBeInTheDocument();
  });

  test("rounds morning BCMT/SR up and evening SS/ECET down conservatively in UTC and local time", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const finding: Finding = {
      id: "f-day",
      kind: "check",
      check_code: "daylight",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "amber",
      basis: "personal",
      exceeds_red: false,
      reason: "Landing 1439Z is 25 min before sunset",
      input_ids: [],
      values: {
        bcmt_utc: "2026-12-21T06:05:19Z",
        sunrise_utc: "2026-12-21T06:41:01Z",
        sunset_utc: "2026-12-21T15:04:16Z",
        ecet_utc: "2026-12-21T15:40:59Z",
        margin_before_sunset_min: 25,
      },
    };

    const { container, rerender } = render(
      <DaylightRow
        finding={finding}
        deviceNow={new Date("2026-12-21T12:00:00Z")}
        timeDisplay="utc"
        onSelect={onSelect}
      />,
    );

    expect(screen.getByText("BCMT 0606Z")).toBeInTheDocument();
    expect(screen.getByText("SR 0642Z")).toBeInTheDocument();
    expect(screen.getByText("SS 1504Z")).toBeInTheDocument();
    expect(screen.getByText("ECET 1540Z")).toBeInTheDocument();

    rerender(
      <DaylightRow
        finding={finding}
        deviceNow={new Date("2026-12-21T12:00:00Z")}
        timeDisplay="local"
        onSelect={onSelect}
      />,
    );

    expect(screen.getByText("BCMT 0606Z (0706 LT)")).toBeInTheDocument();
    expect(screen.getByText("SR 0642Z (0742 LT)")).toBeInTheDocument();
    expect(screen.getByText("SS 1504Z (1604 LT)")).toBeInTheDocument();
    expect(screen.getByText("ECET 1540Z (1640 LT)")).toBeInTheDocument();
    expect(screen.getByText("Landing 1439Z is 25 min before sunset")).toBeInTheDocument();
    expect(container.textContent?.match(/25 min before sunset/g)).toHaveLength(1);
    expect(screen.getByText("▲ AMBER")).toBeInTheDocument();

    await user.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith(finding);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("prints the relative sunset margin once when finding.reason matches marginSummary", () => {
    const finding: Finding = {
      id: "f-day-dup",
      kind: "check",
      check_code: "daylight",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "green",
      basis: "personal",
      exceeds_red: false,
      reason: "4 h before sunset",
      input_ids: [],
      values: {
        bcmt_utc: "2026-12-26T06:08:00Z",
        sunrise_utc: "2026-12-26T06:44:00Z",
        sunset_utc: "2026-12-26T15:07:00Z",
        ecet_utc: "2026-12-26T15:43:00Z",
        margin_before_sunset_min: 240,
      },
    };

    render(
      <DaylightRow
        finding={finding}
        deviceNow={new Date("2026-12-26T10:00:00Z")}
        timeDisplay="utc"
      />,
    );

    expect(screen.getAllByText("4 h before sunset")).toHaveLength(1);
  });

  test("omits duplicate header sunset margin when finding.reason already includes real backend sunset wording", () => {
    const baseValues = {
      bcmt_utc: "2026-12-26T06:08:00Z",
      sunrise_utc: "2026-12-26T06:44:00Z",
      sunset_utc: "2026-12-26T15:30:00Z",
      ecet_utc: "2026-12-26T16:06:00Z",
      margin_before_sunset_min: 240,
    };

    const { container, rerender } = render(
      <DaylightRow
        finding={{
          id: "f-day-backend-1",
          kind: "check",
          check_code: "daylight",
          subject: "LZA1",
          subject_role: "quick_check",
          rating: "green",
          basis: "personal",
          exceeds_red: false,
          reason: "Landing 1130Z is 4 h 0 min before sunset (1530Z)",
          input_ids: [],
          values: baseValues,
        }}
        deviceNow={new Date("2026-12-26T10:00:00Z")}
        timeDisplay="utc"
      />,
    );

    expect(
      screen.getByText("Landing 1130Z is 4 h 0 min before sunset (1530Z)"),
    ).toBeInTheDocument();
    expect(container.textContent?.match(/before sunset/gi)).toHaveLength(1);

    rerender(
      <DaylightRow
        finding={{
          id: "f-day-backend-2",
          kind: "check",
          check_code: "daylight",
          subject: "LZA1",
          subject_role: "quick_check",
          rating: "green",
          basis: "personal",
          exceeds_red: false,
          reason: "Landing is 4 h before sunset",
          input_ids: [],
          values: baseValues,
        }}
        deviceNow={new Date("2026-12-26T10:00:00Z")}
        timeDisplay="utc"
      />,
    );

    expect(screen.getByText("Landing is 4 h before sunset")).toBeInTheDocument();
    expect(container.textContent?.match(/before sunset/gi)).toHaveLength(1);
  });
});

describe("NotCheckedCard, BeforeYouGoCard and YourMarkCard", () => {
  test("NotCheckedCard renders planned items with neutral tags and formatted resolves_at", () => {
    const items: AppNotCheckedItem[] = [
      {
        scope: "Weather",
        item: "LZA1 METAR",
        reason: "not_yet_available",
        resolves_at: "2026-12-26T08:00:00Z",
      },
      ...DEFAULT_LATER_NOT_CHECKED,
    ];

    const { container } = render(<NotCheckedCard items={items} timeDisplay="utc" />);

    expect(screen.getByText("Not checked · 1")).toBeInTheDocument();
    expect(screen.getByText("Not yet available")).toBeInTheDocument();
    expect(screen.getByText("Expected around 0800Z")).toBeInTheDocument();
    // the two named ones; the others are one closed group
    expect(screen.getAllByText("Later")).toHaveLength(2);
    expect(
      screen.getByRole("button", {
        name: `Planned, not included yet · ${DEFAULT_LATER_NOT_CHECKED.length - 2}`,
      }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("NotCheckedCard says that a reported hazard has no check", () => {
    render(<NotCheckedCard items={[{ item: "LZA1 METAR: +FC", reason: "not_rated" }]} />);

    expect(screen.getByText("LZA1 METAR: +FC")).toBeInTheDocument();
    expect(screen.getByText("Not rated")).toBeInTheDocument();
    expect(screen.getByText("Reported hazard without a check of its own")).toBeInTheDocument();
  });

  test("BeforeYouGoCard links to the official briefing with rel=noopener noreferrer and stale cue", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();

    const { container } = render(
      <BeforeYouGoCard
        officialBriefingUrl="https://briefing.example.org"
        oldestInputAt="2026-12-26T08:00:00Z"
        deviceNow={new Date("2026-12-26T09:15:00Z")}
        isStale
        onRefresh={onRefresh}
      />,
    );

    const link = screen.getByRole("link", { name: "Official briefing" });
    expect(link).toHaveAttribute("href", "https://briefing.example.org");
    expect(screen.queryByText(/does not replace/)).not.toBeInTheDocument();
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("status")).toHaveTextContent("freshness window");

    await user.click(screen.getByRole("button", { name: "Refresh weather" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test.each([undefined, null, "", "http://briefing.example.org", "javascript:alert(1)"])(
    "BeforeYouGoCard has no link for %s and says that it does not replace the briefing",
    (url) => {
      render(
        <BeforeYouGoCard officialBriefingUrl={url} deviceNow={new Date("2026-12-26T09:15:00Z")} />,
      );

      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Before you go" })).toHaveTextContent(
        "Check the official briefing for MET, NOTAMs, GAFOR, Low-Level SWC and AUP/UUP before flight. This app does not replace the official, legally required briefing.",
      );
    },
  );

  test("BeforeYouGoCard suggests a refresh 45 min after the oldest input was fetched", () => {
    const renderAt = (deviceNow: string) => (
      <BeforeYouGoCard oldestInputAt="2026-12-26T08:00:00Z" deviceNow={new Date(deviceNow)} />
    );
    const { rerender } = render(renderAt("2026-12-26T08:44:59Z"));

    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(renderAt("2026-12-26T08:45:00Z"));

    expect(screen.getByRole("status")).toHaveTextContent("Consider refreshing before departure.");
  });

  test("BeforeYouGoCard says from ETD on that it has passed, also for stale data", () => {
    render(
      <BeforeYouGoCard
        etdUtc="2026-12-26T09:00:00Z"
        deviceNow={new Date("2026-12-26T09:00:00Z")}
        isStale
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Planned departure time has passed. Refresh weather before flying.",
    );
  });

  test("BeforeYouGoCard separates offline and session-expired messages", () => {
    const { rerender } = render(
      <BeforeYouGoCard
        deviceNow={new Date("2026-12-26T09:15:00Z")}
        isOffline
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Refresh weather" })).toBeDisabled();
    expect(
      screen.getByText("Offline: refreshing weather requires an internet connection."),
    ).toBeInTheDocument();

    rerender(
      <BeforeYouGoCard
        deviceNow={new Date("2026-12-26T09:15:00Z")}
        isSessionExpired
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Refresh weather" })).toBeDisabled();
    expect(screen.getByText("Sign in again to refresh weather.")).toBeInTheDocument();
  });

  test("YourMarkCard preserves Briefed at when offline or session-expired and disables only actions", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T09:30:00Z") });
    const user = userEvent.setup();
    const onMark = vi.fn();
    const onUnmark = vi.fn();

    const { container, rerender } = render(
      <YourMarkCard isMarkedForLatest={false} onMark={onMark} onUnmark={onUnmark} />,
    );

    await user.click(screen.getByRole("button", { name: "Briefed, going with this" }));
    expect(onMark).toHaveBeenCalledTimes(1);

    rerender(
      <YourMarkCard
        isMarkedForLatest
        briefedAt="2026-12-26T09:15:00Z"
        onMark={onMark}
        onUnmark={onUnmark}
      />,
    );
    expect(screen.getByText("Briefed at 0915Z")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Unmark" }));
    expect(onUnmark).toHaveBeenCalledTimes(1);

    rerender(
      <YourMarkCard
        isMarkedForLatest
        briefedAt="2026-12-26T09:15:00Z"
        isOffline
        onMark={onMark}
        onUnmark={onUnmark}
      />,
    );
    expect(screen.getByText("Briefed at 0915Z")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unmark" })).toBeDisabled();
    expect(screen.getByText("Marking requires an internet connection")).toBeInTheDocument();

    rerender(
      <YourMarkCard
        isMarkedForLatest
        briefedAt="2026-12-26T09:15:00Z"
        isSessionExpired
        onMark={onMark}
        onUnmark={onUnmark}
      />,
    );
    expect(screen.getByText("Briefed at 0915Z")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unmark" })).toBeDisabled();
    expect(screen.getByText("Sign in again to update your mark")).toBeInTheDocument();

    rerender(<YourMarkCard isMarkedForLatest={false} isOffline onMark={onMark} />);
    expect(screen.getByRole("button", { name: "Briefed, going with this" })).toBeDisabled();
    expect(screen.getByText("Marking requires an internet connection")).toBeInTheDocument();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });
});

test("a mark from another UTC day has its date", () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T00:10:00Z") });

  render(<YourMarkCard isMarkedForLatest briefedAt="2026-12-26T23:50:00Z" onMark={vi.fn()} />);

  expect(screen.getByText("Briefed at 26 Dec 2350Z")).toBeInTheDocument();
});

test("an entry which the briefing does not cover says so", () => {
  render(
    <NotCheckedCard
      items={[{ scope: "Briefing", item: "Departure window", reason: "not_provided" }]}
    />,
  );

  expect(screen.getByText(/Not covered by this briefing/)).toBeInTheDocument();
});
