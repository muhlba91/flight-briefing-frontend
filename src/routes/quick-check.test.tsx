import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type {
  AerodromeDetail,
  AerodromeList,
  AircraftTypeList,
  DefaultSeedStatus,
  FlightDetail,
  FlightList,
  MeResponse,
  QuickCheckDefaults,
  RegistrationList,
} from "@/api";
import { client } from "@/api/client.gen";
import { UNVERIFIED_AIRCRAFT_MESSAGE } from "@/components/profiles/unverified-banner";
import { AuthProvider } from "@/lib/auth";
import { getFlightFailureState, recordFlightOnlineFailure } from "@/lib/briefing-trust";
import * as flightPage from "@/lib/flight-page";
import { quickCheckSubmit, startQuickCheckSubmit } from "@/lib/flight-submit";
import { FLIGHTS_QUERY_KEY, ME_QUERY_KEY, QUICK_CHECK_DEFAULTS_QUERY_KEY } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { QuickCheckPage } from "@/routes/quick-check";
import { serveServerTime } from "@/test/clock";
import { setOnline } from "@/test/online";
import { accepted, makeRun } from "@/test/runs";

function makeMe(timeDisplay: "utc" | "local" = "utc"): MeResponse {
  return {
    user_id: "00000000-0000-4000-8000-000000000001",
    email: "pilot@example.test",
    csrf_token: "qc-csrf-token",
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
    },
    has_unverified_aircraft: false,
    default_seed_edition: "2026-12-01-test",
    default_seed_valid_from: "2026-12-01",
    default_seed_valid_to: "2999-12-31",
    default_seed_status: "ok",
  };
}

function makeAerodromes(status: DefaultSeedStatus): AerodromeList {
  return {
    items: [
      {
        icao: "LZA1",
        name: "Alpha Test Field",
        country: "ZZ",
        ad_category: "PRI",
        lat: 47.9,
        lon: 16.2,
        elevation_ft: 900,
        primary_freq_mhz: "122.700",
        primary_ats_callsign: "Alpha Info",
        own_metar: false,
        own_taf: false,
      },
      {
        icao: "LZA2",
        name: "Bravo Test Field",
        country: "ZZ",
        ad_category: "PRI",
        lat: 48.2,
        lon: 16.5,
        elevation_ft: 650,
        primary_freq_mhz: "118.400",
        primary_ats_callsign: "Bravo Tower",
        own_metar: true,
        own_taf: true,
      },
    ],
    reference: {
      source: "test-seed",
      edition: "2026-12-01-test",
      valid_from: "2026-12-01",
      valid_to: "2999-12-31",
      expired: status === "expired",
      default_seed_status: status,
    },
  };
}

const SAMPLE_AERODROME_DETAIL: AerodromeDetail = {
  icao: "LZA1",
  name: "Alpha Test Field",
  country: "ZZ",
  ad_category: "PRI",
  lat: 47.9,
  lon: 16.2,
  elevation_ft: 900,
  primary_freq_mhz: "122.700",
  primary_ats_callsign: "Alpha Info",
  own_metar: false,
  own_taf: false,
  runways: [
    {
      designator: "31L",
      status: "open",
      usage: "normal",
      eligible_for_powered: true,
      true_heading: 310,
      heading_source: "published",
      heading_band_deg: 0,
      length_m: 950,
      surface: "Bitumen",
      has_declared_distances: false,
    },
  ],
  stations: [],
  reference: {
    source: "test-seed",
    edition: "2026-12-01-test",
    valid_from: "2026-12-01",
    valid_to: "2999-12-31",
    expired: false,
    default_seed_status: "ok",
  },
};

const SAMPLE_TYPES: AircraftTypeList = {
  items: [
    {
      id: "00000000-0000-4000-8000-000000000100",
      code: "PA-TST",
      name: "PA Test Trainer",
      current_revision: {
        id: "00000000-0000-4000-8000-000000000101",
        rev_no: 1,
        data: {
          limitations: { max_demonstrated_crosswind_kt: 17, mtow_kg: 1150 },
          fuel: { total_l: 180, unusable_l: 8, usable_l: 172 },
          cruise_default: { tas_kt: 112, fuel_flow_l_h: 34 },
        },
        data_hash: "type-hash-1",
        status: "confirmed",
        confirmed_at: "2026-12-18T10:00:00Z",
        created_at: "2026-12-18T09:00:00Z",
      },
      diff_from_previous: [],
      diff_from_last_confirmed: [],
      messages: [],
    },
  ],
};

function makeRegistrations(options?: {
  reg1Status?: "confirmed" | "unverified";
  preferredInactive?: boolean;
}): RegistrationList {
  const reg1Status = options?.reg1Status ?? "confirmed";
  return {
    items: [
      {
        id: "00000000-0000-4000-8000-000000000010",
        registration: "ZZ-TST1",
        type_id: "00000000-0000-4000-8000-000000000100",
        type_code: "PA-TST",
        type_name: "PA Test Trainer",
        active: true,
        is_preferred: true,
        preferred_perf_options: null,
        current_revision: {
          id: "00000000-0000-4000-8000-000000000201",
          rev_no: 1,
          data: { weight_and_balance: { empty_mass_kg: 725, empty_arm_m: 2.21 } },
          data_hash: "reg-hash-1",
          status: reg1Status,
          confirmed_at: reg1Status === "confirmed" ? "2026-12-18T10:00:00Z" : null,
          created_at: "2026-12-18T09:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
      },
      {
        id: "00000000-0000-4000-8000-000000000020",
        registration: "ZZ-TST2",
        type_id: "00000000-0000-4000-8000-000000000100",
        type_code: "PA-TST",
        type_name: "PA Test Trainer",
        active: true,
        is_preferred: false,
        preferred_perf_options: null,
        current_revision: {
          id: "00000000-0000-4000-8000-000000000202",
          rev_no: 1,
          data: { weight_and_balance: { empty_mass_kg: 730, empty_arm_m: 2.2 } },
          data_hash: "reg-hash-2",
          status: "unverified",
          confirmed_at: null,
          created_at: "2026-12-18T09:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
      },
    ],
    preferred_registration_id: "00000000-0000-4000-8000-000000000010",
    resolved_registration_id: "00000000-0000-4000-8000-000000000010",
    resolution_source: "preferred",
    preferred_inactive: options?.preferredInactive ?? false,
  };
}

function makeDefaults(overrides?: Partial<QuickCheckDefaults>): QuickCheckDefaults {
  return {
    etd_utc: "2026-12-26T10:00:00Z",
    etd_before_min: 15,
    etd_after_min: 60,
    recent_aerodromes: ["LZA1"],
    home_base: "LZA2",
    resolved_registration_id: "00000000-0000-4000-8000-000000000010",
    resolution_source: "preferred",
    preferred_registration_id: "00000000-0000-4000-8000-000000000010",
    preferred_inactive: false,
    ...overrides,
  };
}

const SAMPLE_FLIGHTS: FlightList = {
  has_more: false,
  items: [
    {
      id: "00000000-0000-4000-8000-000000000701",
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
      created_at: "2026-12-26T09:00:00Z",
      updated_at: "2026-12-26T09:00:00Z",
      latest_snapshot_id: "00000000-0000-4000-8000-000000000801",
      latest_snapshot_created_at: "2026-12-26T09:00:00Z",
      overall: { rating: "amber" },
      auto_direction: { rating: "amber" },
      oldest_input_at: "2026-12-26T08:55:00Z",
      has_exceeds_red: false,
      checked_in_time: false,
    },
  ],
};

function makeCreatedFlight(id = "00000000-0000-4000-8000-000000000799"): FlightDetail {
  return {
    id,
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
    created_at: "2026-12-26T09:15:00Z",
    updated_at: "2026-12-26T09:15:00Z",
    change_since_mark: [],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderQuickCheck(
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
  const rootRoute = createRootRoute({
    component: () => (
      <main>
        <Outlet />
      </main>
    ),
  });
  const quickCheckRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/quick-check",
    component: QuickCheckPage,
  });
  const briefingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/flights/$flightId",
    component: function StubBriefing() {
      const { flightId } = briefingRoute.useParams();
      return <div data-testid="briefing-destination">{`Briefing ${flightId}`}</div>;
    },
  });
  const profilesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/profiles",
    component: () => <div>Profiles destination</div>,
  });

  const testRouter = createRouter({
    routeTree: rootRoute.addChildren([quickCheckRoute, briefingRoute, profilesRoute]),
    history: createMemoryHistory({ initialEntries: ["/quick-check"] }),
  });

  const view = render(
    <ThemeProvider defaultPreference="system">
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={testRouter} />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

  return { ...view, queryClient, testRouter };
}

function renderAppAtQuickCheck() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  const testRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: ["/quick-check"] }),
    defaultNotFoundComponent: NotFoundPage,
  });

  const view = render(
    <ThemeProvider defaultPreference="system">
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={testRouter} />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

  return { ...view, queryClient, testRouter };
}

// before the departure times of the data below
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T09:15:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
  setOnline(true);
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

