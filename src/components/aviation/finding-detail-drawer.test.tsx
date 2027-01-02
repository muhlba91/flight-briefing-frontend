import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { UNVERIFIED_AIRCRAFT_MESSAGE } from "@/components/profiles/unverified-banner";
import { resetServerTime } from "@/lib/api-client";
import { FindingDetailDrawer } from "./finding-detail-drawer";
import { FindingDetailSources } from "./finding-detail-sources";
import type { Finding, InputsStatusMissingItem, SnapshotInput } from "./types";

function mockMatchMedia(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

const sampleInputs: SnapshotInput[] = [
  {
    id: "in-1",
    source: "metar",
    subject: "LZA1",
    station_icao: "LZA2",
    station_category: "reference",
    status: "ok",
    issued_at: "2026-12-26T09:00:00Z",
    fetched_at: "2026-12-26T09:05:00Z",
    distance_nm: 7.3,
    bearing_deg: 180,
    elev_diff_ft: 129,
    payload: "METAR LZA2 260900Z 04011G18KT 9999 SCT045 05/M03 Q1018",
  },
];

const sampleFinding: Finding = {
  id: "f-xw",
  kind: "check",
  check_code: "crosswind",
  subject: "LZA1",
  subject_role: "quick_check",
  rating: "purple",
  sub_type: "judgement",
  basis: "aircraft",
  exceeds_red: true,
  reason: "XW steady 11 kt, gusts 18 kt > 14 kt aircraft RED limit on RWY 31L",
  stale_at: "2026-12-26T10:30:00Z",
  input_ids: ["in-1"],
  values: {
    chosen_designator: "31L",
    heading_true_deg: 315,
    heading_source: "estimated",
    steady_crosswind_kt: 10.4,
    steady_crosswind_display_kt: 11,
    gust_crosswind_kt: 17.9,
    gust_crosswind_display_kt: 18,
    crosswind_side: "R",
    personal_limit_kt: 10,
    red_limit_kt: 14,
    poh_limit_kt: 17,
    unverified_aircraft: true,
  },
};

function ControlledDrawerHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open finding
      </button>
      <button type="button">Outside control</button>
      <FindingDetailDrawer
        finding={open ? sampleFinding : null}
        inputs={sampleInputs}
        open={open}
        onOpenChange={setOpen}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
        aircraftRegistration="ZZ-TST1"
        unverifiedAircraft
        onReviewAircraft={vi.fn()}
      />
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FindingDetailDrawer", () => {
  test("closes off a subject from right to left in its title", () => {
    mockMatchMedia(true);
    render(
      <FindingDetailDrawer
        finding={{ ...sampleFinding, subject: "\u05D0\u05D1", subject_role: "quick_check" }}
        inputs={sampleInputs}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByRole("dialog")).toHaveAccessibleName(/\u2068\u05D0\u05D1\u2069/);
  });

  test("isolates a subject apart from the role which it has on the route", () => {
    mockMatchMedia(true);
    render(
      <FindingDetailDrawer
        finding={{ ...sampleFinding, subject: "\u05D0\u05D1", subject_role: "departure" }}
        inputs={sampleInputs}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByRole("dialog")).toHaveAccessibleName(/Departure \u2068\u05D0\u05D1\u2069/);
  });

  test("renders desktop Sheet with raw/display values, station table, unverified banner, estimated callout and copyable verbatim text", async () => {
    mockMatchMedia(true);
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const { container } = render(
      <FindingDetailDrawer
        finding={sampleFinding}
        inputs={sampleInputs}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
        aircraftRegistration="ZZ-TST1"
        unverifiedAircraft
        onReviewAircraft={vi.fn()}
      />,
    );

    expect(screen.getByText("Crosswind · LZA1")).toBeInTheDocument();
    expect(screen.getByText(/PURPLE · judgement/)).toHaveAttribute("data-exceeds-red", "true");
    expect(screen.getByText("exceeds RED")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("\u26a0");
    expect(screen.getByText("basis: aircraft")).toBeInTheDocument();
    expect(screen.getAllByRole("status")[0]).toHaveTextContent(UNVERIFIED_AIRCRAFT_MESSAGE);
    expect(screen.getByText("Estimated runway heading")).toBeInTheDocument();
    expect(screen.getByText("11 kt R display (10.4 kt raw)")).toBeInTheDocument();
    expect(screen.getByText("18 kt display (17.9 kt raw)")).toBeInTheDocument();
    expect(screen.getByText("Reference")).toBeInTheDocument();
    expect(screen.getByText("7.3 NM (180°), +129 ft")).toBeInTheDocument();
    expect(screen.getByText("15 min ago")).toBeInTheDocument();
    expect(screen.getByText("fetched 10 min ago")).toBeInTheDocument();
    expect(
      screen.getByText("METAR LZA2 260900Z 04011G18KT 9999 SCT045 05/M03 Q1018"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy LZA2 METAR source text" }));
    expect(writeText).toHaveBeenCalledWith(
      "METAR LZA2 260900Z 04011G18KT 9999 SCT045 05/M03 Q1018",
    );

    const detailBody = document.querySelector('[data-slot="finding-detail-body"]');
    expect(detailBody).not.toBeNull();
    expect(detailBody?.querySelectorAll("[style]")).toHaveLength(0);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("renders phone Drawer with accessible Close button and marks the expired rating", () => {
    mockMatchMedia(false);
    const { container } = render(
      <FindingDetailDrawer
        finding={sampleFinding}
        inputs={sampleInputs}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T10:45:00Z")}
      />,
    );

    expect(document.querySelector('[data-slot="drawer-popup"]')).not.toBeNull();
    const drawerHeader = document.querySelector('[data-slot="drawer-header"]');
    expect(drawerHeader).toHaveClass(
      "text-left",
      "group-data-[swipe-axis=y]/drawer-popup:text-left",
    );
    const closeButton = screen.getByRole("button", { name: "Close" });
    expect(closeButton).toHaveClass("min-h-11", "min-w-11");
    expect(document.querySelector('[data-slot="rating-chip"]')).toHaveAttribute(
      "data-expired",
      "true",
    );
    const detailBody = document.querySelector('[data-slot="finding-detail-body"]');
    expect(detailBody?.querySelectorAll("[style]")).toHaveLength(0);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("renders station gaps and substitutions, avoids fetched_at age on failed inputs, and avoids fabricating 0.0 NM", () => {
    mockMatchMedia(true);
    const missingInputs: InputsStatusMissingItem[] = [
      {
        subject: "LZA1",
        source: "taf",
        status: "not_yet_available",
        expected_at: "2026-12-26T11:00:00Z",
        substitute: "LZA3",
      },
    ];
    const degradedInputs: SnapshotInput[] = [
      {
        id: "in-failed",
        source: "metar",
        subject: "LZA1",
        station_icao: "LZA2",
        station_category: "distant_proxy",
        status: "failed",
        issued_at: null,
        fetched_at: "2026-12-26T09:10:00Z",
        distance_nm: null,
        elev_diff_ft: null,
        payload: null,
      },
    ];
    const finding: Finding = {
      id: "f-vis",
      kind: "check",
      check_code: "visibility",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "unknown",
      basis: "legal",
      exceeds_red: false,
      reason: "Visibility unavailable",
      input_ids: ["in-failed"],
    };

    render(
      <FindingDetailDrawer
        finding={finding}
        inputs={degradedInputs}
        missingInputs={missingInputs}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByText("Station gaps & substitution")).toBeInTheDocument();
    expect(screen.getByText("Not yet available")).toBeInTheDocument();
    expect(screen.getByText(/Substitute: LZA3/)).toBeInTheDocument();
    expect(screen.getByText(/Expected around 1100Z/)).toBeInTheDocument();
    expect(screen.getByText("Distant proxy")).toBeInTheDocument();
    expect(screen.getAllByText("Failed").length).toBeGreaterThan(0);
    expect(screen.queryByText("5 min ago")).not.toBeInTheDocument();
    expect(screen.queryByText("0.0 NM")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("\u2014");
    expect(screen.getAllByText("-").length).toBeGreaterThanOrEqual(3);
  });

  test("matches reference-station missing_inputs entries using subject station ICAOs", () => {
    mockMatchMedia(true);
    const finding: Finding = {
      id: "f-vis-ref",
      kind: "check",
      check_code: "visibility",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "amber",
      basis: "legal",
      exceeds_red: false,
      reason: "Reference TAF not yet available",
      input_ids: ["in-1"],
    };

    render(
      <FindingDetailDrawer
        finding={finding}
        inputs={sampleInputs}
        missingInputs={[
          {
            subject: "LZA2",
            source: "taf",
            status: "not_yet_available",
            expected_at: "2026-12-26T11:00:00Z",
            substitute: "LZA3",
          },
        ]}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    const gapsHeading = screen.getByRole("heading", { name: "Station gaps & substitution" });
    const gapsSection = gapsHeading.closest("section");
    expect(gapsSection).not.toBeNull();
    expect(gapsSection).toHaveTextContent("LZA2 TAF");
    expect(gapsSection).toHaveTextContent("Not yet available");
    expect(gapsSection).toHaveTextContent("Substitute: LZA3");
    expect(gapsSection).toHaveTextContent("Expected around 1100Z");
  });

  test("shows both failed METAR stations for the same aerodrome without source/status collision", () => {
    mockMatchMedia(true);
    const twoFailedMetars: SnapshotInput[] = [
      {
        id: "in-ref-failed",
        source: "metar",
        subject: "LZA1",
        station_icao: "LZA2",
        station_category: "reference",
        status: "failed",
        issued_at: null,
        fetched_at: "2026-12-26T09:10:00Z",
        distance_nm: 7.3,
        bearing_deg: 180,
        elev_diff_ft: 129,
        payload: null,
      },
      {
        id: "in-own-failed",
        source: "metar",
        subject: "LZA1",
        station_icao: "LZA1",
        station_category: "own",
        status: "failed",
        issued_at: null,
        fetched_at: "2026-12-26T09:10:00Z",
        distance_nm: null,
        elev_diff_ft: null,
        payload: null,
      },
    ];
    const finding: Finding = {
      id: "f-vis-both-failed",
      kind: "check",
      check_code: "visibility",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "unknown",
      basis: "legal",
      exceeds_red: false,
      reason: "Own and reference METAR fetches failed",
      input_ids: ["in-own-failed", "in-ref-failed"],
    };

    render(
      <FindingDetailDrawer
        finding={finding}
        inputs={twoFailedMetars}
        missingInputs={[
          {
            subject: "LZA1",
            source: "metar",
            status: "failed",
            substitute: "LZA3",
          },
        ]}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    const gapsHeading = screen.getByRole("heading", { name: "Station gaps & substitution" });
    const gapsSection = gapsHeading.closest("section");
    expect(gapsSection).not.toBeNull();
    expect(gapsSection).toHaveTextContent("LZA1 METAR");
    expect(gapsSection).toHaveTextContent("LZA2 METAR");
    expect(gapsSection).toHaveTextContent("Substitute: LZA3");
    expect(gapsSection?.querySelectorAll("li")).toHaveLength(2);
  });

  test("omits unrelated METAR/TAF station table when input_ids is empty and applies conservative daylight rounding", () => {
    mockMatchMedia(true);
    const daylightFinding: Finding = {
      id: "f-day",
      kind: "check",
      check_code: "daylight",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "green",
      basis: "legal",
      exceeds_red: false,
      reason: "Daylight OK",
      input_ids: [],
      values: {
        bcmt_utc: "2026-12-21T06:05:19Z",
        sunrise_utc: "2026-12-21T06:41:01Z",
        sunset_utc: "2026-12-21T15:04:16Z",
        ecet_utc: "2026-12-21T15:40:59Z",
      },
    };

    render(
      <FindingDetailDrawer
        finding={daylightFinding}
        inputs={sampleInputs}
        missingInputs={[
          {
            subject: "LZA1",
            source: "metar",
            status: "failed",
          },
        ]}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-21T10:00:00Z")}
        timeDisplay="local"
      />,
    );

    expect(screen.queryByText("Stations and sources")).not.toBeInTheDocument();
    expect(screen.queryByText("Station gaps & substitution")).not.toBeInTheDocument();
    expect(screen.queryByText(/METAR LZA2/)).not.toBeInTheDocument();
    expect(screen.getByText("0606Z (0706 LT)")).toBeInTheDocument();
    expect(screen.getByText("0642Z (0742 LT)")).toBeInTheDocument();
    expect(screen.getByText("1504Z (1604 LT)")).toBeInTheDocument();
    expect(screen.getByText("1540Z (1640 LT)")).toBeInTheDocument();
  });

  test("renders 0 kt steady tailwind, gust tailwind, and dewpoint/temperature limits", () => {
    mockMatchMedia(true);
    const tailwindFinding: Finding = {
      id: "f-tw",
      kind: "check",
      check_code: "tailwind",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "amber",
      basis: "personal",
      exceeds_red: false,
      reason: "Gust tailwind 7 kt exceeds 5 kt personal limit",
      input_ids: [],
      values: {
        steady_tailwind_kt: 0,
        steady_tailwind_display_kt: 0,
        gust_tailwind_kt: 6.4,
        gust_tailwind_display_kt: 7,
        personal_limit_kt: 5,
        red_limit_kt: 10,
      },
    };

    const { rerender } = render(
      <FindingDetailDrawer
        finding={tailwindFinding}
        inputs={[]}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByText("Steady tailwind")).toBeInTheDocument();
    expect(screen.getByText("0 kt display (0.0 kt raw)")).toBeInTheDocument();
    expect(screen.getByText("Gust tailwind")).toBeInTheDocument();
    expect(screen.getByText("7 kt display (6.4 kt raw)")).toBeInTheDocument();

    const dewFinding: Finding = {
      id: "f-dew",
      kind: "check",
      check_code: "dewpoint_spread",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "amber",
      basis: "personal",
      exceeds_red: false,
      reason: "Temp/dewpoint spread 2.0 C < 3.0 C personal limit",
      input_ids: [],
      values: {
        raw_value: 2,
        display_value: "2.0",
        unit: "°C",
        temp_c: 4,
        dewpoint_c: 2,
        personal_limit_c: 3,
        red_limit_c: 0,
      },
    };

    rerender(
      <FindingDetailDrawer
        finding={dewFinding}
        inputs={[]}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByText("Temperature")).toBeInTheDocument();
    expect(screen.getByText("4.0 °C")).toBeInTheDocument();
    expect(screen.getByText("Dewpoint")).toBeInTheDocument();
    expect(screen.getByText("2.0 °C")).toBeInTheDocument();
    expect(screen.getByText("Personal limit")).toBeInTheDocument();
    expect(screen.getByText("3 °C")).toBeInTheDocument();
    expect(screen.getByText("RED limit")).toBeInTheDocument();
    expect(screen.getByText("0 °C")).toBeInTheDocument();
  });

  test("displays ceiling_display_ft (0 ft AAL) instead of negative ceiling_at_field_ft in value pairs", () => {
    mockMatchMedia(true);
    const ceilingFinding: Finding = {
      id: "f-cig-neg",
      kind: "check",
      check_code: "ceiling",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "red",
      basis: "legal",
      exceeds_red: false,
      reason: "VV001 at 0 ft field ceiling",
      input_ids: [],
      values: {
        ceiling_at_field_ft: -100,
        ceiling_display_ft: 0,
        base_at_station_ft: 100,
        personal_limit_ft: 2500,
        red_limit_ft: 1500,
      },
    };

    render(
      <FindingDetailDrawer
        finding={ceilingFinding}
        inputs={[]}
        open
        onOpenChange={vi.fn()}
        deviceNow={new Date("2026-12-26T09:15:00Z")}
      />,
    );

    expect(screen.getByText("0 ft AAL")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("-100 ft");
  });

  test.each([
    ["desktop Sheet", true, '[data-slot="sheet-content"]'],
    ["phone Drawer", false, '[data-slot="drawer-popup"]'],
  ])(
    "traps Tab and Shift+Tab inside %s and restores focus to opener on Escape",
    async (_label, isDesktop, popupSelector) => {
      mockMatchMedia(isDesktop);
      const user = userEvent.setup();

      render(<ControlledDrawerHarness />);

      const opener = screen.getByRole("button", { name: "Open finding" });
      const outsideButton = screen.getByRole("button", { name: "Outside control" });

      opener.focus();
      await user.click(opener);

      await waitFor(() => {
        expect(document.querySelector(popupSelector)).not.toBeNull();
      });

      const popup = document.querySelector(popupSelector);
      expect(popup).not.toBeNull();

      for (let i = 0; i < 6; i += 1) {
        await user.tab();
        expect(popup?.contains(document.activeElement)).toBe(true);
        expect(document.activeElement).not.toBe(outsideButton);
      }

      for (let i = 0; i < 6; i += 1) {
        await user.tab({ shift: true });
        expect(popup?.contains(document.activeElement)).toBe(true);
        expect(document.activeElement).not.toBe(outsideButton);
      }

      await user.keyboard("{Escape}");

      await waitFor(() => {
        expect(document.querySelector(popupSelector)).toBeNull();
        expect(document.activeElement).toBe(opener);
      });
    },
  );
});

describe("copying a source text", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const source: SnapshotInput = {
    id: "in-copy",
    source: "metar",
    subject: "LZA1",
    station_icao: "LZA1",
    status: "ok",
    payload: "METAR LZA1 260850Z 31006KT CAVOK",
  };

  function copy() {
    const view = render(
      <FindingDetailSources
        stationGaps={[]}
        contributingInputs={[source]}
        deviceNow={new Date("2026-12-26T09:00:00Z")}
        timeDisplay="utc"
      />,
    );
    const button = () => screen.getByRole("button", { name: "Copy LZA1 METAR source text" });
    return { ...view, click: () => act(async () => button().click()) };
  }

  const FAILED = "Could not copy. Select the text to copy it.";

  test("is announced, and the notice of it ends 1800 ms after the last click", async () => {
    vi.useFakeTimers();
    userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const view = copy();
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();

    await view.click();
    expect(status).toHaveTextContent("Copied");
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    await view.click();
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(status).toHaveTextContent("Copied");
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(status).toBeEmptyDOMElement();

    await view.click();
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("says until the next click that it failed", async () => {
    vi.useFakeTimers();
    userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    const view = copy();

    await view.click();
    await act(() => vi.advanceTimersByTimeAsync(10_000));

    expect(screen.getByRole("status")).toHaveTextContent(FAILED);
  });

  test("says so without a clipboard", async () => {
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as unknown as Clipboard);
    const view = copy();

    await view.click();

    expect(screen.getByRole("status")).toHaveTextContent(FAILED);
  });
});

describe("two TAFs of one station", () => {
  const taf = (id: string, from: string, to: string): SnapshotInput => ({
    id,
    source: "taf",
    subject: "LZA1",
    station_icao: "LZA1",
    station_category: "own",
    status: "ok",
    issued_at: from,
    valid_from: from,
    valid_to: to,
    payload: `TAF LZA1 ${id}`,
  });
  const old = taf("old", "2026-12-26T06:00:00Z", "2026-12-26T15:00:00Z");
  const next = taf("new", "2026-12-26T12:00:00Z", "2026-12-26T21:00:00Z");

  const renderSources = (inputs: SnapshotInput[]) =>
    render(
      <FindingDetailSources
        stationGaps={[]}
        contributingInputs={inputs}
        deviceNow={new Date("2026-12-26T12:30:00Z")}
        timeDisplay="utc"
      />,
    );

  test("are labeled by their validity, the earlier one first", () => {
    const { container } = renderSources([next, old]);

    const rows = [...container.querySelectorAll("tbody tr")];
    expect(rows[0]).toHaveTextContent("Valid 0600Z to 1500Z");
    expect(rows[1]).toHaveTextContent("Valid 1200Z to 2100Z");
    expect([...container.querySelectorAll("pre")].map((pre) => pre.textContent)).toEqual([
      "TAF LZA1 old",
      "TAF LZA1 new",
    ]);
    expect(screen.getByText("LZA1 TAF · Valid 0600Z to 1500Z")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy LZA1 TAF valid 1200Z to 2100Z source text" }),
    ).toBeInTheDocument();
  });

  test("leave a single TAF as it is", () => {
    renderSources([old]);

    expect(screen.queryByText(/Valid/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy LZA1 TAF source text" })).toBeInTheDocument();
  });
});

describe("a report which is expected", () => {
  const gap = {
    key: "g",
    station: "LZA1",
    source: "TAF",
    status: "not_yet_available" as const,
    reason: "Report is not yet issued for this time window",
    expectedAt: "2026-12-26T11:00:00Z",
  };

  test.each([
    ["2026-12-26T10:00:00Z", "Expected around 1100Z"],
    ["2026-12-26T11:30:00Z", "Expected since 1100Z"],
  ])("is worded by the time %s: %s", (now, text) => {
    resetServerTime();
    render(
      <FindingDetailSources
        stationGaps={[gap]}
        contributingInputs={[]}
        deviceNow={new Date(now)}
        timeDisplay="utc"
      />,
    );

    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

test("says of a report that it was not fetched now or is from an earlier briefing", () => {
  mockMatchMedia(false);
  const input = (id: string, source: string, more: Partial<SnapshotInput>) => ({
    ...sampleInputs[0],
    id,
    source,
    ...more,
  });
  render(
    <FindingDetailDrawer
      finding={{ ...sampleFinding, input_ids: ["carried", "held"] }}
      inputs={[
        input("carried", "metar", { carried_over: true }),
        input("held", "taf", { held: true }),
      ]}
      open
      onOpenChange={vi.fn()}
      deviceNow={new Date("2026-12-26T10:00:00Z")}
    />,
  );

  expect(screen.getByText("Not fetched now")).toBeInTheDocument();
  expect(screen.getByText("Earlier report")).toBeInTheDocument();
});
