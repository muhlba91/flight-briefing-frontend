import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { BriefingSnapshotDetail, Finding, FlightDetail, MeResponse } from "@/api";
import { client } from "@/api/client.gen";
import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { UNVERIFIED_AIRCRAFT_MESSAGE } from "@/components/profiles/unverified-banner";
import { Toaster, toast } from "@/components/ui/toast";
import { resetRequestTimeoutMs, setRequestTimeoutMs } from "@/lib/api-client";
import { AuthProvider } from "@/lib/auth";
import { withoutReplaced } from "@/lib/briefing-runs";
import { resetBriefingTrustStore } from "@/lib/briefing-trust";
import { createQueryClient } from "@/lib/query";
import { flightDetailQueryKey } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";
import { accepted, jsonResponse, makeRun, statusResponse } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const NEWER_SNAPSHOT_ID = "00000000-0000-4000-8000-000000000802";
// longer than the first poll delay
const POLL_WAIT = { timeout: 3_000 };

function makeMe(timeDisplay: "utc" | "local" = "utc"): MeResponse {
  return {
    user_id: "00000000-0000-4000-8000-000000000001",
    email: "pilot@example.test",
    csrf_token: "briefing-csrf-token",
    settings: {
      display_name: "Test Pilot",
      units: {
        distance: "nm",
        altitude: "ft",
        wind: "kt",
        mass: "kg",
        fuel: "l",
        temperature: "degC",
      },
      time_display: timeDisplay,
      theme: "system",
      official_briefing_url: "https://briefing.example.org",
    },
    has_unverified_aircraft: false,
    default_seed_edition: "2026-12-01-test",
    default_seed_valid_from: "2026-12-01",
    default_seed_valid_to: "2999-12-31",
    default_seed_status: "ok",
  };
}

function makeBaseSnapshot(overrides?: Partial<BriefingSnapshotDetail>): BriefingSnapshotDetail {
  return {
    id: "00000000-0000-4000-8000-000000000801",
    created_at: "2026-12-26T09:05:00Z",
    trigger: "create",
    checked_in_time: false,
    overall: { rating: "green" },
    auto_direction: { rating: "green" },
    inputs_status: {
      degraded_checks: 0,
      missing_inputs: [],
      later_phase_count: 6,
      summary: "All weather inputs current; 6 planned items not checked yet.",
    },
    flight_params: {
      target_aerodrome_name: "Alpha Test Field",
    },
    computed: {
      seed_edition: "2026-12-01-test",
      seed_valid_from: "2026-12-01",
      seed_valid_to: "2999-12-31",
    },
    oldest_input_at: "2026-12-26T09:00:00Z",
    inputs: [
      {
        id: "in-metar-1",
        source: "metar",
        subject: "LZA1",
        station_icao: "LZA2",
        station_category: "reference",
        status: "ok",
        issued_at: "2026-12-26T08:50:00Z",
        fetched_at: "2026-12-26T09:00:00Z",
        distance_nm: 6.8,
        bearing_deg: 62,
        elev_diff_ft: -63,
        payload: "METAR LZA2 260850Z 31006KT 9999 FEW045 04/M02 Q1022",
      },
    ],
    findings: [
      {
        id: "f-vis",
        kind: "check",
        check_code: "visibility",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        basis: "legal",
        exceeds_red: false,
        reason: "Visibility 10 km",
        stale_at: "2026-12-26T10:20:00Z",
        input_ids: ["in-metar-1"],
      },
      {
        id: "f-day",
        kind: "check",
        check_code: "daylight",
        subject: "LZA1",
        subject_role: "quick_check",
        rating: "green",
        basis: "legal",
        exceeds_red: false,
        reason: "4 h before sunset",
        stale_at: "2027-01-20T23:59:59Z",
        input_ids: [],
        values: {
          bcmt_utc: "2026-12-26T06:08:00Z",
          sunrise_utc: "2026-12-26T06:44:00Z",
          sunset_utc: "2026-12-26T15:07:00Z",
          ecet_utc: "2026-12-26T15:43:00Z",
          margin_before_sunset_min: 240,
        },
      },
    ],
    not_checked: [
      {
        item: "NOTAMs, AUP/UUP, GAFOR and Low-Level SWC",
        reason: "later_phase",
      },
    ],
    references: [
      {
        kind: "reference",
        edition: "2026-12-01-test",
        valid_from: "2026-12-01",
        valid_to: "2999-12-31",
        unverified: false,
      },
    ],
    sources: [],
    ...overrides,
  };
}

function makeFlightDetail(overrides?: Partial<FlightDetail>): FlightDetail {
  return {
    id: FLIGHT_ID,
    title: "Quick check: LZA1",
    target_aerodrome: "LZA1",
    etd_utc: "2026-12-26T10:00:00Z",
    etd_before_min: 15,
    etd_after_min: 60,
    registration_id: "00000000-0000-4000-8000-000000000010",
    registration: "ZZ-TST1",
    keep: false,
    briefing_job: null,
    refreshing: false,
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: [],
    briefing_sequence: 1,
    version_floor: 0,
    briefed_snapshot_id: null,
    briefed_at: null,
    created_at: "2026-12-26T09:05:00Z",
    updated_at: "2026-12-26T09:05:00Z",
    latest_snapshot: makeBaseSnapshot(),
    change_since_mark: [],
    ...overrides,
  };
}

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

function renderBriefingRoute(
  path = `/flights/${FLIGHT_ID}`,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } },
  }),
) {
  const testRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFoundPage,
  });

  const view = render(
    <ThemeProvider defaultPreference="system">
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Toaster>
            <RouterProvider router={testRouter} />
          </Toaster>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

  return { ...view, queryClient, testRouter };
}