describe("QuickCheckPage", () => {
  // the policy of the start page: one quick retry
  test("shows no failure of the recent quick checks after one failed read", async () => {
    let reads = 0;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === "/api/flights") {
          reads += 1;
          return reads === 1
            ? jsonResponse({ message: "boom" }, 500)
            : jsonResponse(SAMPLE_FLIGHTS);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    renderQuickCheck();

    await screen.findByRole("region", { name: "Recent quick checks" }, { timeout: 3_000 });
    await waitFor(() => expect(reads).toBe(2), { timeout: 3_000 });
    await waitFor(() =>
      expect(screen.queryByText(/Could not load recent quick checks/)).toBeNull(),
    );
    expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);
  });

  // the list itself is read fine, so only the session says that nothing can be refreshed
  test("shows a row as stale, and asks for a refresh, once the session has expired", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const now = "2026-12-26T09:00:00Z";
    const expired: FlightList["items"][number] = {
      id: "00000000-0000-4000-8000-000000000701",
      title: "Expired GREEN",
      target_aerodrome: "LZA1",
      etd_utc: "2026-12-26T12:00:00Z",
      keep: false,
      briefing_job: null,
      refreshing: false,
      refresh_failed: false,
      refresh_failure: null,
      changed_profiles: [],
      briefing_sequence: 1,
      version_floor: 0,
      created_at: now,
      updated_at: now,
      latest_snapshot_id: "00000000-0000-4000-8000-000000000801",
      latest_snapshot_created_at: now,
      auto_direction: { rating: "green" },
      oldest_input_at: now,
      earliest_stale_at: now,
      has_exceeds_red: false,
      checked_in_time: false,
    };
    const running: FlightList["items"][number] = {
      ...expired,
      id: "00000000-0000-4000-8000-000000000702",
      title: "Running check",
      briefing_job: makeRun("running"),
      earliest_stale_at: null,
    };
    let answerStatus: () => void = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/flights")
          return jsonResponse({ has_more: false, items: [expired, running] });
        await new Promise<void>((resolve) => {
          answerStatus = resolve;
        });
        return jsonResponse({ message: "unauthorized" }, 401);
      }),
    });

    renderQuickCheck();
    const row = await screen.findByRole("link", { name: /Expired GREEN/ });
    expect(row).toHaveTextContent("Refresh needed");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500);
      answerStatus();
    });

    await waitFor(() => expect(row).toHaveTextContent("Refresh needed"));
    expect(row).toHaveTextContent("was GREEN");
  });

  // the device clock is a day behind the server, whose time counts
  test("warns of the seed end beside the edition, also after UTC midnight", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2027-01-18T23:59:45Z"));
    const aerodromes = makeAerodromes("ok");
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === "/api/aerodromes") {
          return jsonResponse({
            ...aerodromes,
            reference: {
              ...aerodromes.reference,
              valid_from: "2026-12-25",
              valid_to: "2027-01-20",
            },
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    serveServerTime("2027-01-19T23:59:45Z");
    vi.spyOn(console, "error").mockImplementation(() => {});

    renderQuickCheck();

    const seed = await screen.findByRole("region", { name: "Reference data" });
    expect(within(seed).getByText("Ends tomorrow")).toBeInTheDocument();
    expect(within(seed).getByText("2026-12-25 to 2027-01-20 UTC")).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(within(seed).getByText("Ends today")).toBeInTheDocument();
    expect(
      within(seed).getByText(
        "Flights after 2027-01-20 are rated incomplete until the data is renewed.",
      ),
    ).toBeInTheDocument();
  });

  test("renders Not yet effective separately from Expired", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") {
          return jsonResponse(makeAerodromes("not_yet_effective"));
        }
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByText("Not yet effective")).toBeInTheDocument();
    });
    expect(screen.queryByText("Expired")).not.toBeInTheDocument();
  });

  test("debounces search input by 200ms and forwards AbortSignal to listAerodromes", async () => {
    vi.useFakeTimers();
    const aerodromeUrls: string[] = [];
    const aerodromeSignals: Array<AbortSignal | undefined> = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") {
          aerodromeUrls.push(req.url);
          aerodromeSignals.push(req.signal);
          return jsonResponse(makeAerodromes("ok"));
        }
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(aerodromeUrls).toHaveLength(1);
    expect(aerodromeSignals[0]).toBeInstanceOf(AbortSignal);

    const searchInput = screen.getByLabelText("Filter aerodromes by ICAO or name");
    fireEvent.change(searchInput, { target: { value: "L" } });
    fireEvent.change(searchInput, { target: { value: "LZ" } });
    fireEvent.change(searchInput, { target: { value: "LZA1" } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(aerodromeUrls).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    expect(aerodromeUrls).toHaveLength(2);
    expect(aerodromeUrls[1]).toContain("q=LZA1");
    expect(aerodromeSignals[1]).toBeInstanceOf(AbortSignal);
  });

  test("pre-fills preferred aircraft, shows preferred_inactive and unverified banner, supports No aircraft without mutating settings, sends X-CSRF-Token and navigates on submit", async () => {
    const user = userEvent.setup();
    let settingsPatched = false;
    let submittedBody: Record<string, unknown> | null = null;
    let createCsrfToken: string | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe("local"));
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") {
          return jsonResponse(makeDefaults({ preferred_inactive: true }));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations({ preferredInactive: true }));
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          createCsrfToken = req.headers.get("X-CSRF-Token");
          submittedBody = JSON.parse(await req.text());
          return accepted(makeCreatedFlight("00000000-0000-4000-8000-000000000799"));
        }
        if (url.pathname === "/api/settings" && req.method === "PATCH") {
          settingsPatched = true;
          return jsonResponse(makeMe("local").settings);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /ZZ-TST1/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });
    expect(screen.getByText(/preferred aircraft is currently inactive/i)).toBeInTheDocument();
    expect(screen.getByText(/Local preview: 1000Z \(1100 LT\)/)).toBeInTheDocument();
    expect(
      screen.getByText(/Checks cover 0945Z \(1045 LT\) - 1100Z \(1200 LT\)/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /ZZ-TST2/ }));
    expect(screen.getByText(UNVERIFIED_AIRCRAFT_MESSAGE)).toBeInTheDocument();
    expect(settingsPatched).toBe(false);

    await user.click(screen.getByRole("button", { name: "No aircraft" }));
    expect(screen.getByRole("button", { name: "No aircraft" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByText(UNVERIFIED_AIRCRAFT_MESSAGE)).not.toBeInTheDocument();
    expect(settingsPatched).toBe(false);

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await waitFor(() => {
      expect(screen.getByText("RWY 31L")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe(
        "/flights/00000000-0000-4000-8000-000000000799",
      );
    });
    expect(createCsrfToken).toBe("qc-csrf-token");
    expect(submittedBody).toMatchObject({
      target_aerodrome: "LZA1",
      etd_utc: "2026-12-26T10:00:00.000Z",
      etd_before_min: 15,
      etd_after_min: 60,
      registration_id: null,
    });
    expect(settingsPatched).toBe(false);
  });

  test("disables submit when offline and lets users delete recent quick checks via confirmation dialog", async () => {
    const user = userEvent.setup();
    let flights = structuredClone(SAMPLE_FLIGHTS);
    let deletedFlightId: string | null = null;
    let deleteCsrfToken: string | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse(flights);
        }
        if (url.pathname.startsWith("/api/flights/") && req.method === "DELETE") {
          deleteCsrfToken = req.headers.get("X-CSRF-Token");
          deletedFlightId = url.pathname.split("/").pop() ?? null;
          flights = {
            has_more: false,
            items: flights.items.filter((item) => item.id !== deletedFlightId),
          };
          return new Response(null, { status: 204 });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByText("Quick check: LZA1")).toBeInTheDocument();
    });
    expect(screen.getByText("▲ AMBER")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete Quick check: LZA1" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Quick check: LZA1?" });
    expect(dialog).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete flight" }));
    await waitFor(() => {
      expect(deletedFlightId).toBe("00000000-0000-4000-8000-000000000701");
    });
    expect(deleteCsrfToken).toBe("qc-csrf-token");

    act(() => {
      setOnline(false);
    });
    expect(screen.getByRole("button", { name: "Run quick check" })).toBeDisabled();
    expect(
      screen.getByText(/Offline: running a new quick check requires an internet connection/i),
    ).toBeInTheDocument();
  });

  test("shows inline alert with Retry when registrations or defaults fail, resets delete error on dialog close, and disables actions on session expiry", async () => {
    const user = userEvent.setup();
    let registrationsFailed = true;
    let defaultsFailed = true;
    let deleteAttempts = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/quick-check/defaults") {
          if (defaultsFailed) {
            return jsonResponse({ message: "defaults service error" }, 503);
          }
          return jsonResponse(makeDefaults());
        }
        if (url.pathname === "/api/aircraft/registrations") {
          if (registrationsFailed) {
            return jsonResponse({ message: "registrations service error" }, 503);
          }
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse(SAMPLE_FLIGHTS);
        }
        if (url.pathname.startsWith("/api/flights/") && req.method === "DELETE") {
          deleteAttempts += 1;
          if (deleteAttempts === 1) {
            return jsonResponse({ message: "temporary delete failure" }, 500);
          }
          return jsonResponse({ message: "session expired" }, 401);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(
        screen.getByText("Could not load quick check defaults. Please try again."),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Could not load aircraft registrations. Please try again."),
      ).toBeInTheDocument();
    });
    expect(document.body.textContent).not.toContain("defaults service error");
    expect(document.body.textContent).not.toContain("registrations service error");

    defaultsFailed = false;
    registrationsFailed = false;
    const retryButtons = screen.getAllByRole("button", { name: "Retry" });
    for (const button of retryButtons) {
      await user.click(button);
    }

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /ZZ-TST1/ })).toBeInTheDocument();
    });
    expect(
      screen.queryByText("Could not load quick check defaults. Please try again."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Could not load aircraft registrations. Please try again."),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete Quick check: LZA1" }));
    await user.click(screen.getByRole("button", { name: "Delete flight" }));
    await waitFor(() => {
      expect(
        screen.getByText("Could not delete the flight. Please try again."),
      ).toBeInTheDocument();
    });
    expect(document.body.textContent).not.toContain("temporary delete failure");
    expect(screen.getByRole("alert").closest('[data-slot="dialog-body"]')).toBeNull();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Delete Quick check: LZA1" }));
    expect(
      screen.queryByText("Could not delete the flight. Please try again."),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete flight" }));
    await waitFor(() => {
      expect(screen.getByText("Sign in again to run a quick check.")).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Run quick check" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete Quick check: LZA1" })).toBeDisabled();
  });

  test("disables submit with Loading defaults while defaults or registrations are still pending", async () => {
    let resolveDefaults: ((res: Response) => void) | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/quick-check/defaults") {
          return await new Promise<Response>((resolve) => {
            resolveDefaults = resolve;
          });
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Loading defaults..." })).toBeDisabled();
    });

    act(() => {
      resolveDefaults?.(jsonResponse(makeDefaults()));
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });
  });

  test("fails validation and never sends 0 when a departure window field is cleared", async () => {
    const user = userEvent.setup();
    let createCalled = false;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse(SAMPLE_FLIGHTS);
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          createCalled = true;
          return accepted(makeCreatedFlight());
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });
    expect(screen.getByText(/26 Dec 1000Z/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    const beforeInput = screen.getByLabelText("Before ETD (min)");
    await user.clear(beforeInput);
    await user.tab();
    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await waitFor(() => {
      expect(screen.getByText("Enter a value between 0 and 1440")).toBeInTheDocument();
    });
    expect(createCalled).toBe(false);
  });

  const refusalOf = (field: string) =>
    jsonResponse(
      {
        message: "validation failed",
        messages: [{ severity: "error", code: "x", field, message: "of the backend" }],
      },
      422,
    );

  // a filled form whose creation is answered by the given function
  async function filledForm(create: () => Response | Promise<Response>) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse(SAMPLE_FLIGHTS);
        }
        if (url.pathname === "/api/flights") return create();
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    renderQuickCheck();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });
    await user.click(screen.getByRole("button", { name: "LZA1" }));
    return user;
  }

  const run = () => screen.getByRole("button", { name: "Run quick check" });

  test("moves to the field which the server refuses and says why there", async () => {
    const user = await filledForm(() => refusalOf("etd_before_min"));

    await user.click(run());

    const field = screen.getByLabelText("Before ETD (min)");
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("Window before ETD (minutes): of the backend");

    await user.type(field, "5");

    await waitFor(() => expect(field).not.toHaveAccessibleDescription());
  });

  test.each([
    ["target_aerodrome", "Target aerodrome (ICAO)"],
    ["etd_utc", "Departure date (UTC)"],
    ["etd_after_min", "After ETD (min)"],
  ])("says at the field why %s is refused, until the request changes", async (name, label) => {
    const user = await filledForm(() => refusalOf(name));

    await user.click(run());

    const field = screen.getByLabelText(label);
    await waitFor(() => expect(field).toHaveAccessibleDescription(/of the backend/));

    await user.click(screen.getByRole("button", { name: "LZA1" }));

    await waitFor(() => expect(field).not.toHaveAccessibleDescription(/of the backend/));
  });

  test("moves to the refused field after a submit with Enter", async () => {
    const user = await filledForm(() => refusalOf("etd_before_min"));

    await user.type(screen.getByLabelText("After ETD (min)"), "{Enter}");

    const field = screen.getByLabelText("Before ETD (min)");
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAttribute("aria-invalid", "true");
  });

  test("leaves the focus where the user went while the server was asked", async () => {
    let answer: (response: Response) => void = () => {};
    const user = await filledForm(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    await user.type(screen.getByLabelText("After ETD (min)"), "{Enter}");
    const other = screen.getByLabelText("Target aerodrome (ICAO)");
    await user.click(other);

    await act(async () => answer(refusalOf("etd_before_min")));

    await waitFor(() =>
      expect(screen.getByLabelText("Before ETD (min)")).toHaveAccessibleDescription(
        "Window before ETD (minutes): of the backend",
      ),
    );
    expect(other).toHaveFocus();
  });

  test("keeps the focus on the field which is typed in while the server is asked", async () => {
    let answer: (response: Response) => void = () => {};
    const create = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const user = await filledForm(create);
    const typed = screen.getByLabelText("After ETD (min)");
    await user.type(typed, "{Enter}");
    await user.type(typed, "5{Enter}");

    await act(async () => answer(refusalOf("etd_before_min")));

    await waitFor(() =>
      expect(screen.getByLabelText("Before ETD (min)")).toHaveAccessibleDescription(
        "Window before ETD (minutes): of the backend",
      ),
    );
    expect(typed).toHaveFocus();
    expect(create).toHaveBeenCalledOnce();
  });

  test.each([
    ["etd_utc", "ETD (UTC)", "Departure date (UTC)"],
    ["etd_before_min", "Before ETD (min)", "Before ETD (min)"],
    ["target_aerodrome", "Departure date (UTC)", "Target aerodrome (ICAO)"],
  ])("drops the refusal of %s once %s is edited", async (name, edited, label) => {
    const user = await filledForm(() => refusalOf(name));
    await user.click(run());
    const field = screen.getByLabelText(label);
    await waitFor(() => expect(field).toHaveAccessibleDescription(/of the backend/));
    const input = screen.getByLabelText<HTMLInputElement>(edited);

    const value = { time: "23:45", date: "2026-12-30", text: "25" }[input.type] ?? "";
    fireEvent.change(input, { target: { value } });

    await waitFor(() => expect(field).not.toHaveAccessibleDescription(/of the backend/));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("drops the refusal of the aircraft once another one is picked", async () => {
    const user = await filledForm(() => refusalOf("registration_id"));
    await user.click(run());
    const aircraft = screen.getByRole("group", { name: "Aircraft" });
    await waitFor(() => expect(aircraft).toHaveAccessibleDescription("Aircraft: of the backend"));
    const other = within(aircraft)
      .getAllByRole("button", { pressed: false })
      .find((button) => button.textContent !== "No aircraft");

    await user.click(other as HTMLElement);

    await waitFor(() => expect(aircraft).not.toHaveAccessibleDescription());
    expect(aircraft).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("moves to the aircraft which the server refuses and says why there", async () => {
    const user = await filledForm(() => refusalOf("registration_id"));

    await user.click(run());

    const aircraft = screen.getByRole("group", { name: "Aircraft" });
    await waitFor(() => expect(aircraft).toHaveFocus());
    expect(aircraft).toHaveAttribute("aria-invalid", "true");
    expect(aircraft).toHaveAccessibleDescription("Aircraft: of the backend");

    await user.click(screen.getByRole("button", { name: "No aircraft" }));

    await waitFor(() => expect(aircraft).not.toHaveAccessibleDescription());
  });

  test("says in the form that the session had expired, and to sign in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse(SAMPLE_FLIGHTS);
        }
        if (url.pathname === "/api/flights") return jsonResponse({ message: "no" }, 401);
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    renderQuickCheck();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });
    await user.click(screen.getByRole("button", { name: "LZA1" }));

    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    expect(
      await screen.findByText("No flight was created, as your session had expired."),
    ).toBeInTheDocument();
    expect(screen.getByText("Sign in again to run a quick check.")).toBeInTheDocument();
  });

  test("shows error alert with Retry and degrades cached GREEN ratings in Recent quick checks when flights refetch fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const user = userEvent.setup();
    let failFlights = false;

    const greenFlights: FlightList = {
      has_more: false,
      items: [
        {
          id: "00000000-0000-4000-8000-000000000701",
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
          created_at: "2026-12-26T09:00:00Z",
          updated_at: "2026-12-26T09:00:00Z",
          latest_snapshot_id: "00000000-0000-4000-8000-000000000801",
          latest_snapshot_created_at: "2026-12-26T09:00:00Z",
          overall: { rating: "green" },
          auto_direction: { rating: "green" },
          oldest_input_at: "2026-12-26T08:55:00Z",
          earliest_stale_at: "2026-12-26T11:00:00Z",
          has_exceeds_red: false,
          checked_in_time: false,
        },
      ],
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          if (failFlights) {
            return jsonResponse({ message: "recent checks refresh failed" }, 500);
          }
          return jsonResponse(greenFlights);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container, queryClient } = renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByText("● GREEN")).toBeInTheDocument();
    });

    failFlights = true;
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY });
    });

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(/could not load recent quick checks/i);
      expect(alert).toHaveTextContent('cached GREEN ratings read "was GREEN".');
      expect(alert).not.toHaveTextContent(/recent checks refresh failed/i);
      expect(alert).toHaveTextContent(/Retry/);
    });
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
    expect(screen.queryByText("● GREEN")).not.toBeInTheDocument();
    expect(screen.getByText("was GREEN")).toBeInTheDocument();

    failFlights = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByText("● GREEN")).toBeInTheDocument();
    });
  });

  test("blocks submission and never submits an unseen default aircraft when registrations fail to load", async () => {
    const user = userEvent.setup();
    let createCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse({ message: "registrations unavailable" }, 500);
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          createCalls += 1;
          return accepted(makeCreatedFlight());
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(
        screen.getByText("Could not load aircraft registrations. Please try again."),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    const submitBtn = screen.getByRole("button", { name: "Run quick check" });
    expect(submitBtn).toBeDisabled();

    const form = submitBtn.closest("form");
    if (form) {
      fireEvent.submit(form);
    }

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(createCalls).toBe(0);
  });

  test("does not overwrite untouched ETD and departure date when defaults refetch returns newer values", async () => {
    let defaultsCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/quick-check/defaults") {
          defaultsCalls += 1;
          if (defaultsCalls === 1) {
            return jsonResponse(makeDefaults({ etd_utc: "2026-12-26T10:00:00Z" }));
          }
          return jsonResponse(
            makeDefaults({
              etd_utc: "2026-12-27T14:30:00Z",
              etd_before_min: 30,
              etd_after_min: 90,
            }),
          );
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { queryClient } = renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByLabelText("Departure date (UTC)")).toHaveValue("2026-12-26");
      expect(screen.getByLabelText("ETD (UTC)")).toHaveValue("10:00");
    });

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: QUICK_CHECK_DEFAULTS_QUERY_KEY });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(defaultsCalls).toBe(2);
    expect(screen.getByLabelText("Departure date (UTC)")).toHaveValue("2026-12-26");
    expect(screen.getByLabelText("ETD (UTC)")).toHaveValue("10:00");
    expect(screen.getByLabelText("Before ETD (min)")).toHaveValue("15");
    expect(screen.getByLabelText("After ETD (min)")).toHaveValue("60");
  });

  test("shows status note and Retry while defaults request is hanging and shows offline error instead of endless Loading defaults when offline", async () => {
    const user = userEvent.setup();
    let defaultsAttempts = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/quick-check/defaults") {
          defaultsAttempts += 1;
          if (defaultsAttempts === 1) {
            return await new Promise<Response>((_, reject) => {
              req.signal.addEventListener("abort", () => {
                reject(new DOMException("Aborted", "AbortError"));
              });
            });
          }
          return jsonResponse(makeDefaults());
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Loading defaults..." })).toBeDisabled();
    });
    // the aerodrome list may still be loading too
    expect(screen.getAllByRole("status").map((element) => element.textContent)).toContainEqual(
      expect.stringMatching(/loading default/i),
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });
  });

  test("shows single offline state instead of endless Loading defaults when offline with no cached defaults", async () => {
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

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Loading defaults..." })).not.toBeInTheDocument();
      expect(
        screen.getByText(/Offline: running a new quick check requires an internet connection/i),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Run quick check" })).toBeDisabled();
    expect(screen.queryByText(/Could not load aerodromes/i)).not.toBeInTheDocument();
  });

  test("allows submitting with No aircraft after registrations fail to load while still showing error and Retry", async () => {
    const user = userEvent.setup();
    let submittedBody: Record<string, unknown> | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse({ message: "registrations unavailable" }, 500);
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          submittedBody = JSON.parse(await req.text());
          return accepted(makeCreatedFlight());
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderQuickCheck();

    await waitFor(() => {
      expect(
        screen.getByText("Could not load aircraft registrations. Please try again."),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    // still blocked until No aircraft is explicitly chosen
    expect(screen.getByRole("button", { name: "Run quick check" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "No aircraft" }));
    expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    expect(
      screen.getByText("Could not load aircraft registrations. Please try again."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe(
        "/flights/00000000-0000-4000-8000-000000000799",
      );
    });
    expect(submittedBody).toMatchObject({
      target_aerodrome: "LZA1",
      registration_id: null,
    });
  });

  test("allows submitting with No aircraft while registrations request is hanging", async () => {
    const user = userEvent.setup();
    let submittedBody: Record<string, unknown> | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return await new Promise<Response>(() => {});
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          submittedBody = JSON.parse(await req.text());
          return accepted(makeCreatedFlight());
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByLabelText("Departure date (UTC)")).toHaveValue("2026-12-26");
    });
    expect(screen.getByRole("button", { name: "Loading defaults..." })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "No aircraft" }));

    const submitBtn = screen.getByRole("button", { name: "Run quick check" });
    expect(submitBtn).toBeEnabled();
    await user.click(submitBtn);

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe(
        "/flights/00000000-0000-4000-8000-000000000799",
      );
    });
    expect(submittedBody).toMatchObject({
      target_aerodrome: "LZA1",
      registration_id: null,
    });
  });

  test("keeps explicit No aircraft selection when slow registrations resolve later with a preferred aircraft", async () => {
    const user = userEvent.setup();
    let resolveRegistrations: ((res: Response) => void) | null = null;
    let submittedBody: Record<string, unknown> | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return await new Promise<Response>((resolve) => {
            resolveRegistrations = resolve;
          });
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          submittedBody = JSON.parse(await req.text());
          return accepted(makeCreatedFlight());
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByLabelText("Departure date (UTC)")).toHaveValue("2026-12-26");
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "No aircraft" }));
    expect(screen.getByRole("button", { name: "No aircraft" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // slow registrations finally resolve with preferred aircraft ZZ-TST1
    act(() => {
      resolveRegistrations?.(jsonResponse(makeRegistrations()));
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /ZZ-TST1/ })).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "No aircraft" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /ZZ-TST1/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe(
        "/flights/00000000-0000-4000-8000-000000000799",
      );
    });
    expect(submittedBody).toMatchObject({
      target_aerodrome: "LZA1",
      registration_id: null,
    });
  });

  test("warns when form ETD falls into the past, blocks submit once departure window ends, and resets ETD to now", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:50:00Z"));
    const user = userEvent.setup();

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") {
          return jsonResponse(makeDefaults({ etd_utc: "2026-12-26T10:00:00Z", etd_after_min: 60 }));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByLabelText("ETD (UTC)")).toHaveValue("10:00");
    });
    expect(screen.queryByRole("button", { name: "Reset to now" })).not.toBeInTheDocument();

    // advance past ETD (10:00Z) while window (+60 min -> 11:00Z) is still open
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20 * 60_000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/selected etd is in the past/i);
    expect(screen.getByRole("button", { name: "Reset to now" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();

    // advance past ETD + windowAfter (11:00Z -> 11:10Z): window ended, submit blocked
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 60_000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/departure window has already ended/i);
    expect(screen.getByRole("button", { name: "Run quick check" })).toBeDisabled();

    // click Reset to now: updates ETD to current time and re-enables submit
    await user.click(screen.getByRole("button", { name: "Reset to now" }));
    expect(screen.getByLabelText("ETD (UTC)")).toHaveValue("11:10");
    expect(screen.queryByRole("button", { name: "Reset to now" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
  });

  test.each([
    {
      device: "12 h behind",
      deviceTime: "2026-12-25T21:15:00Z",
      etd: "07:00",
      hint: /departure window has already ended/i,
    },
    { device: "15 h ahead", deviceTime: "2026-12-27T00:15:00Z", etd: "10:00", hint: null },
  ])("goes by the server's clock with a device $device", async ({ deviceTime, etd, hint }) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(deviceTime));
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (pathname === "/api/quick-check/defaults") {
          return jsonResponse(makeDefaults({ etd_utc: "2026-12-26T10:00:00Z", etd_after_min: 60 }));
        }
        if (pathname === "/api/aircraft/registrations") return jsonResponse(makeRegistrations());
        if (pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    serveServerTime("2026-12-26T09:15:00Z");

    renderQuickCheck();
    const time = await screen.findByLabelText("ETD (UTC)");
    await waitFor(() => expect(time).toHaveValue("10:00"));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    fireEvent.change(time, { target: { value: etd } });
    // the next reading of the device clock
    await act(() => vi.advanceTimersByTimeAsync(30_000));

    expect(screen.getByLabelText("Departure date (UTC)")).toHaveValue("2026-12-26");
    const submit = screen.getByRole("button", { name: "Run quick check" });
    if (hint) {
      expect(screen.getByRole("alert")).toHaveTextContent(hint);
      expect(submit).toBeDisabled();
    } else {
      expect(screen.queryByRole("alert")).toBeNull();
      expect(submit).toBeEnabled();
    }
  });

  test("reports an unknown result after 30 s on create and refetches Recent quick checks", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    let flightsGetCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          flightsGetCalls += 1;
          return jsonResponse(flightsGetCalls > 1 ? SAMPLE_FLIGHTS : { items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    fireEvent.click(screen.getByRole("button", { name: "LZA1" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    const flightsBeforeSubmit = flightsGetCalls;
    const submitBtn = screen.getByRole("button", { name: "Run quick check" });
    await act(async () => {
      fireEvent.click(submitBtn);
      await vi.advanceTimersByTimeAsync(0);
    });

    // Stage 1 (0s): disabled submit + visible role="status" reading "Checking weather..."
    expect(screen.getByRole("button", { name: "Checking weather..." })).toBeDisabled();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Checking weather...");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Checking weather..." })).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/timed out, so the result is unknown/i);
    expect(alert).toHaveTextContent(/check your flights/i);
    expect(alert.textContent).not.toBe("Request timed out.");
    expect(flightsGetCalls).toBeGreaterThan(flightsBeforeSubmit);
    expect(screen.getByText("Quick check: LZA1")).toBeInTheDocument();
  });

  test("shows plain-language error without raw server text on 500 create error and logs detail via console.error", async () => {
    const user = userEvent.setup();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          return jsonResponse({ message: "upstream exploded" }, 500);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/could not start the quick check/i);
    expect(document.body.textContent).not.toContain("upstream exploded");
    expect(errorSpy).toHaveBeenCalled();
  });

  test("preserves pending quick check across navigation away and back, restoring the pending state and blocking duplicate submits", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    let postCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          postCalls += 1;
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderAppAtQuickCheck();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    fireEvent.click(screen.getByRole("button", { name: "LZA1" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Run quick check" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(postCalls).toBe(1);
    expect(screen.getByRole("button", { name: "Checking weather..." })).toBeDisabled();

    // Navigate away to Home while request is in flight
    await act(async () => {
      await testRouter.navigate({ to: "/" });
      await vi.advanceTimersByTimeAsync(10_500);
    });
    expect(testRouter.state.location.pathname).toBe("/");

    // Return to /quick-check: pending state and 10s slow message must be restored, submit stays disabled
    await act(async () => {
      await testRouter.navigate({ to: "/quick-check" });
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(testRouter.state.location.pathname).toBe("/quick-check");
    const pendingBtn = screen.getByRole("button", { name: "Checking weather..." });
    expect(pendingBtn).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Checking weather...");

    fireEvent.click(pendingBtn);
    expect(postCalls).toBe(1);
  });

  test.each<[string, boolean | null]>([
    ["can be loaded late", false],
    ["cannot be loaded", true],
    ["never comes", null],
  ])("sends one creation while the flight page %s", async (_case, isMissing) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let settle = () => {};
    const page = new Promise<void>((resolve, reject) => {
      settle = isMissing ? () => reject(new Error("chunk gone")) : () => resolve();
    });
    const load = flightPage.loadFlightPage;
    const spy = vi.spyOn(flightPage, "loadFlightPage").mockImplementation(async () => {
      await page;
      return load();
    });
    const created = makeCreatedFlight();
    let creations = 0;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === `/api/flights/${created.id}`) return jsonResponse(created);
        if (url.pathname === "/api/flights" && req.method === "POST") {
          creations += 1;
          return accepted(created);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { testRouter } = renderAppAtQuickCheck();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });
    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));
    await waitFor(() => expect(spy).toHaveBeenCalled());

    const button = screen.getByRole("button", { name: "Checking weather..." });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(creations).toBe(1);
    await act(async () => {
      if (isMissing === null) {
        await vi.advanceTimersByTimeAsync(10_000);
      } else {
        settle();
      }
    });

    if (isMissing !== false) {
      expect(await screen.findByRole("link", { name: "Open flight" })).toBeInTheDocument();
      expect(testRouter.state.location.pathname).toBe("/quick-check");
    } else {
      await waitFor(() => {
        expect(testRouter.state.location.pathname).toBe(`/flights/${created.id}`);
      });
      expect(screen.queryByRole("link", { name: "Open flight" })).not.toBeInTheDocument();
    }
    spy.mockRestore();
    vi.useRealTimers();
  });

  test("does not jump unprompted when create resolves on another route, shows AppShell notice with link, and dismisses when opened", async () => {
    let resolveCreate: ((res: Response) => void) | null = null;
    let flightsGetCalls = 0;
    const created = makeCreatedFlight();

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          flightsGetCalls += 1;
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === `/api/flights/${created.id}` && req.method === "GET") {
          return jsonResponse(created);
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          return await new Promise<Response>((resolve) => {
            resolveCreate = resolve;
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const user = userEvent.setup();
    const { testRouter } = renderAppAtQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Checking weather..." })).toBeDisabled();
    });

    // Leave /quick-check for Home
    await act(async () => {
      await testRouter.navigate({ to: "/" });
    });
    expect(testRouter.state.location.pathname).toBe("/");
    const flightsBeforeResolve = flightsGetCalls;

    // Resolve create while user is on Home
    await act(async () => {
      resolveCreate?.(accepted(created));
    });

    // User stays on Home (no unprompted jump) and sees polite notice naming LZA1 with link and Dismiss
    await waitFor(() => {
      const notice = screen.getByRole("status");
      expect(notice).toHaveTextContent(/LZA1/i);
    });
    expect(testRouter.state.location.pathname).toBe("/");
    await waitFor(() => {
      expect(flightsGetCalls).toBeGreaterThan(flightsBeforeResolve);
    });

    const openLink = screen.getByRole("link", { name: /open flight/i });
    expect(openLink).toHaveAttribute("href", `/flights/${created.id}`);
    expect(screen.getByRole("button", { name: /dismiss/i })).toBeInTheDocument();

    // Clicking the link navigates to the briefing and dismisses the notice
    await user.click(openLink);
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe(`/flights/${created.id}`);
    });
    expect(screen.queryByRole("link", { name: /open flight/i })).not.toBeInTheDocument();
  });

  test("navigates to briefing without lingering notice when user stays on Quick Check until create resolves", async () => {
    let resolveCreate: ((res: Response) => void) | null = null;
    const created = makeCreatedFlight();

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === `/api/flights/${created.id}` && req.method === "GET") {
          return jsonResponse(created);
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          return await new Promise<Response>((resolve) => {
            resolveCreate = resolve;
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const user = userEvent.setup();
    const { testRouter } = renderAppAtQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await act(async () => {
      resolveCreate?.(accepted(created));
    });

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe(`/flights/${created.id}`);
    });
    expect(screen.queryByRole("link", { name: /open flight/i })).not.toBeInTheDocument();
  });

  test("does not steal focus from a text input when the request timeout alert appears, but moves focus when activeElement was disabled or body", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderQuickCheck();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    fireEvent.click(screen.getByRole("button", { name: "LZA1" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    // attempt 1: user focuses search input while pending; request timeout must not steal focus
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Run quick check" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    const searchInput = screen.getByLabelText("Filter aerodromes by ICAO or name");
    searchInput.focus();
    expect(document.activeElement).toBe(searchInput);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/timed out, so the result is unknown/i);
    expect(document.activeElement).toBe(searchInput);

    // attempt 2: focus starts on the submit button (which becomes disabled); request timeout does move focus to the alert
    const retryBtn = screen.getByRole("button", { name: "Run quick check" });
    retryBtn.focus();
    expect(document.activeElement).toBe(retryBtn);
    await act(async () => {
      fireEvent.click(retryBtn);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/timed out, so the result is unknown/i);
    expect(document.activeElement).toBe(alert);
  });

  test("warns that the server may already have created the check on offline abort and refetches flights when back online", async () => {
    let flightsGetCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          flightsGetCalls += 1;
          return jsonResponse(flightsGetCalls > 1 ? SAMPLE_FLIGHTS : { items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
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
    renderQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Checking weather..." })).toBeDisabled();
    });

    const flightsBeforeOffline = flightsGetCalls;
    act(() => {
      setOnline(false);
    });

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(/connection dropped/i);
      expect(alert).toHaveTextContent(/may (still|already) have created/i);
      expect(alert).toHaveTextContent(/check your flights/i);
    });

    // Browser comes back online -> automatically refetches flights list and updates alert wording
    act(() => {
      setOnline(true);
    });

    await waitFor(() => {
      expect(flightsGetCalls).toBeGreaterThan(flightsBeforeOffline);
      expect(screen.getByText("Quick check: LZA1")).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Connection dropped while the quick check was being created, so the result is unknown. Back online: check your flights before you try again.",
      );
    });
  });

  test("suppresses Could not load aerodromes and stacked query errors when offline on Quick Check", async () => {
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

    renderQuickCheck();

    await waitFor(() => {
      expect(
        screen.getByText(/Offline: running a new quick check requires an internet connection/i),
      ).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: "Loading defaults..." })).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not load aerodromes/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not load quick check defaults/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not load aircraft registrations/i)).not.toBeInTheDocument();
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
  });

  test.each([
    [500, "Quick check for LZA1 failed."],
    [502, "Quick check for LZA1 got no answer, so the result is unknown."],
  ])(
    "shows a notice with link and Dismiss after a %i while the user is on another route",
    async (status, heading) => {
      let resolveCreate: ((res: Response) => void) | null = null;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async (input: RequestInfo | URL) => {
          const req = input instanceof Request ? input : new Request(input);
          const url = new URL(req.url, window.location.origin);
          if (url.pathname === "/api/me") return jsonResponse(makeMe());
          if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
          if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
          if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
          if (url.pathname === "/api/aircraft/registrations") {
            return jsonResponse(makeRegistrations());
          }
          if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
          if (url.pathname === "/api/flights" && req.method === "GET") {
            return jsonResponse({ has_more: false, items: [] });
          }
          if (url.pathname === "/api/flights" && req.method === "POST") {
            return await new Promise<Response>((resolve) => {
              resolveCreate = resolve;
            });
          }
          return jsonResponse({ message: "not found" }, 404);
        }),
      });

      const user = userEvent.setup();
      const { testRouter } = renderAppAtQuickCheck();

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
      });

      await user.click(screen.getByRole("button", { name: "LZA1" }));
      await user.click(screen.getByRole("button", { name: "Run quick check" }));

      await act(async () => {
        await testRouter.navigate({ to: "/" });
      });
      expect(testRouter.state.location.pathname).toBe("/");

      await act(async () => {
        resolveCreate?.(jsonResponse({ message: "upstream failure" }, status));
      });

      await waitFor(() => {
        const alert = screen.getByRole("alert");
        expect(alert).toHaveTextContent(heading);
      });
      expect(testRouter.state.location.pathname).toBe("/");
      expect(errorSpy).toHaveBeenCalled();

      const alert = screen.getByRole("alert");
      const quickCheckLink = alert.querySelector("a");
      expect(quickCheckLink).not.toBeNull();
      expect(quickCheckLink).toHaveAttribute("href", "/quick-check");
      const dismissBtn = screen.getByRole("button", { name: /dismiss quick check notice/i });
      await user.click(dismissBtn);

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  test("shows unknown-result alert notice with link and Dismiss when quick check times out while user is on another route", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderAppAtQuickCheck();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    fireEvent.click(screen.getByRole("button", { name: "LZA1" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Run quick check" }));
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      await testRouter.navigate({ to: "/" });
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(testRouter.state.location.pathname).toBe("/");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_000);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/LZA1/);
    expect(alert).toHaveTextContent(/result is unknown/i);
    expect(errorSpy).toHaveBeenCalled();

    const alertLink = alert.querySelector("a");
    expect(alertLink).not.toBeNull();
    expect(alertLink).toHaveAttribute("href", "/quick-check");
    expect(screen.getByRole("button", { name: /dismiss quick check notice/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /dismiss quick check notice/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("shows offline-aborted alert notice while away when connection drops mid-create", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse(SAMPLE_FLIGHTS);
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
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
    const { testRouter } = renderAppAtQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await act(async () => {
      await testRouter.navigate({ to: "/" });
    });
    expect(testRouter.state.location.pathname).toBe("/");

    act(() => {
      setOnline(false);
    });

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(
        "Quick check for LZA1: connection dropped while creating it, so the result is unknown.",
      );
      expect(alert).toHaveTextContent(
        "The server may already have created it. Check Quick Check once back online before retrying.",
      );
    });
    expect(errorSpy).toHaveBeenCalled();

    const alertLink = screen.getByRole("alert").querySelector("a");
    expect(alertLink).toHaveAttribute("href", "/quick-check");
    expect(screen.getByRole("button", { name: /dismiss quick check notice/i })).toBeInTheDocument();

    // Browser reconnects while user is still away -> banner updates to post-reconnect wording
    act(() => {
      setOnline(true);
    });

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(
        "Quick check for LZA1: connection dropped while creating it, so the result is unknown.",
      );
      expect(alert).toHaveTextContent("Back online. Check Quick Check before retrying.");
      expect(alert).not.toHaveTextContent("once back online");
    });
  });

  const unanswered =
    "The server did not answer, so the quick check may have been created. Check your flights before you try again.";
  test.each<[string, number | null, object, string]>([
    [
      "503 of a full queue",
      503,
      { message: "queue full", code: "briefing_queue_full" },
      "The briefing queue is full, so no flight was created. Try again in 30 s.",
    ],
    ["503 of a gateway", 503, { message: "no" }, unanswered],
    ["502", 502, { message: "no" }, unanswered],
    ["504", 504, { message: "no" }, unanswered],
    ["dropped connection", null, {}, unanswered],
    ["500", 500, { message: "no" }, "Could not start the quick check. Please try again."],
  ])("says what a %s means for a create", async (_name, status, body, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights") {
          if (status === null) {
            throw new TypeError("Failed to fetch");
          }
          return new Response(JSON.stringify(body), {
            status,
            headers: { "Content-Type": "application/json", "Retry-After": "30" },
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    renderQuickCheck();
    await userEvent.click(await screen.findByRole("button", { name: "LZA1" }));

    await userEvent.click(screen.getByRole("button", { name: "Run quick check" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });

  test("says that no flight was created when the request was never sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const posts: string[] = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (req.method === "POST") posts.push(url.pathname);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    renderQuickCheck();
    await userEvent.click(await screen.findByRole("button", { name: "LZA1" }));

    // offline before the browser has said so
    setOnline(false, { notify: false });
    await userEvent.click(screen.getByRole("button", { name: "Run quick check" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The app is offline, so no flight was created. Try again once back online.",
    );
    expect(posts).toEqual([]);
  });

  test("renders only the single inline alert without a duplicate FlightSubmitBanner alert when create fails or times out on /quick-check", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let postAttempt = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          postAttempt += 1;
          if (postAttempt === 1) {
            return jsonResponse({ message: "upstream failure" }, 500);
          }
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderAppAtQuickCheck();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(testRouter.state.location.pathname).toBe("/quick-check");

    fireEvent.click(screen.getByRole("button", { name: "LZA1" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    // Case 1: server error on /quick-check -> only one alert (inline form alert, no global banner)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Run quick check" }));
      await vi.advanceTimersByTimeAsync(20);
    });

    const failureAlerts = screen.getAllByRole("alert");
    expect(failureAlerts).toHaveLength(1);
    expect(failureAlerts[0]).toHaveTextContent(
      "Could not start the quick check. Please try again.",
    );
    expect(
      screen.queryByRole("button", { name: /dismiss quick check notice/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /retry in quick check/i })).not.toBeInTheDocument();

    // case 2: request timeout on /quick-check: only one alert (inline form alert, no global banner)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Run quick check" }));
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    const timeoutAlerts = screen.getAllByRole("alert");
    expect(timeoutAlerts).toHaveLength(1);
    expect(timeoutAlerts[0]).toHaveTextContent(/timed out, so the result is unknown/i);
    expect(
      screen.queryByRole("button", { name: /dismiss quick check notice/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /check quick check/i })).not.toBeInTheDocument();
    expect(errorSpy).toHaveBeenCalled();
  });

  test("aborts in-flight quick-check create and resets pending store to idle on logout", async () => {
    const createSignals: AbortSignal[] = [];
    let resolveCreate: ((res: Response) => void) | null = null;
    let abortedBeforeLogoutRequest = false;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          createSignals.push(req.signal);
          return await new Promise<Response>((resolve) => {
            resolveCreate = resolve;
          });
        }
        if (url.pathname === "/api/auth/logout" && req.method === "POST") {
          abortedBeforeLogoutRequest = Boolean(createSignals.at(-1)?.aborted);
          return new Response(null, { status: 204 });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const user = userEvent.setup();
    const { testRouter } = renderAppAtQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));

    await waitFor(() => {
      expect(createSignals).toHaveLength(1);
      expect(quickCheckSubmit.getState().status).toBe("pending");
    });

    await user.click(screen.getAllByRole("button", { name: "Sign out" })[0]);

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe("/login");
    });

    expect(createSignals[0]?.aborted).toBe(true);
    expect(abortedBeforeLogoutRequest).toBe(true);
    expect(quickCheckSubmit.getState().status).toBe("idle");

    // Late resolution after abort/logout must not show any notice or navigate
    await act(async () => {
      resolveCreate?.(accepted(makeCreatedFlight()));
    });
    expect(quickCheckSubmit.getState().status).toBe("idle");
    expect(testRouter.state.location.pathname).toBe("/login");
  });

  test("aborts in-flight create and clears completed notice and trust state on session change (user A -> user B and user A -> unauthenticated)", async () => {
    let activeMe: MeResponse | null = makeMe();
    const createSignals: AbortSignal[] = [];
    let resolveCreate: ((res: Response) => void) | null = null;
    const created = makeCreatedFlight();

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          if (!activeMe) {
            return jsonResponse({ message: "unauthorized" }, 401);
          }
          return jsonResponse(activeMe);
        }
        if (url.pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (url.pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (url.pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrations());
        }
        if (url.pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        if (url.pathname === "/api/flights" && req.method === "GET") {
          return jsonResponse({ has_more: false, items: [] });
        }
        if (url.pathname === "/api/flights" && req.method === "POST") {
          createSignals.push(req.signal);
          return await new Promise<Response>((resolve) => {
            resolveCreate = resolve;
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const user = userEvent.setup();
    const { queryClient, testRouter } = renderAppAtQuickCheck();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });

    // User A starts quick check and navigates away; it completes so notice is visible
    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));
    await act(async () => {
      await testRouter.navigate({ to: "/" });
    });
    await act(async () => {
      resolveCreate?.(accepted(created));
    });
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /open flight/i })).toBeInTheDocument();
    });

    recordFlightOnlineFailure(created.id, "error", "User A refresh failed");
    expect(getFlightFailureState(created.id)).not.toBeNull();

    // Session switches from user A to user B -> user A's completed notice and trust state clear
    activeMe = {
      ...makeMe(),
      user_id: "00000000-0000-4000-8000-000000000002",
      email: "pilot-b@example.test",
      settings: {
        ...makeMe().settings,
        display_name: "Pilot B",
      },
    };
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ME_QUERY_KEY });
    });

    await screen.findByText(/You are now signed in as/);
    expect(quickCheckSubmit.getState().status).toBe("idle");
    expect(screen.queryByRole("link", { name: /open flight/i })).not.toBeInTheDocument();
    expect(getFlightFailureState(created.id)).toBeNull();

    // Now user B starts an in-flight quick check and session switches to user C -> aborts in-flight create
    await act(async () => {
      await testRouter.navigate({ to: "/quick-check" });
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });
    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));
    await waitFor(() => {
      expect(createSignals).toHaveLength(2);
      expect(quickCheckSubmit.getState().status).toBe("pending");
    });

    activeMe = {
      ...makeMe(),
      user_id: "00000000-0000-4000-8000-000000000003",
      email: "pilot-c@example.test",
      settings: {
        ...makeMe().settings,
        display_name: "Pilot C",
      },
    };
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ME_QUERY_KEY });
    });
    expect(createSignals[1]?.aborted).toBe(true);
    expect(quickCheckSubmit.getState().status).toBe("idle");

    // Now user C starts an in-flight quick check and session becomes unauthenticated (401 -> null)
    await screen.findByText("Pilot C", { selector: "bdi" });
    await act(async () => {
      await testRouter.navigate({ to: "/quick-check" });
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Run quick check" })).toBeEnabled();
    });
    // user C gets a fresh form, without what user B entered
    await user.click(screen.getByRole("button", { name: "LZA1" }));
    await user.click(screen.getByRole("button", { name: "Run quick check" }));
    await waitFor(() => {
      expect(createSignals).toHaveLength(3);
      expect(quickCheckSubmit.getState().status).toBe("pending");
    });

    activeMe = null;
    await act(async () => {
      await queryClient.resetQueries({ queryKey: ME_QUERY_KEY });
    });

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe("/login");
    });
    expect(createSignals[2]?.aborted).toBe(true);
    expect(quickCheckSubmit.getState().status).toBe("idle");
  });

  test.each([
    ["/api/aircraft/types", "Could not load the aircraft types. Please try again."],
    ["/api/aerodromes/LZA1", "Could not load the runways of LZA1. Please try again."],
  ])("says when %s cannot be read", async (failing, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === failing) return jsonResponse({ message: "boom" }, 500);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (pathname === "/api/aerodromes/LZA1") return jsonResponse(SAMPLE_AERODROME_DETAIL);
        if (pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (pathname === "/api/aircraft/registrations") return jsonResponse(makeRegistrations());
        if (pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    renderQuickCheck();
    await userEvent.click(await screen.findByRole("button", { name: "LZA1" }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  test.each([
    [401, undefined, "No flight was created, as your session had expired."],
    [404, "aerodrome_not_found", /LZA1 is no longer in the reference data/],
    [404, "registration_not_found", /aircraft no longer exists/],
    [503, "reference_data_missing", /^No flight was created\. .*reference data/],
  ])("says why a create answered with %s %s failed", async (status, code, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "no", code }, status)),
    });

    startQuickCheckSubmit({
      targetAerodrome: "LZA1",
      etdUtc: "2026-12-26T10:00:00Z",
      etdBeforeMin: 15,
      etdAfterMin: 60,
      registrationId: null,
      queryClient: new QueryClient(),
    });

    await vi.waitFor(() => expect(quickCheckSubmit.getState().status).toBe("failed"));
    expect(quickCheckSubmit.getState().errorMessage).toMatch(message);
    expect(quickCheckSubmit.getState().errorMessage).not.toMatch(/try again/i);
  });

  test("leaves the focus on the main content when the defaults arrive after a retry", async () => {
    let isHeld = true;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (pathname === "/api/quick-check/defaults") {
          return isHeld ? new Promise<Response>(() => {}) : jsonResponse(makeDefaults());
        }
        if (pathname === "/api/aircraft/registrations") return jsonResponse(makeRegistrations());
        if (pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    renderQuickCheck();
    const retry = await screen.findByRole("button", { name: "Retry" });
    isHeld = false;

    await userEvent.click(retry);

    await waitFor(() => expect(retry).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  });

  test("says when the aircraft types shown could not be read again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = false;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === "/api/aircraft/types") {
          return fails ? jsonResponse({ message: "boom" }, 500) : jsonResponse(SAMPLE_TYPES);
        }
        if (pathname === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (pathname === "/api/aircraft/registrations") return jsonResponse(makeRegistrations());
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    const { queryClient } = renderQuickCheck();
    await screen.findByRole("button", { name: "LZA1" });

    fails = true;
    await act(() => queryClient.refetchQueries({ queryKey: ["aircraft-types"] }));

    expect(await screen.findByText("Could not update the aircraft types.")).toBeInTheDocument();
  });

  test("says when the aerodromes shown could not be read again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = false;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname === "/api/aerodromes") {
          return fails
            ? jsonResponse({ message: "boom" }, 500)
            : jsonResponse(makeAerodromes("ok"));
        }
        if (pathname === "/api/quick-check/defaults") return jsonResponse(makeDefaults());
        if (pathname === "/api/aircraft/registrations") return jsonResponse(makeRegistrations());
        if (pathname === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    const { queryClient } = renderQuickCheck();
    await screen.findByRole("button", { name: "LZA1" });

    fails = true;
    await act(() => queryClient.refetchQueries({ queryKey: ["aerodromes"] }));

    expect(await screen.findByText("Could not update the aerodromes.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "LZA1" })).toBeInTheDocument();
  });
});

describe("recent quick checks which are not there", () => {
  const list = () => screen.findByRole("region", { name: "Recent quick checks" });

  function serveFlights(flights: () => Response | Promise<Response>) {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        if (url.pathname === "/api/me") return jsonResponse(makeMe());
        if (url.pathname === "/api/flights") return flights();
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
  }

  test("show a skeleton while they load", async () => {
    serveFlights(() => new Promise<Response>(() => {}));

    renderQuickCheck();

    expect(await list()).toHaveTextContent("Loading recent quick checks...");
  });

  test("leave the focus on the main content when a retry finds none", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = true;
    serveFlights(() =>
      fails ? jsonResponse({ message: "boom" }, 400) : jsonResponse({ has_more: false, items: [] }),
    );
    renderQuickCheck();
    const retry = await within(await list()).findByRole("button", { name: "Retry" });
    fails = false;

    await userEvent.click(retry);

    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Recent quick checks" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  });

  test("load again once signed in again after the session expired", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isSignedIn = true;
    let isHeld = false;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        if (pathname === "/api/me" && isSignedIn) return jsonResponse(makeMe());
        if (pathname === "/api/flights" && isHeld) return new Promise<Response>(() => {});
        if (pathname !== "/api/me" && pathname !== "/api/flights") {
          return jsonResponse({ message: "not found" }, 404);
        }
        isSignedIn = false;
        return jsonResponse({ message: "expired" }, 401);
      }),
    });
    renderQuickCheck();
    await waitFor(async () => expect(await list()).toHaveTextContent("your session expired"));

    // signed in again in another tab, which this one notices on focus
    isHeld = true;
    isSignedIn = true;
    await act(async () => {});
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(async () =>
      expect(await list()).toHaveTextContent("Loading recent quick checks..."),
    );
    expect(await list()).not.toHaveTextContent("not available");
  });

  test("say offline without a cached list that they are not available", async () => {
    setOnline(false);
    serveFlights(() => jsonResponse(SAMPLE_FLIGHTS));

    renderQuickCheck();

    expect(await list()).toHaveTextContent("Recent quick checks are not available offline.");
  });

  test("say with an expired session that they are not available", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serveFlights(() => jsonResponse({ message: "expired" }, 401));

    renderQuickCheck();

    await waitFor(async () =>
      expect(await list()).toHaveTextContent(
        "Recent quick checks are not available, as your session expired.",
      ),
    );
    expect(within(await list()).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("an empty list of recent quick checks whose last read failed", () => {
  const list = () => screen.getByRole("region", { name: "Recent quick checks" });

  async function failOnEmptyList(failure: () => Response) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const server = { isFailing: false, isSignedIn: true };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        if (pathname === "/api/me") {
          return server.isSignedIn
            ? jsonResponse(makeMe())
            : jsonResponse({ message: "expired" }, 401);
        }
        if (pathname !== "/api/flights") return jsonResponse({ message: "not found" }, 404);
        return server.isFailing ? failure() : jsonResponse({ has_more: true, items: [] });
      }),
    });
    const view = renderQuickCheck();
    await screen.findByText("Older quick checks are not shown.");
    server.isFailing = true;
    await act(() => view.queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY }));
    await within(list()).findByRole("alert");
    return server;
  }

  const boom = () => jsonResponse({ message: "boom" }, 500);

  test("is not available offline, which one notice says", async () => {
    await failOnEmptyList(boom);

    act(() => setOnline(false));

    expect(within(list()).getByRole("status")).toHaveTextContent(
      "Recent quick checks are not available offline.",
    );
    expect(within(list()).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(list()).queryByRole("button")).not.toBeInTheDocument();
    expect(list()).not.toHaveTextContent("cached");
  });

  test("is not available with an expired session, which one notice says", async () => {
    const server = await failOnEmptyList(boom);
    server.isSignedIn = false;

    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() =>
      expect(within(list()).getByRole("status")).toHaveTextContent(
        "Recent quick checks are not available, as your session expired.",
      ),
    );
    expect(within(list()).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(list()).queryByRole("button")).not.toBeInTheDocument();
  });

  test("offers no Retry to a refused account, and says why", async () => {
    await failOnEmptyList(() =>
      jsonResponse({ message: "Forbidden", code: "account_not_allowed" }, 403),
    );

    expect(within(list()).getByRole("alert")).toHaveTextContent(
      "Could not load recent quick checks. Your account is no longer allowed to use this app. Contact the administrator.",
    );
    expect(within(list()).queryByRole("button")).not.toBeInTheDocument();
  });

  test("does not speak of cached quick checks offline when there are none", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        if (pathname === "/api/me") return jsonResponse(makeMe());
        if (pathname !== "/api/flights") return jsonResponse({ message: "not found" }, 404);
        return jsonResponse({ has_more: true, items: [] });
      }),
    });
    renderQuickCheck();
    await screen.findByText("Older quick checks are not shown.");

    act(() => setOnline(false));

    expect(within(list()).getByRole("status")).toHaveTextContent(
      /^Offline, as of .*\. Reconnect to update the list\.$/,
    );
  });
});