afterEach(() => {
  toast.close();
  vi.useRealTimers();
  setOnline(true);
  resetBriefingTrustStore();
  resetRequestTimeoutMs();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

// the first chip of the summary is the rating of the flight, the others count findings
function summaryRating() {
  return screen.getByRole("region", { name: "Briefing summary" }).querySelector("[data-rating]");
}

// the status of the page besides the region which waits for a failed refresh
function pageStatus(): HTMLElement {
  const [status, ...others] = screen
    .getAllByRole("status")
    .filter((element) => element.dataset.slot !== "refresh-failure-region");
  expect(others).toEqual([]);
  return status;
}

describe("FlightBriefingPage", () => {
  test("ends a shown briefing with the sources it used", async () => {
    const snapshot = makeBaseSnapshot({
      sources: [
        {
          kind: "aerodromes",
          name: "Austrian eAIP",
          url: "https://eaip.austrocontrol.at/",
          products: [],
          fetched_at: null,
          edition: "2026-12-01-test",
        },
      ],
    });
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        new URL((input as Request).url).pathname === "/api/me"
          ? jsonResponse(makeMe())
          : jsonResponse(makeFlightDetail({ latest_snapshot: snapshot })),
      ),
    });

    renderBriefingRoute();

    const block = await screen.findByRole("region", { name: "Sources" });
    const mark = screen.getByRole("region", { name: /mark/i });
    expect(mark.compareDocumentPosition(block)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(block).toHaveTextContent("Austrian eAIP (opens in a new tab), edition 2026-12-01-test");
  });

  test("renders normal all-GREEN briefing collapsed, keeps version_no absent, opens Row Detail with verbatim METAR, and renders ending cards in order", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    mockMatchMedia(true);
    const user = userEvent.setup();
    const detailWithExtraVersion = {
      ...makeFlightDetail(),
      latest_snapshot: {
        ...makeBaseSnapshot(),
        version_no: 7,
        supersedes_id: "00000000-0000-4000-8000-000000000800",
      },
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) {
          return jsonResponse(detailWithExtraVersion);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container } = renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });

    expect(document.body.textContent).not.toContain("version_no");
    expect(document.body.textContent).not.toContain("supersedes_id");
    expect(document.body.textContent).not.toContain("00000000-0000-4000-8000-000000000800");

    const trigger = screen.getByRole("button", { name: "LZA1 Alpha Test Field" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    await user.click(screen.getByRole("button", { name: /Visibility/ }));
    expect(
      screen.getByText("METAR LZA2 260850Z 31006KT 9999 FEW045 04/M02 Q1022"),
    ).toBeInTheDocument();

    const notChecked = container.querySelector('[data-slot="not-checked-card"]');
    const beforeYouGo = container.querySelector('[data-slot="before-you-go-card"]');
    const yourMark = container.querySelector('[data-slot="your-mark-card"]');
    expect(notChecked).not.toBeNull();
    expect(beforeYouGo).not.toBeNull();
    expect(yourMark).not.toBeNull();
    if (notChecked && beforeYouGo && yourMark) {
      expect(
        notChecked.compareDocumentPosition(beforeYouGo) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        beforeYouGo.compareDocumentPosition(yourMark) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("renders split judgement chips on hero and sticky header when exceeds_red is present", async () => {
    const detail = makeFlightDetail({
      latest_snapshot: makeBaseSnapshot({
        overall: { rating: "amber" },
        auto_direction: { rating: "amber" },
        findings: [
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
            reason: "Gust crosswind 18 kt exceeds 14 kt aircraft RED limit",
            stale_at: "2026-12-26T10:30:00Z",
            input_ids: ["in-metar-1"],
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
            reason: "Surface wind 16 kt exceeds 15 kt personal limit",
            stale_at: "2026-12-26T10:30:00Z",
            input_ids: ["in-metar-1"],
          },
        ],
      }),
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(detail);
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });

    const splitChips = document.querySelectorAll(
      '[data-slot="direction-chip"][data-split="judgement"]',
    );
    expect(splitChips).toHaveLength(2);
    expect(splitChips[0]).toHaveAttribute(
      "aria-label",
      "AMBER, judgement needed, exceeds RED limit",
    );
    expect(splitChips[0]).toHaveTextContent("▲ AMBER");
    expect(splitChips[0].querySelector("svg")).not.toBeNull();
    expect(splitChips[1]).toHaveAttribute(
      "aria-label",
      "AMBER, judgement needed, exceeds RED limit",
    );
    expect(splitChips[1]).toHaveTextContent("▲ AMBERjudgement");
    expect(splitChips[1].querySelector("svg")).not.toBeNull();
    expect(document.body.textContent).not.toContain("\u26a0");
    expect(document.body.textContent).not.toContain("\u2502");
  });

  test("degrades GREEN findings to PURPLE stale as device clock advances while AMBER stands and daylight stays GREEN", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));

    const detail = makeFlightDetail({
      latest_snapshot: makeBaseSnapshot({
        findings: [
          {
            id: "f-vis",
            kind: "check",
            check_code: "visibility",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "green",
            basis: "legal",
            exceeds_red: false,
            reason: "Visibility 10 km",
            stale_at: "2026-12-26T09:15:30Z",
            input_ids: ["in-metar-1"],
          },
          {
            id: "f-day",
            kind: "check",
            check_code: "daylight",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "green",
            basis: "legal",
            exceeds_red: false,
            reason: "4 h before sunset",
            stale_at: "2027-01-20T23:59:59Z",
            input_ids: [],
          },
        ],
      }),
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(detail);
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    const trigger = screen.getByRole("button", { name: "LZA1 Alpha Test Field" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(summaryRating()).toHaveTextContent("● GREEN");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
    });

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(summaryRating()).toHaveTextContent("was GREEN");
    expect(screen.getAllByText("● GREEN").length).toBeGreaterThan(0);
  });

  test("preserves AMBER and RED ratings with stale indicator when stale_at passes while degrading GREEN", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));

    const detail = makeFlightDetail({
      latest_snapshot: makeBaseSnapshot({
        overall: { rating: "amber" },
        auto_direction: { rating: "amber" },
        findings: [
          {
            id: "f-xw",
            kind: "check",
            check_code: "crosswind",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "amber",
            basis: "personal",
            exceeds_red: false,
            reason: "Crosswind 11 kt exceeds 10 kt personal limit",
            stale_at: "2026-12-26T09:15:20Z",
            input_ids: ["in-metar-1"],
          },
          {
            id: "f-vis",
            kind: "check",
            check_code: "visibility",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "green",
            basis: "legal",
            exceeds_red: false,
            reason: "Visibility 10 km",
            stale_at: "2026-12-26T09:15:20Z",
            input_ids: ["in-metar-1"],
          },
          {
            id: "f-day",
            kind: "check",
            check_code: "daylight",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "green",
            basis: "legal",
            exceeds_red: false,
            reason: "4 h before sunset",
            stale_at: "2027-01-20T23:59:59Z",
            input_ids: [],
          },
        ],
      }),
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(detail);
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
    });

    expect(screen.getAllByText("▲ AMBER").length).toBeGreaterThan(0);
    expect(document.querySelector('[data-rating="amber"][data-expired="true"]')).not.toBeNull();
    expect(screen.getAllByText("was GREEN").length).toBeGreaterThan(0);
    expect(screen.getAllByText("● GREEN").length).toBeGreaterThan(0);
  });

  test("renders unverified aircraft banner and tag, and handles partial failure UNKNOWN state", async () => {
    const detail = makeFlightDetail({
      latest_snapshot: makeBaseSnapshot({
        overall: { rating: "unknown" },
        auto_direction: { rating: "unknown" },
        inputs_status: {
          degraded_checks: 1,
          missing_inputs: [{ subject: "LZA1", source: "metar", status: "failed" }],
          later_phase_count: 6,
          summary: "LZA2 METAR unavailable due to upstream timeout.",
        },
        findings: [
          {
            id: "f-xw",
            kind: "check",
            check_code: "crosswind",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "unknown",
            basis: "aircraft",
            exceeds_red: false,
            reason: "Weather unavailable for crosswind check",
            input_ids: [],
          },
        ],
        references: [
          {
            kind: "profile",
            label: "registration:ZZ-TST1",
            unverified: true,
          },
        ],
      }),
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(detail);
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByText(UNVERIFIED_AIRCRAFT_MESSAGE)).toBeInTheDocument();
    });
    expect(screen.getAllByText("? UNKNOWN").length).toBeGreaterThan(0);
    expect(screen.getByText("LZA2 METAR unavailable due to upstream timeout.")).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
  });

  test("renders loading skeleton with Not checked and advisory notice, and total 503 failure with zero green indicators", async () => {
    let resolveFlight: ((res: Response) => void) | null = null;
    let firstFetch = true;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) {
          if (firstFetch) {
            firstFetch = false;
            return await new Promise<Response>((resolve) => {
              resolveFlight = resolve;
            });
          }
          return jsonResponse({ message: "weather service down" }, 503);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container } = renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByLabelText("Loading briefing")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();

    act(() => {
      resolveFlight?.(jsonResponse({ message: "weather service down" }, 503));
    });

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Briefing unavailable" })).toBeInTheDocument();
    });
    expect(
      screen.getByText("All automated checks unavailable due to fetch error"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Official briefing" })).toHaveAttribute(
      "href",
      "https://briefing.example.org",
    );
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
  });

  test("supports refresh, mark, change-since-mark diff, unmark, delete dialog and sends X-CSRF-Token on mutations", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T09:20:00Z") });
    const user = userEvent.setup();
    let currentDetail = makeFlightDetail();
    let deleted = false;
    const mutationCsrfTokens: Record<string, string | null> = {};

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(currentDetail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/mark` && req.method === "POST") {
          mutationCsrfTokens["POST /mark"] = req.headers.get("X-CSRF-Token");
          currentDetail = {
            ...currentDetail,
            briefed_snapshot_id: currentDetail.latest_snapshot?.id ?? null,
            briefed_at: "2026-12-26T09:15:00Z",
          };
          return jsonResponse(currentDetail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          mutationCsrfTokens["POST /refresh"] = req.headers.get("X-CSRF-Token");
          const previousDetail = currentDetail;
          currentDetail = {
            ...currentDetail,
            briefing_sequence: 3,
            latest_snapshot: makeBaseSnapshot({
              id: "00000000-0000-4000-8000-000000000802",
              overall: { rating: "amber" },
              auto_direction: { rating: "amber" },
            }),
            change_since_mark: [
              {
                subject: "flight",
                label: "Overall direction",
                from: "GREEN",
                to: "AMBER",
              },
              {
                subject: "LZA1",
                check_code: "crosswind",
                label: "LZA1 crosswind",
                from: "GREEN",
                to: "AMBER",
              },
            ],
          };
          return accepted(previousDetail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/briefing-status`) {
          return statusResponse(
            makeRun("succeeded"),
            currentDetail.latest_snapshot?.id ?? null,
            '"2"',
            false,
            3,
          );
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/mark` && req.method === "DELETE") {
          mutationCsrfTokens["DELETE /mark"] = req.headers.get("X-CSRF-Token");
          currentDetail = {
            ...currentDetail,
            briefed_snapshot_id: null,
            briefed_at: null,
            change_since_mark: [],
          };
          return jsonResponse(currentDetail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "DELETE") {
          mutationCsrfTokens["DELETE /flight"] = req.headers.get("X-CSRF-Token");
          deleted = true;
          return new Response(null, { status: 204 });
        }
        if (url.pathname === "/api/aerodromes") {
          return jsonResponse({
            items: [],
            reference: {
              source: "test",
              edition: "2026-12-01-test",
              valid_from: "2026-12-01",
              valid_to: "2999-12-31",
              expired: false,
              default_seed_status: "ok",
            },
          });
        }
        if (url.pathname === "/api/quick-check/defaults") {
          return jsonResponse({
            etd_utc: "2026-12-26T10:00:00Z",
            etd_before_min: 15,
            etd_after_min: 60,
            recent_aerodromes: [],
            resolution_source: "none",
            preferred_inactive: false,
          });
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse({
            items: [],
            resolution_source: "none",
            preferred_inactive: false,
          });
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse({ items: [] });
        if (url.pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Briefed, going with this" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Briefed, going with this" }));
    await waitFor(() => {
      expect(screen.getByText("Briefed at 0915Z")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      expect(screen.getByText("Overall direction: GREEN → AMBER")).toBeInTheDocument();
      expect(screen.getByText("LZA1 crosswind: GREEN → AMBER")).toBeInTheDocument();
    }, POLL_WAIT);
    expect(document.body.textContent).not.toContain("flight Overall direction");
    expect(document.body.textContent).not.toContain("LZA1 LZA1 crosswind");

    await user.click(screen.getByRole("button", { name: "Briefed, going with this" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Unmark" })).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Unmark" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Briefed, going with this" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Delete Quick check: LZA1" }));
    expect(screen.getByRole("dialog", { name: "Delete Quick check: LZA1?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete flight" }));

    await waitFor(() => {
      expect(deleted).toBe(true);
      expect(testRouter.state.location.pathname).toBe("/quick-check");
    });

    expect(mutationCsrfTokens).toEqual({
      "POST /mark": "briefing-csrf-token",
      "POST /refresh": "briefing-csrf-token",
      "DELETE /mark": "briefing-csrf-token",
      "DELETE /flight": "briefing-csrf-token",
    });
  });

  test("renders 404 not-found view with navigation links, Not checked and advisory notice", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        return jsonResponse({ message: "flight not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Flight not found" })).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Back to Flights" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "New quick check" })).toHaveAttribute(
      "href",
      "/quick-check",
    );
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });

  test("keeps fresh cached GREEN briefing visible when offline with Offline as of banner and degrades once stale", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(makeFlightDetail());
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });
    expect(summaryRating()).toHaveTextContent("● GREEN");

    act(() => {
      setOnline(false);
    });

    expect(screen.getByText(/Offline, as of 0900Z/i)).toBeInTheDocument();
    // fresh cached data keeps GREEN while offline
    expect(summaryRating()).toHaveTextContent("● GREEN");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Briefed, going with this" })).toBeDisabled();
    expect(screen.getByText("Marking requires an internet connection")).toBeInTheDocument();
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();

    // once past stale_at while still offline, GREEN degrades to PURPLE stale
    await act(async () => {
      await vi.advanceTimersByTimeAsync(70 * 60_000);
    });
    expect(summaryRating()).toHaveTextContent("was GREEN");
  });

  test("keeps briefing visible on session expiry, preserves Briefed at, and shows sign-in copy instead of offline copy", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T09:20:00Z") });
    const user = userEvent.setup();
    const markedDetail = makeFlightDetail({
      briefed_snapshot_id: "00000000-0000-4000-8000-000000000801",
      briefed_at: "2026-12-26T09:15:00Z",
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(markedDetail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          return jsonResponse({ message: "session expired" }, 401);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByText("Briefed at 0915Z")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      expect(screen.getByText("Sign in again to refresh weather.")).toBeInTheDocument();
    });
    expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    expect(screen.getByText("Briefed at 0915Z")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unmark" })).toBeDisabled();
    expect(screen.getByText("Sign in again to update your mark")).toBeInTheDocument();
    expect(screen.queryByText(/Offline:/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });

  test("displays UTC ETD date in hero metadata", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(makeFlightDetail());
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByText("ETD 26 Dec 1000Z")).toBeInTheDocument();
    });
  });

  test("shows refresh-failed alert with cached data age and Retry when refetch returns 500", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:20:00Z"));
    let flightCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) {
          flightCalls += 1;
          if (flightCalls === 1) {
            return jsonResponse(makeFlightDetail());
          }
          return jsonResponse({ message: "backend unavailable" }, 500);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { queryClient } = renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["flights", FLIGHT_ID] });
    });

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(
        "Could not load the briefing from the server. Showing cached data",
      );
      expect(alert).toHaveTextContent("20 min ago");
      expect(alert).toHaveTextContent(/Retry/);
    });
  });

  test("switches to Flight not found instead of stale cached GREEN when refetch returns 404", async () => {
    let flightCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) {
          flightCalls += 1;
          if (flightCalls === 1) {
            return jsonResponse(makeFlightDetail());
          }
          return jsonResponse({ message: "flight not found" }, 404);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { queryClient, container } = renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["flights", FLIGHT_ID] });
    });

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Flight not found" })).toBeInTheDocument();
    });
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
  });

  test("shows clear offline unavailable view with official link and Not checked, without a Retry, when offline with no cache", async () => {
    setOnline(false);

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        throw new TypeError("Failed to fetch");
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Briefing unavailable" })).toBeInTheDocument();
    });
    expect(screen.queryByLabelText("Loading briefing")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Official briefing" })).toHaveAttribute(
      "href",
      "https://briefing.example.org",
    );
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });

  test("disables retries and shows unavailable view when backend is unreachable with no cache", async () => {
    let flightCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) {
          flightCalls += 1;
          throw new TypeError("Failed to fetch");
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Briefing unavailable" })).toBeInTheDocument();
    });
    expect(flightCalls).toBe(1);
    expect(screen.getByRole("link", { name: "Official briefing" })).toHaveAttribute(
      "href",
      "https://briefing.example.org",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });

  test("warns and downgrades GREEN to PURPLE stale when device clock is behind server timestamps", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T08:50:00Z"));

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(makeFlightDetail());
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container } = renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/device clock appears behind server time/i);
    expect(summaryRating()).toHaveTextContent("was GREEN");
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
    expect(screen.queryByText("● GREEN")).not.toBeInTheDocument();
  });

  test("keeps GREEN and offers Retry when manual Refresh returns 500", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:20:00Z"));
    const user = userEvent.setup();
    let failRefresh = true;

    let snapshotId = makeBaseSnapshot().id;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(
            makeFlightDetail({
              latest_snapshot: makeBaseSnapshot({ id: snapshotId }),
              briefing_sequence: snapshotId === NEWER_SNAPSHOT_ID ? 3 : 1,
            }),
          );
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          if (failRefresh) {
            return jsonResponse({ message: "upstream weather 500" }, 500);
          }
          return accepted(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/briefing-status`) {
          snapshotId = NEWER_SNAPSHOT_ID;
          return statusResponse(makeRun("succeeded"), snapshotId, '"2"', false, 3);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(summaryRating()).toHaveTextContent("● GREEN");
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      const alert = screen.getByRole("alert").closest('[data-slot="run-notice"]');
      expect(alert).toHaveTextContent(/could not refresh the briefing/i);
      expect(alert).not.toHaveTextContent("upstream weather 500");
      expect(alert).toHaveTextContent(/Retry/);
    });
    expect(summaryRating()).toHaveTextContent("● GREEN");

    failRefresh = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(summaryRating()).toHaveTextContent("● GREEN");
    }, POLL_WAIT);
  });

  test("keeps GREEN and offers Retry when manual Refresh hits a network error", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:20:00Z"));
    const user = userEvent.setup();

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          throw new TypeError("Failed to fetch");
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(summaryRating()).toHaveTextContent("● GREEN");
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      const alert = screen.getByRole("alert").closest('[data-slot="run-notice"]');
      expect(alert).toHaveTextContent(/could not refresh the briefing/i);
      expect(alert).toHaveTextContent(/Retry/);
    });
    expect(summaryRating()).toHaveTextContent("● GREEN");
  });

  test("switches to Flight not found with zero GREEN when manual Refresh returns 404", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T09:10:00Z"));
    const user = userEvent.setup();
    let isDeleted = false;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return isDeleted
            ? jsonResponse({ message: "flight not found" }, 404)
            : jsonResponse(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          isDeleted = true;
          return jsonResponse({ message: "flight not found" }, 404);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container } = renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Flight not found" })).toBeInTheDocument();
    });
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
  });

  test("shows session-expired alert with Sign in and degrades stale GREEN when manual Refresh returns 401", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const user = userEvent.setup();

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          return jsonResponse({ message: "session expired" }, 401);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container } = renderBriefingRoute();

    await waitFor(() => {
      expect(summaryRating()).toHaveTextContent("● GREEN");
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(/session expired/i);
      expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    });
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
    expect(screen.queryByText("● GREEN")).not.toBeInTheDocument();
    expect(summaryRating()).toHaveTextContent("was GREEN");
  });

  test("downgrades Change since your mark target from GREEN to PURPLE stale under clock skew", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T08:50:00Z"));

    const detail = makeFlightDetail({
      briefed_snapshot_id: "00000000-0000-4000-8000-000000000800",
      briefed_at: "2026-12-26T08:30:00Z",
      change_since_mark: [
        {
          subject: "flight",
          label: "Overall direction",
          from: "AMBER",
          to: "GREEN",
        },
        {
          subject: "LZA1",
          check_code: "visibility",
          label: "LZA1 visibility",
          from: "AMBER",
          to: "GREEN",
        },
      ],
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(detail);
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });

    const changeSection = screen.getByLabelText("Change since your mark");
    expect(changeSection).toHaveTextContent("Overall direction: AMBER → was GREEN");
    expect(changeSection).toHaveTextContent("LZA1 visibility: AMBER → was GREEN");
    expect(changeSection).not.toHaveTextContent("→ GREEN");
  });

  test("preserves fresh GREEN finding target in Change since your mark when overall direction is AMBER without clock skew", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));

    const detail = makeFlightDetail({
      briefed_snapshot_id: "00000000-0000-4000-8000-000000000800",
      briefed_at: "2026-12-26T08:30:00Z",
      latest_snapshot: makeBaseSnapshot({
        overall: { rating: "amber" },
        auto_direction: { rating: "amber" },
        findings: [
          {
            id: "f-xw",
            kind: "check",
            check_code: "crosswind",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "amber",
            basis: "personal",
            exceeds_red: false,
            reason: "Crosswind 11 kt exceeds 10 kt personal limit",
            stale_at: "2026-12-26T10:20:00Z",
            input_ids: ["in-metar-1"],
          },
          {
            id: "f-vis",
            kind: "check",
            check_code: "visibility",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "green",
            basis: "legal",
            exceeds_red: false,
            reason: "Visibility 10 km",
            stale_at: "2026-12-26T10:20:00Z",
            input_ids: ["in-metar-1"],
          },
        ],
      }),
      change_since_mark: [
        {
          subject: "LZA1",
          check_code: "visibility",
          label: "LZA1 visibility",
          from: "AMBER",
          to: "GREEN",
        },
      ],
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(detail);
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    });

    const changeSection = screen.getByLabelText("Change since your mark");
    expect(changeSection).toHaveTextContent("LZA1 visibility: AMBER → GREEN");
    expect(changeSection).not.toHaveTextContent("was GREEN");
  });

  test("refetches active flight query on reconnect and does not restore GREEN until refetch resolves", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    let flightCalls = 0;
    let mode: "ok" | "fail" | "hold" = "ok";
    let resolveReconnectFetch: ((res: Response) => void) | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          flightCalls += 1;
          if (mode === "ok") {
            return jsonResponse(makeFlightDetail());
          }
          if (mode === "fail") {
            return jsonResponse({ message: "temporary error" }, 500);
          }
          return await new Promise<Response>((resolve) => {
            resolveReconnectFetch = resolve;
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container, queryClient } = renderBriefingRoute();

    await waitFor(() => {
      expect(summaryRating()).toHaveTextContent("● GREEN");
    });

    // trigger an online refetch failure before going offline
    mode = "fail";
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["flights", FLIGHT_ID] });
    });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Could not load the briefing from the server. Showing cached data",
      );
    });
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);

    // go offline then come back online -> triggers refetch automatically
    mode = "hold";
    act(() => {
      setOnline(false);
    });
    const callsBeforeReconnect = flightCalls;
    act(() => {
      setOnline(true);
    });

    await waitFor(() => {
      expect(flightCalls).toBeGreaterThan(callsBeforeReconnect);
    });
    // while reconnect refetch is still pending, GREEN must NOT be restored
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
    expect(screen.getByRole("alert")).toBeInTheDocument();

    mode = "ok";
    act(() => {
      resolveReconnectFetch?.(jsonResponse(makeFlightDetail()));
    });

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(summaryRating()).toHaveTextContent("● GREEN");
    });
  });

  test("times out hanging manual Refresh, keeps GREEN and offers Retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    setRequestTimeoutMs(500);
    const user = userEvent.setup();

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(summaryRating()).toHaveTextContent("● GREEN");
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    await waitFor(() => {
      const alert = screen.getByRole("alert").closest('[data-slot="run-notice"]');
      expect(alert).toHaveTextContent(/could not refresh the briefing/i);
      expect(alert).toHaveTextContent(/Retry/);
    });
    expect(summaryRating()).toHaveTextContent("● GREEN");
  });

  test("refetches the flight after a timed-out Refresh and ends the notice for a newer snapshot", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    setRequestTimeoutMs(500);
    let flightGetCalls = 0;
    let returnNewerSnapshotOnNextGet = false;

    const initialDetail = makeFlightDetail();
    const newerDetail = makeFlightDetail({
      briefing_sequence: 2,
      latest_snapshot: makeBaseSnapshot({
        id: "00000000-0000-4000-8000-000000000899",
        created_at: "2026-12-26T09:16:00Z",
        oldest_input_at: "2026-12-26T09:15:30Z",
      }),
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          flightGetCalls += 1;
          return jsonResponse(returnNewerSnapshotOnNextGet ? newerDetail : initialDetail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { queryClient } = renderBriefingRoute();
    // Seed flights list query so refetchQueries triggers a fetch
    queryClient.setQueryData(["flights"], { has_more: false, items: [] });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(summaryRating()).toHaveTextContent("● GREEN");

    const refreshBtn = screen.getByRole("button", { name: "Refresh" });
    await act(async () => {
      refreshBtn.click();
      await vi.advanceTimersByTimeAsync(0);
    });

    const getCallsBeforeTimeout = flightGetCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/could not refresh the briefing/i);
    expect(summaryRating()).toHaveTextContent("● GREEN");
    expect(flightGetCalls).toBeGreaterThan(getCallsBeforeTimeout);
    expect(queryClient.getQueryState(["flights"])?.isInvalidated).toBe(true);

    // the refetch after a second timeout returns a newer snapshot, which ends the notice
    returnNewerSnapshotOnNextGet = true;
    await act(async () => {
      screen.getByRole("button", { name: "Retry" }).click();
      await vi.advanceTimersByTimeAsync(600);
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(summaryRating()).toHaveTextContent("● GREEN");
  });

  test("preserves focus off document.body while Refresh is pending, moves focus to alert on failure, and restores focus when Retry succeeds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const user = userEvent.setup();
    let refreshAttempt = 0;
    let resolveFirstRefresh: ((res: Response) => void) | null = null;

    let snapshotId = makeBaseSnapshot().id;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(
            makeFlightDetail({
              latest_snapshot: makeBaseSnapshot({ id: snapshotId }),
              briefing_sequence: snapshotId === NEWER_SNAPSHOT_ID ? 3 : 1,
            }),
          );
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          refreshAttempt += 1;
          if (refreshAttempt === 1) {
            return await new Promise<Response>((resolve) => {
              resolveFirstRefresh = resolve;
            });
          }
          return accepted(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/briefing-status`) {
          snapshotId = NEWER_SNAPSHOT_ID;
          return statusResponse(makeRun("succeeded"), snapshotId, '"2"', false, 3);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    // (a) while Refresh is pending, focus must not drop to document.body
    await waitFor(() => {
      expect(pageStatus()).toHaveTextContent("Refreshing");
    });
    expect(document.activeElement).not.toBe(document.body);

    // (b) when Refresh fails, focus moves to the role="alert" banner
    act(() => {
      resolveFirstRefresh?.(jsonResponse({ message: "upstream exploded" }, 500));
    });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("alert").closest('[data-slot="run-notice"]'),
      ),
    );

    // (c) when Retry succeeds and the error banner unmounts, focus must not drop to document.body
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    }, POLL_WAIT);
    expect(document.activeElement).not.toBe(document.body);
  });

  test("aborts Retry immediately when going offline mid-request and shows one single offline banner, with what became of the request", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const user = userEvent.setup();
    let refreshAttempt = 0;
    let secondRefreshAborted = false;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          refreshAttempt += 1;
          if (refreshAttempt === 1) {
            return jsonResponse({ message: "upstream exploded" }, 500);
          }
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              secondRefreshAborted = true;
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(summaryRating()).toHaveTextContent("● GREEN");
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(refreshAttempt).toBe(2));

    // Transition offline mid-retry: must abort immediately without waiting 65s
    act(() => {
      setOnline(false);
    });

    await waitFor(() => {
      expect(secondRefreshAborted).toBe(true);
      expect(screen.queryByRole("button", { name: "Refreshing" })).not.toBeInTheDocument();
    });
    // it was sent before the connection dropped
    expect(screen.getByRole("alert")).toHaveTextContent("Could not refresh the briefing.");
    expect(screen.getByText(/a check may have started/)).toBeInTheDocument();
    const offlineBanner = screen.getByText(/Offline, as of 0900Z/i).closest('[role="status"]');
    expect(offlineBanner).toBeInTheDocument();
    expect(summaryRating()).toHaveTextContent("● GREEN");
  });

  test("shows plain-language error banner without raw server text on 500 and logs detail via console.error", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const user = userEvent.setup();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          return jsonResponse({ message: "upstream exploded" }, 500);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/could not refresh/i);
    expect(document.body.textContent).not.toContain("upstream exploded");
    expect(errorSpy).toHaveBeenCalled();
  });

  test("shows 3-stage waiting feedback (0s, 10s, 30s timeout) for marking a briefing", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    let flightGetCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          flightGetCalls += 1;
          return jsonResponse(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/mark` && req.method === "POST") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    const markBtn = screen.getByRole("button", { name: "Briefed, going with this" });
    await act(async () => {
      markBtn.click();
      await vi.advanceTimersByTimeAsync(0);
    });

    // Stage 1 (0s): disabled button has visible "Marking...", status is sr-only so text is not duplicated visually
    expect(screen.getByRole("button", { name: "Marking..." })).toBeDisabled();
    const status = pageStatus();
    expect(status).toHaveClass("sr-only");
    expect(status).toHaveTextContent("Marking...");
    expect(status).not.toHaveTextContent("Still working, this can take up to 30 seconds.");
    const visibleMarkingMatches = screen
      .getAllByText("Marking...")
      .filter((el) => !el.closest(".sr-only"));
    expect(visibleMarkingMatches).toHaveLength(1);

    // Stage 2 (10s): slow-wait message becomes visible without repeating "Marking..."
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    const slowStatus = pageStatus();
    expect(slowStatus).not.toHaveClass("sr-only");
    expect(slowStatus).toHaveTextContent("Still working, this can take up to 30 seconds.");
    expect(screen.getAllByText("Marking...").filter((el) => !el.closest(".sr-only"))).toHaveLength(
      1,
    );

    // Stage 3 (30s): timeout alert explaining what happened + next step, not bare "Request timed out."
    const getCallsBeforeTimeout = flightGetCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/longer than 30 seconds/i);
    expect(alert).toHaveTextContent(/try again/i);
    expect(alert.textContent).not.toBe("Request timed out.");
    expect(flightGetCalls).toBeGreaterThan(getCallsBeforeTimeout);
  });

  test("shows 3-stage waiting feedback (0s, 10s, 30s timeout) for unmarking a briefing", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    let flightGetCalls = 0;

    const markedDetail = makeFlightDetail({
      briefed_snapshot_id: "00000000-0000-4000-8000-000000000801",
      briefed_at: "2026-12-26T09:10:00Z",
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          flightGetCalls += 1;
          return jsonResponse(markedDetail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/mark` && req.method === "DELETE") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    const unmarkBtn = screen.getByRole("button", { name: "Unmark" });
    await act(async () => {
      unmarkBtn.click();
      await vi.advanceTimersByTimeAsync(0);
    });

    // Stage 1 (0s): disabled button has visible "Removing mark...", status is sr-only so text is not duplicated visually
    expect(screen.getByRole("button", { name: "Removing mark..." })).toBeDisabled();
    const status = pageStatus();
    expect(status).toHaveClass("sr-only");
    expect(status).toHaveTextContent("Removing mark...");
    expect(status).not.toHaveTextContent("Still working, this can take up to 30 seconds.");
    const visibleRemovingMatches = screen
      .getAllByText("Removing mark...")
      .filter((el) => !el.closest(".sr-only"));
    expect(visibleRemovingMatches).toHaveLength(1);

    // Stage 2 (10s): slow-wait message becomes visible without repeating "Removing mark..."
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    const slowStatus = pageStatus();
    expect(slowStatus).not.toHaveClass("sr-only");
    expect(slowStatus).toHaveTextContent("Still working, this can take up to 30 seconds.");
    expect(
      screen.getAllByText("Removing mark...").filter((el) => !el.closest(".sr-only")),
    ).toHaveLength(1);

    // Stage 3 (30s): timeout alert explaining what happened + next step, not bare "Request timed out."
    const getCallsBeforeTimeout = flightGetCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/longer than 30 seconds/i);
    expect(alert).toHaveTextContent(/try again/i);
    expect(alert.textContent).not.toBe("Request timed out.");
    expect(flightGetCalls).toBeGreaterThan(getCallsBeforeTimeout);
  });

  test("does not steal focus when Refresh or Mark error alert appears while user is focused on an enabled control", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    let rejectRefresh: ((res: Response) => void) | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(makeFlightDetail());
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/refresh` && req.method === "POST") {
          return await new Promise<Response>((resolve) => {
            rejectRefresh = resolve;
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    const refreshBtn = screen.getByRole("button", { name: "Refresh" });
    await act(async () => {
      refreshBtn.click();
      await vi.advanceTimersByTimeAsync(0);
    });

    // User moves focus to an enabled interactive link while Refresh is pending
    const backLink = screen.getAllByRole("link", { name: "Flights" })[0];
    backLink.focus();
    expect(document.activeElement).toBe(backLink);

    // Refresh fails -> alert renders, but focus must remain on the link
    await act(async () => {
      rejectRefresh?.(jsonResponse({ message: "server error" }, 500));
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(document.activeElement).toBe(backLink);
  });

  test("dismisses the 30s timeout toast and alert when automatic refetch confirms Mark or Unmark succeeded", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let flightGetCalls = 0;
    let resolveRefetchAfterMark: ((res: Response) => void) | null = null;
    let resolveRefetchAfterUnmark: ((res: Response) => void) | null = null;
    let phase: "initial" | "after_mark_timeout" | "after_unmark_timeout" = "initial";

    const unmarkedDetail = makeFlightDetail();
    const markedDetail = makeFlightDetail({
      briefed_snapshot_id: "00000000-0000-4000-8000-000000000801",
      briefed_at: "2026-12-26T09:15:00Z",
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          flightGetCalls += 1;
          if (phase === "initial") {
            return jsonResponse(unmarkedDetail);
          }
          if (phase === "after_mark_timeout") {
            return await new Promise<Response>((resolve) => {
              resolveRefetchAfterMark = resolve;
            });
          }
          return await new Promise<Response>((resolve) => {
            resolveRefetchAfterUnmark = resolve;
          });
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/mark`) {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderBriefingRoute();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    // Trigger Mark timeout at 30s
    phase = "after_mark_timeout";
    await act(async () => {
      screen.getByRole("button", { name: "Briefed, going with this" }).click();
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/longer than 30 seconds/i);
    expect(flightGetCalls).toBe(2);

    // Automatic refetch confirms the mark was saved -> both inline alert and timeout toast disappear
    await act(async () => {
      resolveRefetchAfterMark?.(jsonResponse(markedDetail));
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(screen.getByText("Briefed at 0915Z")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Now trigger Unmark timeout at 30s
    phase = "after_unmark_timeout";
    await act(async () => {
      screen.getByRole("button", { name: "Unmark" }).click();
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/longer than 30 seconds/i);

    // Automatic refetch confirms the mark was removed -> both inline alert and timeout toast disappear
    await act(async () => {
      resolveRefetchAfterUnmark?.(jsonResponse(unmarkedDetail));
      await vi.advanceTimersByTimeAsync(20);
    });

    expect(screen.getByRole("button", { name: "Briefed, going with this" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(errorSpy).toHaveBeenCalled();
  });

  test("shows Connection dropped wording when going offline mid-Mark and mid-Unmark", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let detail = makeFlightDetail();
    let hangMark = true;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}` && req.method === "GET") {
          return jsonResponse(detail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/mark` && req.method === "POST") {
          if (hangMark) {
            return await new Promise<Response>((_, reject) => {
              req.signal.addEventListener("abort", () => {
                reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
              });
            });
          }
          detail = {
            ...detail,
            briefed_snapshot_id: detail.latest_snapshot?.id ?? null,
            briefed_at: "2026-12-26T09:15:00Z",
          };
          return jsonResponse(detail);
        }
        if (url.pathname === `/api/flights/${FLIGHT_ID}/mark` && req.method === "DELETE") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const user = userEvent.setup();
    renderBriefingRoute();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Briefed, going with this" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "Briefed, going with this" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Marking..." })).toBeDisabled();
    });

    act(() => {
      setOnline(false);
    });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Connection dropped while saving your briefing mark/i,
      );
    });

    // Come back online, succeed marking, then drop connection mid-Unmark
    hangMark = false;
    act(() => {
      setOnline(true);
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Briefed, going with this" })).toBeEnabled();
    });
    await user.click(screen.getByRole("button", { name: "Briefed, going with this" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Unmark" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "Unmark" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Removing mark..." })).toBeDisabled();
    });

    act(() => {
      setOnline(false);
    });

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Connection dropped while removing your briefing mark/i,
      );
    });
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe("a briefing mark without an answer", () => {
  const marked = () =>
    makeFlightDetail({
      briefed_snapshot_id: makeBaseSnapshot().id,
      briefed_at: "2026-12-26T09:10:00Z",
    });
  const cases = [
    {
      action: "Briefed, going with this",
      flight: makeFlightDetail,
      mayHave:
        "The server did not answer, so your briefing mark may have been saved. Check whether it was saved before you try again.",
      notSent: "The app is offline, so your briefing mark was not saved.",
    },
    {
      action: "Unmark",
      flight: marked,
      mayHave:
        "The server did not answer, so your briefing mark may have been removed. Check whether it was removed before you try again.",
      notSent: "The app is offline, so your briefing mark was not removed.",
    },
  ];
  const answers: [string, () => Response][] = [
    ["502", () => jsonResponse({ message: "no" }, 502)],
    ["504", () => jsonResponse({ message: "no" }, 504)],
    ["503 of a gateway", () => jsonResponse({ message: "no" }, 503)],
    [
      "dropped connection",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ];

  function serve(flight: FlightDetail, answer: () => Response) {
    const writes: string[] = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(flight);
        if (pathname === `/api/flights/${FLIGHT_ID}/mark`) {
          writes.push(req.method);
          return answer();
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    return writes;
  }

  test("keeps saying that a mark may be removed until the flight has none", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let detail = marked();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === `/api/flights/${FLIGHT_ID}`) return jsonResponse(detail);
        return jsonResponse({ message: "no" }, 502);
      }),
    });
    const { queryClient } = renderBriefingRoute();
    const read = () =>
      act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(FLIGHT_ID) }));
    await userEvent.click(await screen.findByRole("button", { name: "Unmark" }));
    const message = await screen.findByText(/so your briefing mark may have been removed/);

    detail = {
      ...detail,
      briefing_sequence: 2,
      latest_snapshot: { ...makeBaseSnapshot(), id: "00000000-0000-4000-8000-000000000899" },
    };
    await read();
    await screen.findByRole("button", { name: "Briefed, going with this" });
    expect(message).toBeInTheDocument();

    detail = { ...detail, briefed_snapshot_id: null, briefed_at: null };
    await read();
    await waitFor(() => expect(message).not.toBeInTheDocument());
  });

  describe.each(cases)("after $action", ({ action, flight, mayHave, notSent }) => {
    test.each(answers)("says that it may have changed after a %s", async (_name, answer) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      serve(flight(), answer);
      renderBriefingRoute();

      await userEvent.click(await screen.findByRole("button", { name: action }));

      expect(await screen.findByText(mayHave)).toBeInTheDocument();
    });

    test("says that nothing changed when the request was never sent", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const writes = serve(flight(), () => jsonResponse(flight()));
      renderBriefingRoute();
      const button = await screen.findByRole("button", { name: action });

      // offline before the browser has said so
      setOnline(false, { notify: false });
      await userEvent.click(button);

      expect(await screen.findByText(notSent)).toBeInTheDocument();
      expect(writes).toEqual([]);
    });
  });
});

describe("notes of a briefing", () => {
  test("shows a latest report once, above the aerodrome and not inside it", async () => {
    mockMatchMedia(true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const base = makeBaseSnapshot();
    const detail = makeFlightDetail({
      latest_snapshot: makeBaseSnapshot({
        flight_params: { target_aerodrome_name: "Alpha" },
        findings: [
          ...base.findings,
          {
            id: "n-latest",
            kind: "note",
            note_id: "latest_report",
            subject: "LZA1",
            subject_role: "quick_check",
            exceeds_red: false,
            reason: "Latest report from LZA1, 0750Z. Fog. Not part of the rating.",
            values: { station_icao: "LZA1", issued_at_utc: "2026-12-26T07:50:00Z" },
            input_ids: [],
          },
        ],
      }),
    });
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        return jsonResponse(url.pathname === "/api/me" ? makeMe() : detail);
      }),
    });
    const { container } = renderBriefingRoute();
    await screen.findByRole("heading", { name: "Quick check: LZA1" });

    const card = screen.getByRole("region", { name: "Latest reports" });
    expect(card).toHaveTextContent("LZA1 Alpha · 0750ZFog. Not part of the rating.");
    expect(screen.getAllByText("Fog. Not part of the rating.")).toHaveLength(1);
    const block = container.querySelector('[data-slot="aerodrome-block"]');
    expect(block).not.toHaveTextContent("Fog.");
    expect(card.nextElementSibling).toBe(block);
  });
});

describe("a GREEN which ends 2 h before departure", () => {
  async function renderAt(
    now: string,
    {
      createdAt = "2026-12-26T07:00:00Z",
      serverAheadMs = 0,
      changed = [] as FlightDetail["changed_profiles"],
      refresh = "2026-12-26T08:00:00Z",
      etd = "2026-12-26T10:00:00Z",
    } = {},
  ) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(now));
    mockMatchMedia(true);
    const [visibility] = makeBaseSnapshot().findings;
    const detail = makeFlightDetail({
      etd_utc: etd,
      changed_profiles: changed,
      latest_snapshot: makeBaseSnapshot({
        created_at: createdAt,
        oldest_input_at: createdAt,
        inputs: [],
        findings: [
          {
            ...visibility,
            stale_at: "2026-12-26T08:00:00Z",
            values: { departure_refresh_utc: refresh },
          },
        ],
      }),
    });
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        const response = jsonResponse(url.pathname === "/api/me" ? makeMe("local") : detail);
        response.headers.set("Date", new Date(Date.now() + serverAheadMs).toUTCString());
        return response;
      }),
    });
    const view = renderBriefingRoute();
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    return view;
  }

  const card = (container: HTMLElement) =>
    container.querySelector('[data-slot="before-you-go-card"]');

  test("says when it expired and asks for a refresh, also offline", async () => {
    const { container } = await renderAt("2026-12-26T08:05:00Z");

    expect(summaryRating()).toHaveTextContent("was GREEN");
    expect(screen.getByText("Expired 0800Z (0900 LT).")).toBeInTheDocument();
    expect(screen.getByText("Refresh before departure.")).toBeInTheDocument();
    expect(screen.queryByText(/^Was GREEN at/)).toBeNull();
    expect(card(container)).toHaveTextContent("passed its freshness window");

    act(() => setOnline(false));
    expect(screen.getByText("Expired 0800Z (0900 LT).")).toBeInTheDocument();
  });

  test("expires with the clock without moving the focus", async () => {
    await renderAt("2026-12-26T07:59:00Z");
    const refresh = screen.getByRole("button", { name: "Refresh" });
    refresh.focus();
    expect(screen.queryByText(/^Expired /)).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(90_000));

    expect(screen.getByText(/^Expired 0800Z/)).toBeInTheDocument();
    expect(document.activeElement).toBe(refresh);
  });

  test("goes by the clock of the server", async () => {
    await renderAt("2026-12-26T07:59:00Z", { serverAheadMs: 90_000 });
    expect(screen.getByText(/^Expired 0800Z/)).toBeInTheDocument();
  });
});

test("says that an offline delete removed nothing", async () => {
  const user = userEvent.setup();
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL((input as Request).url);
    return url.pathname === "/api/me" ? jsonResponse(makeMe()) : jsonResponse(makeFlightDetail());
  });
  client.setConfig({ baseUrl: window.location.origin, fetch });
  // the app's client, which does not hold a mutation back while offline
  renderBriefingRoute(undefined, createQueryClient());

  await user.click(await screen.findByRole("button", { name: "Delete Quick check: LZA1" }));
  const confirm = await screen.findByRole("button", { name: "Delete flight" });
  // before the event which disables the button
  setOnline(false, { notify: false });
  await user.click(confirm);

  expect(
    await screen.findByText("The app is offline, so nothing was changed."),
  ).toBeInTheDocument();
});

describe("what a failure says", () => {
  // before the end of the departure window, from which no check is offered
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T09:10:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const snapshot = () => makeFlightDetail({ latest_snapshot: makeBaseSnapshot() });

  function serve(flight: FlightDetail, answer: () => Response | Promise<Response>) {
    mockMatchMedia(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const writes: string[] = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (req.method !== "GET") {
          writes.push(pathname);
          return answer();
        }
        return pathname === `/api/flights/${FLIGHT_ID}`
          ? jsonResponse(flight)
          : jsonResponse({ has_more: false, items: [] });
      }),
    });
    return writes;
  }

  const toasts = () =>
    Array.from(document.querySelectorAll('[data-slot="toast"]'), (node) => node.textContent).join();

  test.each([
    ["Briefed, going with this", /Quick check: LZA1: Could not save your briefing mark/],
    ["Refresh", /Could not refresh Quick check: LZA1\. Open the flight to try again\./],
  ])("is shown with the flight after the page was left: %s", async (name, message) => {
    let answer: (response: Response) => void = () => {};
    const writes = serve(
      snapshot(),
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const { testRouter } = renderBriefingRoute();
    await userEvent.click(await screen.findByRole("button", { name }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await act(() => testRouter.navigate({ to: "/settings" }));

    await act(async () => answer(jsonResponse({ message: "boom" }, 500)));

    await waitFor(() => expect(toasts()).toMatch(message));
  });

  test("says that the session expired instead of try again for a mark", async () => {
    serve(snapshot(), () => jsonResponse({ message: "unauthorized" }, 401));
    renderBriefingRoute();

    await userEvent.click(await screen.findByRole("button", { name: "Briefed, going with this" }));

    expect(
      await screen.findByText(
        "Your session expired, so your briefing mark was not saved. Sign in again.",
      ),
    ).toBeInTheDocument();
    expect(toasts()).toBe("");
  });

  test.each([
    ["a first run", makeFlightDetail({ latest_snapshot: undefined })],
    ["a later run", { ...snapshot(), refresh_failed: true }],
  ])("names the aerodrome which left the reference data after %s", async (_name, flight) => {
    serve(
      {
        ...flight,
        briefing_job: makeRun("failed", { error_code: "aerodrome_not_found" }),
      },
      () => jsonResponse({}, 500),
    );
    renderBriefingRoute();

    expect(
      await screen.findByText(/Aerodrome LZA1 is no longer in the reference data/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^retry/i })).toBeNull();
  });

  test("does not call weather data old which is not", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:10:00Z"));
    serve({ ...snapshot(), refresh_failed: true }, () => jsonResponse({}, 500));
    const { container } = renderBriefingRoute();
    await screen.findByRole("heading", { name: "Quick check: LZA1" });

    expect(container.querySelector('[data-slot="before-you-go-card"]')).not.toHaveTextContent(
      "freshness window",
    );
  });

  test.each([
    ["Briefed, going with this", /your briefing mark was not saved/],
    ["Refresh", /Could not refresh Quick check: LZA1, as your session expired/],
  ])("reports an expired session after the page was left: %s", async (name, message) => {
    let answer: (response: Response) => void = () => {};
    const writes = serve(
      snapshot(),
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const { testRouter } = renderBriefingRoute();
    await userEvent.click(await screen.findByRole("button", { name }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await act(() => testRouter.navigate({ to: "/settings" }));

    await act(async () => answer(jsonResponse({ message: "unauthorized" }, 401)));

    await waitFor(() => expect(toasts()).toMatch(message));
  });

  test("says on the page that a check may have started when the connection drops", async () => {
    const writes = serve(snapshot(), () => new Promise<Response>(() => {}));
    renderBriefingRoute();
    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(writes).toHaveLength(1));

    act(() => setOnline(false));

    expect(await screen.findByText(/a check may have started/)).toBeInTheDocument();
  });

  test("says nothing about a check for a refresh which was never sent", async () => {
    const writes = serve(snapshot(), () => jsonResponse({}, 500));
    renderBriefingRoute();
    const button = await screen.findByRole("button", { name: "Refresh" });

    setOnline(false, { notify: false });
    await userEvent.click(button);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(writes).toEqual([]);
    expect(screen.queryByText(/may have started|no check was started/i)).toBeNull();
  });

  test.each([
    ["a first run", makeFlightDetail({ latest_snapshot: undefined }), "Check weather"],
    ["a later run", { ...snapshot(), refresh_failed: true }, "Refresh"],
  ])("can check again after %s found the aerodrome gone", async (_name, flight, button) => {
    const writes = serve(
      { ...flight, briefing_job: makeRun("failed", { error_code: "aerodrome_not_found" }) },
      () => jsonResponse({}, 500),
    );
    renderBriefingRoute();

    await userEvent.click(await screen.findByRole("button", { name: button }));

    await waitFor(() => expect(writes).toHaveLength(1));
  });
});

describe("an aborted read of a flight", () => {
  test("writes nothing to the stores when its answer still comes", async () => {
    let answer = () => {};
    let reads = 0;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === `/api/flights/${FLIGHT_ID}`) {
          reads += 1;
          return new Promise<Response>((resolve) => {
            answer = () => resolve(jsonResponse(makeFlightDetail({ version_floor: 5 })));
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    const view = renderBriefingRoute();
    await waitFor(() => expect(reads).toBe(1));

    await act(() => view.queryClient.cancelQueries({ queryKey: flightDetailQueryKey(FLIGHT_ID) }));
    await act(async () => answer());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    const cached = { id: FLIGHT_ID, version_floor: 0 } as FlightDetail;
    expect(withoutReplaced(cached)).toBe(cached);
  });
});

describe("a briefing which was never read", () => {
  function serve(flight: () => Response | Promise<Response>) {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        new URL((input as Request).url).pathname === "/api/me" ? jsonResponse(makeMe()) : flight(),
      ),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderBriefingRoute();
  }

  test("loads again once signed in again after the session expired", async () => {
    let isSignedIn = true;
    let isHeld = false;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const isMe = new URL((input as Request).url).pathname === "/api/me";
        if (isMe && isSignedIn) return jsonResponse(makeMe());
        if (!isMe && isHeld) return new Promise<Response>(() => {});
        isSignedIn = false;
        return jsonResponse({ message: "expired" }, 401);
      }),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderBriefingRoute();
    await screen.findByRole("heading", { name: "Briefing unavailable" });

    // signed in again in another tab, which this one notices on focus
    isHeld = true;
    isSignedIn = true;
    await act(async () => {});
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Briefing unavailable" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/your session expired/i)).not.toBeInTheDocument();
  });

  test("keeps its failure and Retry while it is tried again", async () => {
    let isHeld = false;
    serve(() =>
      isHeld ? new Promise<Response>(() => {}) : jsonResponse({ message: "boom" }, 500),
    );
    const retry = await screen.findByRole("button", { name: "Retry" });
    isHeld = true;

    await userEvent.click(retry);

    expect(await screen.findByRole("button", { name: "Retrying..." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("heading", { name: "Briefing unavailable" })).toBeInTheDocument();
  });

  test("offers no Retry after the session has expired", async () => {
    serve(() => jsonResponse({ message: "expired" }, 401));

    await screen.findByRole("heading", { name: "Briefing unavailable" });

    expect(
      screen.getAllByText("Could not load the briefing from the server, as your session expired.")
        .length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

describe("expired and past briefings", () => {
  // the end of the weather checks of the base snapshot is 10:20Z, departure 11:00Z
  const EXPIRED_AT = "2026-12-26T10:25:00Z";

  function makeWeatherFinding(overrides?: Partial<Finding>): Finding {
    return {
      id: "f-vis",
      kind: "check",
      check_code: "visibility",
      subject: "LZA1",
      subject_role: "quick_check",
      rating: "green",
      basis: "legal",
      exceeds_red: false,
      reason: "Visibility 10 km",
      stale_at: "2026-12-26T10:20:00Z",
      input_ids: ["in-metar-1"],
      ...overrides,
    };
  }

  function makeExpiring(
    finding: Partial<Finding> = {},
    snapshot: Partial<BriefingSnapshotDetail> = {},
    flight: Partial<FlightDetail> = {},
  ): FlightDetail {
    const rating = finding.rating ?? "green";
    return makeFlightDetail({
      etd_utc: "2026-12-26T11:00:00Z",
      latest_snapshot: makeBaseSnapshot({
        checked_in_time: true,
        auto_direction: { rating, sub_type: finding.sub_type },
        inputs_status: {
          degraded_checks: 0,
          missing_inputs: [],
          later_phase_count: 6,
          summary: "All active weather inputs current; 6 planned checks not included yet",
        },
        findings: [makeWeatherFinding(finding)],
        ...snapshot,
      }),
      ...flight,
    });
  }

  async function renderAt(now: string, detail: FlightDetail, me: MeResponse = makeMe()) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(now));
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        new URL((input as Request).url).pathname === "/api/me"
          ? jsonResponse(me)
          : jsonResponse(detail),
      ),
    });
    renderBriefingRoute();
    return screen.findByRole("region", { name: "Briefing summary" });
  }

  test("marks a GREEN which was checked in time and has expired", async () => {
    const summary = await renderAt(EXPIRED_AT, makeExpiring());

    expect(summaryRating()).toHaveTextContent("● GREEN");
    expect(summaryRating()).toHaveAttribute("data-expired", "true");
    expect(summary).toHaveTextContent("Expired 1020Z. Checked in time.");
    expect(summary).toHaveTextContent("6 planned checks not included yet");
    expect(summary).not.toHaveTextContent("All active weather inputs current");
  });

  test("shows no mark and no Expired line before the end", async () => {
    const summary = await renderAt("2026-12-26T10:19:00Z", makeExpiring());

    expect(summaryRating()).not.toHaveAttribute("data-expired");
    expect(summary).not.toHaveTextContent("Expired");
    expect(summary).toHaveTextContent("All active weather inputs current");
  });

  test("ends a GREEN which was checked too early", async () => {
    const summary = await renderAt(EXPIRED_AT, makeExpiring({}, { checked_in_time: false }));

    expect(summaryRating()).toHaveTextContent("was GREEN");
    expect(summaryRating()).not.toHaveAttribute("data-expired");
    expect(summary).toHaveTextContent("Expired 1020Z. Refresh before departure.");
  });

  const MARKED = {
    briefed_snapshot_id: "00000000-0000-4000-8000-000000000800",
    briefed_at: "2026-12-26T08:09:00Z",
    change_since_mark: [],
  };

  test("says nothing about the mark while a check reads was GREEN", async () => {
    await renderAt(
      EXPIRED_AT,
      makeExpiring({}, { checked_in_time: false, auto_direction: { rating: "amber" } }, MARKED),
    );

    expect(screen.queryByText(/No rating changed since/)).toBeNull();
  });

  test("keeps the sentence about the mark over an expired rating which keeps its color", async () => {
    await renderAt(EXPIRED_AT, makeExpiring({ rating: "amber" }, {}, MARKED));

    expect(screen.getByText(/No rating changed since/)).toBeInTheDocument();
  });

  test("says nothing about the mark of a forced stale briefing without checks", async () => {
    await renderAt(
      "2026-12-26T09:15:00Z",
      makeExpiring(
        {},
        { findings: [], auto_direction: { rating: "amber" } },
        { ...MARKED, changed_profiles: ["personal_minima"] },
      ),
    );

    expect(screen.queryByText(/No rating changed since/)).toBeNull();
  });

  test.each([
    ["overall direction", { subject: "flight", label: "Overall direction" }],
    ["check", { subject: "LZA1", check_code: "visibility", label: "LZA1 visibility" }],
  ])("keeps a change to GREEN of an expired %s which keeps its color", async (_, change) => {
    await renderAt(
      EXPIRED_AT,
      makeExpiring(
        {},
        {},
        { ...MARKED, change_since_mark: [{ ...change, from: "AMBER", to: "GREEN" }] },
      ),
    );

    expect(screen.getByLabelText("Change since your mark")).toHaveTextContent(
      `${change.label}: AMBER → GREEN`,
    );
  });

  test("does not say checked in time of a forced stale briefing", async () => {
    const summary = await renderAt(
      EXPIRED_AT,
      makeExpiring({}, {}, { changed_profiles: ["personal_minima"] }),
    );

    expect(summary).toHaveTextContent("Expired 1020Z. Refresh before departure.");
  });

  test("says that a newer forecast is due", async () => {
    const summary = await renderAt(
      EXPIRED_AT,
      makeExpiring({ values: { next_forecast_due_utc: "2026-12-26T10:20:00Z" } }),
    );

    expect(summary).toHaveTextContent("Expired 1020Z. A newer forecast is due.");
  });

  test("reads was GREEN after a profile change, without an Expired line", async () => {
    const summary = await renderAt(
      "2026-12-26T10:00:00Z",
      makeExpiring({}, {}, { changed_profiles: ["personal_minima"] }),
    );

    expect(summaryRating()).toHaveTextContent("was GREEN");
    expect(summary).not.toHaveTextContent("Expired");
  });

  test.each([
    ["red", undefined, "■ RED"],
    ["purple", "judgement", "◆ PURPLE · judgement"],
  ] as const)("keeps an expired %s rating with the mark", async (rating, subType, text) => {
    await renderAt(EXPIRED_AT, makeExpiring({ rating, sub_type: subType }));

    expect(summaryRating()).toHaveTextContent(text);
    expect(summaryRating()).toHaveAttribute("data-expired", "true");
  });

  test("marks the pills over an expired check, not an UNKNOWN row", async () => {
    await renderAt(
      EXPIRED_AT,
      makeExpiring(
        { rating: "amber" },
        {
          auto_direction: { rating: "unknown" },
          findings: [
            makeWeatherFinding({ rating: "amber" }),
            makeWeatherFinding({ id: "f-cig", check_code: "ceiling", rating: "unknown" }),
          ],
        },
      ),
    );

    expect(summaryRating()).toHaveTextContent("? UNKNOWN");
    expect(summaryRating()).toHaveAttribute("data-expired", "true");
    const row = screen.getByRole("button", { name: /Ceiling/ });
    expect(row.querySelector("[data-rating]")).not.toHaveAttribute("data-expired");
  });

  // ETD 11:00Z, the window of the flight ends at 12:00Z
  test("keeps the mark until the window ends", async () => {
    await renderAt("2026-12-26T11:59:00Z", makeExpiring());

    expect(summaryRating()).toHaveAttribute("data-expired", "true");
  });

  test("shows no mark and no Expired line after the window", async () => {
    const summary = await renderAt("2026-12-26T12:00:00Z", makeExpiring({ rating: "red" }));

    expect(summaryRating()).not.toHaveAttribute("data-expired");
    expect(summary).not.toHaveTextContent("Expired");
    expect(summary).not.toHaveTextContent("All active weather inputs current");
  });

  test("keeps was GREEN after the window", async () => {
    await renderAt("2026-12-26T12:00:00Z", makeExpiring({}, { checked_in_time: false }));

    expect(summaryRating()).toHaveTextContent("was GREEN");
  });

  test("takes the inherited window of the user", async () => {
    const me = makeMe();
    me.settings.etd_after_min_default = 30;
    await renderAt("2026-12-26T11:30:00Z", makeExpiring({}, {}, { etd_after_min: null }), me);

    expect(summaryRating()).not.toHaveAttribute("data-expired");
  });
});

describe("dates, ages and the place of the description", () => {
  async function open(overrides?: Partial<FlightDetail>, now = "2026-12-26T23:00:00Z") {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(now));
    mockMatchMedia(true);
    const detail = makeFlightDetail({
      etd_utc: "2026-12-27T10:00:00Z",
      description: "Sunday round",
      briefed_at: "2026-12-26T22:09:00Z",
      latest_snapshot: makeBaseSnapshot({
        created_at: "2026-12-26T22:09:00Z",
        oldest_input_at: "2026-12-26T22:05:00Z",
        inputs: [],
      }),
      ...overrides,
    });
    detail.briefed_snapshot_id = detail.latest_snapshot?.id;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        return jsonResponse(url.pathname === "/api/me" ? makeMe() : detail);
      }),
    });
    renderBriefingRoute();
    await screen.findByRole("region", { name: "Briefing summary" });
  }

  afterEach(() => {
    vi.useRealTimers();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  });

  test("dates a mark of another day than the departure, also on that day", async () => {
    await open();
    expect(screen.getByText("Briefed at 26 Dec 2209Z")).toBeInTheDocument();
  });

  test("puts the description below the summary", async () => {
    await open();
    const summary = screen.getByRole("region", { name: "Briefing summary" });
    const description = screen.getByText("Sunday round");
    expect(
      summary.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("gaps and advice", () => {
  const NOTHING = {
    stage: "evaluating" as const,
    stations: [
      { icao: "LZA1", status: "no_report" as const },
      { icao: "LZB2", status: "failed" as const },
    ],
  };

  async function open(overrides?: Partial<FlightDetail>, now = "2026-12-26T09:10:00Z") {
    // frozen, so that a test can stand exactly at the end of the window
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now));
    mockMatchMedia(true);
    const detail = makeFlightDetail({
      etd_utc: "2026-12-26T10:00:00Z",
      latest_snapshot: makeBaseSnapshot({ inputs: [] }),
      ...overrides,
    });
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        return jsonResponse(url.pathname === "/api/me" ? makeMe() : detail);
      }),
    });
    renderBriefingRoute();
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
  }

  afterEach(() => {
    vi.useRealTimers();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  });

  test("offers a refresh until the window ends", async () => {
    await open(undefined, "2026-12-26T10:59:00Z");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(screen.queryByText("Change the departure time to check again")).toBeNull();
  });

  test("asks for another departure time after the window, on top and before you go", async () => {
    await open(undefined, "2026-12-26T11:00:00Z");

    expect(screen.getAllByText("Change the departure time to check again")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /refresh/i })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(2);
  });

  test("offers no retry of a failed check after the window", async () => {
    await open(
      {
        latest_snapshot: undefined,
        briefing_job: makeRun("failed", { trigger: "create" }),
      },
      "2026-12-26T11:00:00Z",
    );

    expect(screen.getByText("Change the departure time to check again")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /refresh|try again|retry/i })).toBeNull();
  });

  test("says that a marked older briefing was rated the same", async () => {
    await open({
      briefed_at: "2026-12-26T08:09:00Z",
      briefed_snapshot_id: "00000000-0000-4000-8000-000000000899",
      change_since_mark: [],
    });

    expect(screen.getByText("Marked at 0809Z. No rating changed since.")).toBeInTheDocument();
  });

  test("says that a first check ended without weather", async () => {
    await open({
      briefing_job: makeRun("succeeded", { trigger: "create", progress: NOTHING }),
    });

    expect(screen.getByText("Finished, no weather received")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    // what the briefing rates all the same stays
    expect(screen.getByRole("region", { name: "Briefing summary" })).toBeInTheDocument();
  });
});

describe("reports carried over from an earlier briefing", () => {
  const LINE = "LZA2 not fetched. Its 0820Z report is used.";
  const carried = (more?: Partial<BriefingSnapshotDetail["inputs"][number]>) => ({
    id: "in-carried",
    source: "metar",
    subject: "LZA1",
    station_icao: "LZA2",
    status: "ok" as const,
    issued_at: "2026-12-26T08:20:00Z",
    fetched_at: "2026-12-26T08:30:00Z",
    carried_over: true,
    ...more,
  });

  async function open(inputs: BriefingSnapshotDetail["inputs"], overrides?: Partial<FlightDetail>) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T09:10:00Z"));
    mockMatchMedia(true);
    const detail = makeFlightDetail({
      latest_snapshot: makeBaseSnapshot({ inputs }),
      ...overrides,
    });
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        return jsonResponse(url.pathname === "/api/me" ? makeMe() : detail);
      }),
    });
    renderBriefingRoute();
    return screen.findByRole("region", { name: "Briefing summary" });
  }

  afterEach(() => {
    vi.useRealTimers();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  });

  test("are named in the summary and in a card of the latest refresh", async () => {
    const summary = await open([carried()]);

    expect(within(summary).getByText(LINE)).toBeInTheDocument();
    const card = screen.getByRole("region", { name: "Latest refresh" });
    expect(within(card).getByText(LINE)).toBeInTheDocument();
  });

  test("name both reports of a station once", async () => {
    const taf = carried({ id: "in-taf", source: "taf", issued_at: "2026-12-26T05:00:00Z" });
    const summary = await open([carried(), taf, { ...carried(), id: "in-held", held: true }]);

    expect(
      within(summary).getByText("LZA2 not fetched. Its 0820Z METAR and 0500Z TAF are used."),
    ).toBeInTheDocument();
  });

  test("lists three reports of a station", async () => {
    const taf = (id: string, issued_at: string, valid_from: string) =>
      carried({ id, source: "taf", issued_at, valid_from });
    const summary = await open([
      carried(),
      taf("t1", "2026-12-26T05:00:00Z", "2026-12-26T06:00:00Z"),
      taf("t2", "2026-12-26T08:00:00Z", "2026-12-26T09:00:00Z"),
    ]);

    expect(
      within(summary).getByText(
        "LZA2 not fetched. Its 0820Z METAR, 0500Z TAF and 0800Z TAF are used.",
      ),
    ).toBeInTheDocument();
  });

  test("do not name an older report which is only held for a check", async () => {
    const held = carried({
      id: "in-held",
      carried_over: false,
      held: true,
      issued_at: "2026-12-26T07:20:00Z",
    });
    const summary = await open([carried(), held]);

    expect(within(summary).getByText(LINE)).toBeInTheDocument();
    expect(screen.queryByText(/0720Z METAR/)).toBeNull();
  });

  test("are added to the changes since the mark", async () => {
    await open([carried()], {
      briefed_at: "2026-12-26T08:00:00Z",
      change_since_mark: [{ subject: "LZA1", label: "Crosswind", from: "GREEN", to: "AMBER" }],
    });

    const card = screen.getByRole("region", { name: "Change since your mark" });
    expect(within(card).getByText(LINE)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Latest refresh" })).toBeNull();
  });

  test("are not named when every report was fetched", async () => {
    await open([carried({ carried_over: false })]);

    expect(screen.queryByText(/not fetched\./)).toBeNull();
    expect(screen.queryByRole("region", { name: "Latest refresh" })).toBeNull();
  });
});

describe("no Retry which cannot help", () => {
  const GONE = "The aerodrome is no longer in the reference data, so no new briefing is possible.";
  const retry = () => screen.queryByRole("button", { name: /^(Retry|Load again)/ });

  function serve(
    answer: (path: string, method: string) => Response | undefined,
    detail = makeFlightDetail(),
  ) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T09:20:00Z") });
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input as Request;
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        const answered = answer(pathname, req.method);
        if (answered) return answered;
        return pathname === `/api/flights/${FLIGHT_ID}`
          ? jsonResponse(detail)
          : jsonResponse({ message: "not found" }, 404);
      }),
    });
  }

  test("says offline to reconnect, with no button but the way back", async () => {
    serve(() => undefined);
    setOnline(false);

    renderBriefingRoute();

    await screen.findByRole("heading", { name: "Briefing unavailable" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Offline. Reconnect to load this briefing.",
    );
    expect(retry()).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Flights" })).toBeInTheDocument();
  });

  test("is offered to an account which was refused, beside a shown briefing", async () => {
    let isRefused = false;
    serve((path) =>
      isRefused && path === `/api/flights/${FLIGHT_ID}`
        ? jsonResponse({ message: "no", code: "account_not_allowed" }, 403)
        : undefined,
    );
    const { queryClient } = renderBriefingRoute();
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    isRefused = true;

    await act(() => queryClient.refetchQueries({ queryKey: ["flights", FLIGHT_ID] }));

    // with the age of the data, as the notice of another failure has it
    await screen.findByText(
      /^Could not update the briefing\. This account is not allowed to use the app\. The data shown was loaded earlier, from .+ ago\.$/,
    );
    expect(retry()).not.toBeInTheDocument();
  });

  test("follows a refresh refused for an aerodrome which is gone", async () => {
    serve((path) =>
      path === `/api/flights/${FLIGHT_ID}/refresh`
        ? jsonResponse({ message: "no", code: "aerodrome_not_found" }, 404)
        : undefined,
    );
    renderBriefingRoute();

    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }));

    await screen.findByText(GONE);
    expect(retry()).not.toBeInTheDocument();
  });

  test("keeps the check of a flight without a briefing after that refusal", async () => {
    serve(
      (path) =>
        path === `/api/flights/${FLIGHT_ID}/refresh`
          ? jsonResponse({ message: "no", code: "aerodrome_not_found" }, 404)
          : undefined,
      makeFlightDetail({ latest_snapshot: undefined }),
    );
    renderBriefingRoute();

    await userEvent.click(await screen.findByRole("button", { name: "Check weather" }));

    await screen.findByText(GONE);
    expect(retry()).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check weather" })).toBeEnabled();
  });

  test("follows a refused refresh once the device goes offline", async () => {
    serve((path) =>
      path === `/api/flights/${FLIGHT_ID}/refresh`
        ? jsonResponse({ message: "boom" }, 500)
        : undefined,
    );
    renderBriefingRoute();
    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("button", { name: /^Retry/ })).toBeEnabled();

    act(() => setOnline(false));

    expect(retry()).not.toBeInTheDocument();
  });
});