describe("a read of the quick check page which failed", () => {
  const reads: Record<string, () => unknown> = {
    "/api/me": () => makeMe(),
    "/api/aerodromes": () => makeAerodromes("ok"),
    "/api/aerodromes/LZA1": () => SAMPLE_AERODROME_DETAIL,
    "/api/quick-check/defaults": () => makeDefaults(),
    "/api/aircraft/registrations": () => makeRegistrations(),
    "/api/aircraft/types": () => SAMPLE_TYPES,
    "/api/flights": () => SAMPLE_FLIGHTS,
  };

  test.each([
    ["/api/aerodromes", "Could not load aerodromes. Please try again."],
    ["/api/quick-check/defaults", "Could not load quick check defaults. Please try again."],
    ["/api/aircraft/registrations", "Could not load aircraft registrations. Please try again."],
    ["/api/aerodromes/LZA1", "Could not load the runways of LZA1. Please try again."],
    ["/api/flights", "Could not load recent quick checks."],
  ])("keeps what it said while %s is read again", async (failing, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isHeld = false;
    let answer = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        const read = reads[path];
        if (path !== failing) {
          return read ? jsonResponse(read()) : jsonResponse({ message: "not found" }, 404);
        }
        if (!isHeld) {
          return jsonResponse({ message: "boom" }, 400);
        }
        return new Promise<Response>((resolve) => {
          answer = () => resolve(jsonResponse(read?.()));
        });
      }),
    });
    renderQuickCheck();
    if (failing.endsWith("/LZA1")) {
      await userEvent.click(await screen.findByRole("button", { name: "LZA1" }));
    }
    const said = await screen.findByText(message, undefined, { timeout: 3_000 });
    // of a failed runway read the title alone carries the role
    const notice =
      said.closest<HTMLElement>('[data-slot="run-notice"]') ??
      (said.closest('[role="alert"]') as HTMLElement);
    const retry = within(notice).getByRole("button");
    isHeld = true;

    await userEvent.click(retry);

    expect(await screen.findByRole("button", { name: "Retrying..." })).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    await act(async () => answer());
    await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
  });
});

describe("a read of the quick check page after the session expired", () => {
  const reads: Record<string, () => unknown> = {
    "/api/me": () => makeMe(),
    "/api/aerodromes": () => makeAerodromes("ok"),
    "/api/aerodromes/LZA1": () => SAMPLE_AERODROME_DETAIL,
    "/api/quick-check/defaults": () => makeDefaults(),
    "/api/aircraft/registrations": () => makeRegistrations(),
    "/api/aircraft/types": () => SAMPLE_TYPES,
    "/api/flights": () => SAMPLE_FLIGHTS,
  };

  test("says nothing beside the aerodromes while a new session reads them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isSignedIn = true;
    let isExpired = false;
    let isHeld = false;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        if (pathname === "/api/me" && !isSignedIn) {
          return jsonResponse({ message: "expired" }, 401);
        }
        if (pathname === "/api/aerodromes" && isHeld) return new Promise<Response>(() => {});
        if (pathname === "/api/aerodromes" && isExpired) {
          isSignedIn = false;
          return jsonResponse({ message: "expired" }, 401);
        }
        return jsonResponse(reads[pathname]?.());
      }),
    });
    const { queryClient } = renderQuickCheck();
    await screen.findByRole("list", { name: "Reference aerodromes" });
    isExpired = true;
    await act(() => queryClient.invalidateQueries({ queryKey: ["aerodromes"] }));
    const message = "Could not update the aerodromes.";
    await screen.findByText(message);

    // signed in again in another tab, which this one notices on focus
    isHeld = true;
    isSignedIn = true;
    await act(async () => {});
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
  });

  test.each([
    ["/api/quick-check/defaults", "quick check defaults"],
    ["/api/aircraft/registrations", "aircraft registrations"],
    ["/api/aircraft/types", "the aircraft types"],
    ["/api/aerodromes", "aerodromes"],
    ["/api/aerodromes/LZA1", "the runways of LZA1"],
  ])(
    "offers no Retry for %s, and says nothing while a new session reads it",
    async (failing, what) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let isSignedIn = true;
      let answer = () => Promise.resolve(jsonResponse({ message: "boom" }, 400));
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async (input: RequestInfo | URL) => {
          const { pathname } = new URL((input as Request).url);
          if (pathname === "/api/me" && !isSignedIn) {
            return jsonResponse({ message: "expired" }, 401);
          }
          return pathname === failing ? answer() : jsonResponse(reads[pathname]?.());
        }),
      });
      renderQuickCheck();
      // the page is complete, so that nothing replaces the button under the click
      await screen.findByText("Quick check: LZA1");
      if (failing === "/api/aerodromes/LZA1") {
        await userEvent.click(await screen.findByRole("button", { name: "LZA1" }));
      }
      const retry = await screen.findByRole("button", { name: "Retry" });
      answer = () => {
        isSignedIn = false;
        return Promise.resolve(jsonResponse({ message: "expired" }, 401));
      };
      await userEvent.click(retry);
      await screen.findByText(`Could not load ${what}, as your session expired.`);
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();

      // signed in again in another tab, which this one notices on focus
      answer = () => new Promise<Response>(() => {});
      isSignedIn = true;
      await act(async () => {});
      act(() => void window.dispatchEvent(new Event("focus")));

      await waitFor(() =>
        expect(screen.queryByText(new RegExp(`Could not load ${what}`))).not.toBeInTheDocument(),
      );
    },
  );
});

describe("the aircraft of a quick check which nothing chooses", () => {
  function serve(items: RegistrationList["items"], resolved: string | null = null) {
    const list: RegistrationList = {
      items,
      resolution_source: "none",
      preferred_inactive: false,
    };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        if (path === "/api/me") return jsonResponse(makeMe());
        if (path === "/api/aerodromes") return jsonResponse(makeAerodromes("ok"));
        if (path === "/api/quick-check/defaults") {
          return jsonResponse(makeDefaults({ resolved_registration_id: resolved }));
        }
        if (path === "/api/aircraft/registrations") return jsonResponse(list);
        if (path === "/api/aircraft/types") return jsonResponse(SAMPLE_TYPES);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
  }
  const NONE = /No active aircraft, so no aircraft limits are checked/;
  const chip = (name: RegExp) => screen.findByRole("button", { name, pressed: true });

  test("is the only active one", async () => {
    const [first, second] = makeRegistrations().items;
    serve([first, { ...second, active: false }]);

    renderQuickCheck();

    expect(await chip(/ZZ-TST1/)).toBeInTheDocument();
    expect(screen.queryByText(NONE)).not.toBeInTheDocument();
  });

  test("is none when the chosen one is not in the list", async () => {
    const [first] = makeRegistrations().items;
    serve([first], "00000000-0000-4000-8000-000000000099");

    renderQuickCheck();

    expect(await screen.findByRole("button", { name: /ZZ-TST1/ })).toBeInTheDocument();
    expect(await chip(/No aircraft/)).toBeInTheDocument();
  });

  test("is not taken from a list which is being read again", async () => {
    const [first] = makeRegistrations().items;
    serve(makeRegistrations().items);
    const answer = client.getConfig().fetch as typeof fetch;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    client.setConfig({
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        if (new URL((input as Request).url).pathname === "/api/aircraft/registrations") {
          await held;
        }
        return answer(input);
      }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["registrations"], {
      items: [first],
      resolution_source: "none",
      preferred_inactive: false,
    });

    renderQuickCheck(queryClient);
    await screen.findByRole("button", { name: /ZZ-TST1/ });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    await act(async () => release());

    expect(await screen.findByRole("button", { name: /ZZ-TST2/ })).toBeInTheDocument();
    expect(await chip(/No aircraft/)).toBeInTheDocument();
  });

  test("is none of several", async () => {
    serve(makeRegistrations().items);

    renderQuickCheck();

    expect(await screen.findByRole("button", { name: /ZZ-TST2/ })).toBeInTheDocument();
    expect(await chip(/No aircraft/)).toBeInTheDocument();
  });

  test("is said to be missing when there is none", async () => {
    serve([]);

    renderQuickCheck();

    expect(await screen.findByText(NONE)).toHaveTextContent(
      "No active aircraft, so no aircraft limits are checked. Add one in Aircraft & Profiles.",
    );
    expect(screen.getByRole("link", { name: "Add one in Aircraft & Profiles" })).toHaveAttribute(
      "href",
      "/profiles",
    );
  });
});
