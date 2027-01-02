import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { FlightDetail, FlightList, MeResponse } from "@/api";
import { client } from "@/api/client.gen";
import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { AuthProvider } from "@/lib/auth";
import { resetBriefingTrustStore } from "@/lib/briefing-trust";
import { createQueryClient } from "@/lib/query";
import { FLIGHTS_QUERY_KEY, flightDetailQueryKey } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { serveServerTime } from "@/test/clock";
import { setOnline } from "@/test/online";
import { makeRouteFinding, makeRouteFlight, makeRouteSnapshot } from "@/test/route";
import { makeRun } from "@/test/runs";

const TEST_ME: MeResponse = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "home-csrf-token",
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
    time_display: "utc",
    theme: "system",
    official_briefing_url: "https://briefing.example.org",
  },
  has_unverified_aircraft: false,
  default_seed_edition: "2026-12-01-test",
  default_seed_valid_from: "2026-12-01",
  default_seed_valid_to: "2999-12-31",
  default_seed_status: "ok",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderHome(seedCache?: (queryClient: QueryClient) => void) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  seedCache?.(queryClient);

  const testRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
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

afterEach(() => {
  vi.useRealTimers();
  setOnline(true);
  resetBriefingTrustStore();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

describe("HomePage", () => {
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
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights")
          return jsonResponse({ has_more: false, items: [expired, running] });
        await new Promise<void>((resolve) => {
          answerStatus = resolve;
        });
        return jsonResponse({ message: "unauthorized" }, 401);
      }),
    });

    renderHome();
    const row = await screen.findByRole("link", { name: /Expired GREEN/ });
    expect(row).toHaveTextContent("Refresh needed");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500);
      answerStatus();
    });

    // the expired session ends the GREEN as much as the passed end did
    await waitFor(() => expect(row).toHaveTextContent("was GREEN"));
    expect(row).toHaveTextContent("Refresh needed");
  });

  test("renders recent flights grouped by date with inset rails, compact split chip, and plain ETD HHMMZ when unbriefed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));

    const flights: FlightList = {
      has_more: false,
      items: [
        {
          id: "00000000-0000-4000-8000-000000000701",
          title: "Quick check: LZA1",
          target_aerodrome: "LZA1",
          etd_utc: "2026-12-26T10:00:00Z",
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
          has_exceeds_red: true,
          checked_in_time: false,
        },
        {
          id: "00000000-0000-4000-8000-000000000702",
          title: "Quick check: LZA2",
          target_aerodrome: "LZA2",
          etd_utc: "2026-12-27T08:30:00Z",
          registration: null,
          keep: false,
          briefing_job: null,
          refreshing: false,
          refresh_failed: false,
          refresh_failure: null,
          changed_profiles: [],
          briefing_sequence: 1,
          version_floor: 0,
          created_at: "2026-12-26T09:10:00Z",
          updated_at: "2026-12-26T09:10:00Z",
          latest_snapshot_id: null,
          has_exceeds_red: false,
          checked_in_time: false,
        },
      ],
    };

    const cachedDetail: FlightDetail = {
      id: "00000000-0000-4000-8000-000000000701",
      title: "Quick check: LZA1",
      target_aerodrome: "LZA1",
      etd_utc: "2026-12-26T10:00:00Z",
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
      change_since_mark: [],
      latest_snapshot: {
        id: "00000000-0000-4000-8000-000000000801",
        created_at: "2026-12-26T09:00:00Z",
        trigger: "create",
        checked_in_time: false,
        overall: { rating: "amber" },
        auto_direction: { rating: "amber" },
        inputs_status: {
          degraded_checks: 0,
          missing_inputs: [],
          later_phase_count: 6,
          summary: "",
        },
        oldest_input_at: "2026-12-26T08:55:00Z",
        inputs: [],
        findings: [
          {
            id: "f-xw",
            kind: "check",
            check_code: "crosswind",
            subject: "LZA1",
            subject_role: "quick_check",
            rating: "purple",
            sub_type: "judgement",
            exceeds_red: true,
            reason: "Gust exceeds RED",
            input_ids: [],
          },
        ],
        not_checked: [],
        references: [],
        sources: [],
      },
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") return jsonResponse(flights);
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container } = renderHome((qc) => {
      qc.setQueryData(flightDetailQueryKey("00000000-0000-4000-8000-000000000701"), cachedDetail);
    });

    await waitFor(() => {
      expect(screen.getByText("Quick check: LZA1")).toBeInTheDocument();
    });

    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getByText("Upcoming")).toBeInTheDocument();
    expect(screen.getByText(/26 Dec 1000Z · ZZ-TST1/)).toBeInTheDocument();
    expect(screen.getByText(/27 Dec 0830Z/)).toBeInTheDocument();
    expect(container.querySelector('.rating-rail[data-rating="amber"]')).not.toBeNull();
    const splitChip = container.querySelector(
      '[data-slot="direction-chip"][data-split="judgement"]',
    );
    expect(splitChip).toHaveAttribute("aria-label", "AMBER, judgement needed, exceeds RED limit");
    expect(splitChip).toHaveTextContent("▲ AMBER");
    expect(splitChip?.querySelector("svg")).not.toBeNull();
    expect(container.textContent).not.toContain("\u26a0");
    expect(container.textContent).not.toContain("\u2502");

    const unbriefedRow = screen.getByRole("link", { name: /Quick check: LZA2/ });
    expect(unbriefedRow).toHaveTextContent("ETD 0830Z");
    expect(unbriefedRow.querySelector('[data-slot="rating-chip"]')).toBeNull();
    expect(unbriefedRow.querySelector('[data-slot="direction-chip"]')).toBeNull();
    expect(unbriefedRow.querySelector(".rating-rail")).toBeNull();
  });

  test("renders empty state with Run your first quick check CTA", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderHome();

    await waitFor(() => {
      expect(screen.getByText("No flights or quick checks yet")).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Run your first quick check" })).toHaveAttribute(
      "href",
      "/quick-check",
    );
  });

  test("shows unavailable state with the official briefing link, Not checked and advisory notice, without a Retry, when offline without cache", async () => {
    setOnline(false);

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        throw new TypeError("Failed to fetch");
      }),
    });

    renderHome();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.queryByText("Loading flights...")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Official briefing" })).toHaveAttribute(
      "href",
      "https://briefing.example.org",
    );
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });

  test("keeps fresh cached GREEN flights offline with Offline as of banner, degrades once stale or on online refetch failure, and keeps banner while retrying", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    let failFlights = false;
    let holdRetry = false;
    let resolveRetry: ((res: Response) => void) | null = null;

    const greenFlights: FlightList = {
      has_more: false,
      items: [
        {
          id: "00000000-0000-4000-8000-000000000701",
          title: "Quick check: LZA1",
          target_aerodrome: "LZA1",
          etd_utc: "2026-12-26T10:00:00Z",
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
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          if (holdRetry) {
            return await new Promise<Response>((resolve) => {
              resolveRetry = resolve;
            });
          }
          if (failFlights) {
            return jsonResponse({ message: "flights backend down" }, 500);
          }
          return jsonResponse(greenFlights);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container, queryClient } = renderHome();

    await waitFor(() => {
      expect(screen.getByText("● GREEN")).toBeInTheDocument();
    });

    // offline alone keeps fresh GREEN and shows Offline, as of <time>
    act(() => {
      setOnline(false);
    });

    expect(screen.getByText(/Offline, as of 0915Z/i)).toBeInTheDocument();
    expect(screen.getByText("● GREEN")).toBeInTheDocument();
    expect(container.querySelectorAll('[data-rating="green"]').length).toBeGreaterThan(0);

    // background refetch failing solely due to being offline counts as offline, not online failure
    failFlights = false;
    await act(async () => {
      const prevFetch = client.getConfig().fetch;
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async () => {
          throw new TypeError("Failed to fetch");
        }),
      });
      await queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY });
      client.setConfig({ baseUrl: window.location.origin, fetch: prevFetch });
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("● GREEN")).toBeInTheDocument();

    // coming back online + online refetch failure degrades GREEN to PURPLE stale
    act(() => {
      setOnline(true);
    });
    failFlights = true;
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY });
    });

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(/could not load your flights/i);
      expect(alert).toHaveTextContent('cached GREEN ratings read "was GREEN".');
      expect(alert).not.toHaveTextContent(/flights backend down/i);
      expect(alert).toHaveTextContent(/Retry/);
    });
    expect(screen.getByText("Quick check: LZA1")).toBeInTheDocument();
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
    expect(screen.getByText("was GREEN")).toBeInTheDocument();

    // Retry while in-flight keeps banner and degraded state
    holdRetry = true;
    failFlights = false;
    act(() => {
      screen.getByRole("button", { name: "Retry" }).click();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Retrying..." })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);

    holdRetry = false;
    act(() => {
      resolveRetry?.(jsonResponse(greenFlights));
    });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByText("● GREEN")).toBeInTheDocument();
    });
  });

  test("shows plain-language error banner without raw server text on 500 and logs detail via console.error", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          return jsonResponse({ message: "upstream exploded" }, 500);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderHome();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/could not load your flights/i);
    expect(document.body.textContent).not.toContain("upstream exploded");
    expect(errorSpy).toHaveBeenCalled();
  });

  test("aborts list Retry immediately when going offline mid-request and shows one single offline banner", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    let mode: "ok" | "fail" | "hang" = "ok";
    let retryAborted = false;

    const greenFlights: FlightList = {
      has_more: false,
      items: [
        {
          id: "00000000-0000-4000-8000-000000000701",
          title: "Quick check: LZA1",
          target_aerodrome: "LZA1",
          etd_utc: "2026-12-26T10:00:00Z",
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
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          if (mode === "ok") return jsonResponse(greenFlights);
          if (mode === "fail") return jsonResponse({ message: "upstream exploded" }, 500);
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              retryAborted = true;
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container, queryClient } = renderHome();

    await waitFor(() => {
      expect(screen.getByText("● GREEN")).toBeInTheDocument();
    });

    mode = "fail";
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY });
    });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });

    mode = "hang";
    act(() => {
      screen.getByRole("button", { name: "Retry" }).click();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Retrying..." })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });

    act(() => {
      setOnline(false);
    });

    await waitFor(() => {
      expect(retryAborted).toBe(true);
      expect(screen.queryByRole("button", { name: "Retrying..." })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Offline, as of 0915Z/i);
    expect(screen.getByRole("status")).toHaveTextContent(
      'The last load of the list failed, so cached GREEN ratings read "was GREEN" until you reconnect.',
    );
    expect(container.querySelectorAll('[data-rating="green"]')).toHaveLength(0);
  });

  test("silently retries once after 500ms on a transient 500 and shows flights without an error alert", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let flightsCalls = 0;

    const flights: FlightList = {
      has_more: false,
      items: [
        {
          id: "00000000-0000-4000-8000-000000000701",
          title: "Quick check: LZA1",
          target_aerodrome: "LZA1",
          etd_utc: "2026-12-26T10:00:00Z",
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
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          flightsCalls += 1;
          if (flightsCalls === 1) {
            return jsonResponse({ message: "transient blip" }, 500);
          }
          return jsonResponse(flights);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createQueryClient();
    const testRouter = createRouter({
      routeTree: router.routeTree,
      history: createMemoryHistory({ initialEntries: ["/"] }),
      defaultNotFoundComponent: NotFoundPage,
    });

    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <RouterProvider router={testRouter} />
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(flightsCalls).toBe(1);
    expect(screen.getByRole("status")).toHaveTextContent("Loading flights...");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(flightsCalls).toBe(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Quick check: LZA1")).toBeInTheDocument();
    expect(screen.getByText("● GREEN")).toBeInTheDocument();
    expect(errorSpy).toHaveBeenCalled();
  });

  test("shows error alert after 500ms retry on persistent 500 with visible Loading flights status during wait", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let flightsCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          flightsCalls += 1;
          return jsonResponse({ message: "server error" }, 500);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createQueryClient();
    const testRouter = createRouter({
      routeTree: router.routeTree,
      history: createMemoryHistory({ initialEntries: ["/"] }),
      defaultNotFoundComponent: NotFoundPage,
    });

    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <RouterProvider router={testRouter} />
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(flightsCalls).toBe(1);
    const loadingText = screen.getByText("Loading flights...");
    expect(screen.getByRole("status")).toContainElement(loadingText);
    expect(loadingText).not.toHaveClass("sr-only");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(flightsCalls).toBe(2);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/could not load your flights/i);
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(errorSpy).toHaveBeenCalled();
  });

  test("does not retry flights load when offline or on 4xx errors", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let flightsCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          flightsCalls += 1;
          return jsonResponse({ message: "forbidden" }, 403);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createQueryClient();
    const testRouter = createRouter({
      routeTree: router.routeTree,
      history: createMemoryHistory({ initialEntries: ["/"] }),
      defaultNotFoundComponent: NotFoundPage,
    });

    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <RouterProvider router={testRouter} />
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(flightsCalls).toBe(1);
    expect(screen.getByRole("alert")).toHaveTextContent(/could not load your flights/i);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(flightsCalls).toBe(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  test("performs zero retries when offline on initial load", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    setOnline(false);
    let flightsCalls = 0;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          flightsCalls += 1;
          throw new TypeError("Failed to fetch");
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createQueryClient();
    const testRouter = createRouter({
      routeTree: router.routeTree,
      history: createMemoryHistory({ initialEntries: ["/"] }),
      defaultNotFoundComponent: NotFoundPage,
    });

    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <RouterProvider router={testRouter} />
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/offline/i);
    expect(screen.queryByText("Loading flights...")).not.toBeInTheDocument();
    const callsAfterInitial = flightsCalls;
    expect(callsAfterInitial).toBeLessThanOrEqual(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(flightsCalls).toBe(callsAfterInitial);
  });

  test("shows visible role=status waiting copy during a slow pending flights request without a silent 7s skeleton period", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          return await new Promise<Response>((_, reject) => {
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderHome();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    const status = screen.getByRole("status");
    const loadingText = screen.getByText("Loading flights...");
    expect(status).toContainElement(loadingText);
    expect(loadingText).not.toHaveClass("sr-only");

    // Before 7s elapses, slow-wait notice appears
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getByRole("status")).toHaveTextContent(/still loading flights/i);
  });
});

describe("what the list says", () => {
  const flight = (rating: "green" | "amber"): FlightList["items"][number] => ({
    id: "00000000-0000-4000-8000-000000000701",
    title: "Listed flight",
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
    created_at: "2026-12-26T09:00:00Z",
    updated_at: "2026-12-26T09:00:00Z",
    latest_snapshot_id: "00000000-0000-4000-8000-000000000801",
    latest_snapshot_created_at: "2026-12-26T09:00:00Z",
    auto_direction: { rating },
    oldest_input_at: "2026-12-26T09:00:00Z",
    earliest_stale_at: "2026-12-26T09:10:00Z",
    has_exceeds_red: false,
    checked_in_time: false,
  });

  async function open(list: FlightList) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        return jsonResponse(url.pathname === "/api/me" ? TEST_ME : list);
      }),
    });
    renderHome();
    return screen.findByRole("link", { name: /Listed flight/ });
  }

  test("tells when older flights are not shown", async () => {
    await open({ has_more: true, items: [flight("amber")] });

    expect(screen.getByText("Older flights and quick checks are not shown.")).toBeInTheDocument();
  });

  test("shows departure and destination of a route, and no registration", async () => {
    const route = {
      ...flight("amber"),
      departure: { icao: "LZA1", lat: 48, lon: 17 },
      destination: { name: "Meadow", lat: 48.2, lon: 17 },
      registration: "ZZ-TST1",
    };

    const row = await open({ has_more: false, items: [route] });

    expect(row).toHaveTextContent("LZA1 → Meadow · 26 Dec");
    expect(row).not.toHaveTextContent("ZZ-TST1");
  });

  test("asks for a refresh of an expired rating of any color", async () => {
    const row = await open({ has_more: false, items: [flight("amber")] });

    expect(row).toHaveTextContent("Refresh needed");
    expect(screen.queryByText(/are not shown/)).toBeNull();
  });
});

describe("a row of a cached route briefing", () => {
  test("is not GREEN when an aerodrome has no GREEN check of its own", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    const flight = makeRouteFlight({
      latest_snapshot: makeRouteSnapshot({
        findings: [makeRouteFinding("departure", "LZA1"), makeRouteFinding("alternate", "LZC3")],
      }),
    });
    const summary = {
      ...flight,
      latest_snapshot_id: flight.latest_snapshot?.id,
      latest_snapshot: undefined,
      auto_direction: { rating: "green" },
      earliest_stale_at: "2026-12-26T12:00:00Z",
    };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") return jsonResponse(TEST_ME);
        if (url.pathname === "/api/flights") {
          return jsonResponse({ has_more: false, items: [summary] });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container } = renderHome((qc) => {
      qc.setQueryData(flightDetailQueryKey(flight.id), flight);
    });

    await screen.findByText(flight.title ?? "");
    expect(container.querySelector('[data-rating="purple"]')).not.toBeNull();
    expect(container.querySelector('[data-rating="green"]')).toBeNull();
  });
});

describe("what Home says without flights", () => {
  const EMPTY = "No flights or quick checks yet";

  function serveFlights(flights: () => Response | Promise<Response>) {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        return url.pathname === "/api/me" ? jsonResponse(TEST_ME) : flights();
      }),
    });
  }

  const emptyList = () => jsonResponse({ has_more: false, items: [] });

  test("shows the offline notice above an empty list from the cache", async () => {
    serveFlights(emptyList);
    renderHome();
    await screen.findByText(EMPTY);

    act(() => setOnline(false));

    expect(screen.getByRole("status")).toHaveTextContent("Offline, as of");
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });

  test("does not say that there is nothing when the last read failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = false;
    serveFlights(() => (fails ? jsonResponse({ message: "boom" }, 400) : emptyList()));
    const { queryClient } = renderHome();
    await screen.findByText(EMPTY);

    fails = true;
    await act(() => queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your flights.");
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
    act(() => setOnline(false));
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });

  test("says offline alone once a read of the empty list from the cache failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = false;
    serveFlights(() => (fails ? jsonResponse({ message: "boom" }, 500) : emptyList()));
    const { queryClient } = renderHome();
    await screen.findByText(EMPTY);
    fails = true;
    await act(() => queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY }));
    await screen.findByRole("alert");

    act(() => setOnline(false));

    expect(screen.getByRole("status")).toHaveTextContent(
      "Offline. Reconnect to load your flights.",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByText(/cached/)).not.toBeInTheDocument();
  });

  test("does not speak of cached flights offline when there are none", async () => {
    serveFlights(emptyList);
    renderHome();
    await screen.findByText(EMPTY);

    act(() => setOnline(false));

    expect(screen.getByRole("status")).toHaveTextContent(
      /^Offline, as of .*\. Reconnect to update the list\.$/,
    );
  });

  test("offers no Retry to a refused account beside the list, and says why", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = false;
    serveFlights(() =>
      fails
        ? jsonResponse({ message: "Forbidden", code: "account_not_allowed" }, 403)
        : emptyList(),
    );
    const { queryClient } = renderHome();
    await screen.findByText(EMPTY);

    fails = true;
    await act(() => queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load your flights. Your account is no longer allowed to use this app. Contact the administrator.",
    );
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  test("says why an empty list from the cache is unconfirmed once the session has expired", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = false;
    serveFlights(() => (fails ? jsonResponse({ message: "expired" }, 401) : emptyList()));
    const { queryClient } = renderHome();
    await screen.findByText(EMPTY);

    fails = true;
    await act(() => queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Could not load your flights, as your session expired.",
    );
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });

  test("keeps the message and the focus while a failed first load is tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let answer: ((response: Response) => void) | null = null;
    let isHeld = false;
    serveFlights(() =>
      isHeld
        ? new Promise<Response>((resolve) => {
            answer = resolve;
          })
        : jsonResponse({ message: "boom" }, 400),
    );
    renderHome();
    const retry = await screen.findByRole("button", { name: "Retry" });
    isHeld = true;

    retry.focus();
    act(() => retry.click());

    const retrying = await screen.findByRole("button", { name: "Retrying..." });
    expect(retrying).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load your flights.");
    expect(document.activeElement).not.toBe(document.body);
    await act(async () => answer?.(emptyList()));
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
  });

  test.each([
    ["without a list", false],
    ["with an empty list from the cache", true],
  ])("loads again once signed in again after the session expired, %s", async (_case, hasCache) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let flights = hasCache ? "empty" : "expired";
    let isSignedIn = true;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const isMe = new URL((input as Request).url).pathname === "/api/me";
        if (isMe && isSignedIn) return jsonResponse(TEST_ME);
        if (!isMe && flights === "hang") return new Promise<Response>(() => {});
        if (!isMe && flights === "empty") return emptyList();
        isSignedIn = false;
        return jsonResponse({ message: "expired" }, 401);
      }),
    });
    const { queryClient } = renderHome();
    if (hasCache) {
      await screen.findByText(EMPTY);
      flights = "expired";
      await act(() => queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY }));
    }
    await screen.findByRole("button", { name: "Sign in" });
    await screen.findAllByText("Could not load your flights, as your session expired.");

    // signed in again in another tab, which this one notices on focus
    flights = "hang";
    isSignedIn = true;
    await act(async () => {});
    act(() => void window.dispatchEvent(new Event("focus")));

    expect(await screen.findByText("Loading flights...")).toBeInTheDocument();
    expect(screen.queryByText(/your session expired/i)).not.toBeInTheDocument();
  });

  test("offers no Retry after the session has expired", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serveFlights(() => jsonResponse({ message: "expired" }, 401));

    renderHome();

    expect(
      await screen.findByText("Could not load your flights, as your session expired.", {
        selector: "span",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Please try again/)).not.toBeInTheDocument();
  });

  test("offers no Retry offline, where asking is not possible", async () => {
    setOnline(false);
    serveFlights(emptyList);

    renderHome();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Offline. Reconnect to load your flights.",
    );
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

describe("the reference seed on Home", () => {
  test("warns of the seed end on a page left open across UTC midnight", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // the device clock runs a day behind the server
    vi.setSystemTime(new Date("2027-01-11T23:59:45Z"));
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/me") {
          return jsonResponse({
            ...TEST_ME,
            default_seed_valid_from: "2026-12-25",
            default_seed_valid_to: "2027-01-20",
          });
        }
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    serveServerTime("2027-01-12T23:59:45Z");

    renderHome();

    const seed = await screen.findByRole("region", { name: "Reference data" });
    await within(seed).findByText("2026-12-25 to 2027-01-20 UTC");
    expect(seed).not.toHaveTextContent("Ends");

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(within(seed).getByText("Ends in 7 days")).toBeInTheDocument();
    expect(
      within(seed).getByText(
        "Flights after 2027-01-20 are rated incomplete until the data is renewed.",
      ),
    ).toBeInTheDocument();

    vi.setSystemTime(new Date("2027-01-20T23:59:45Z"));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(within(seed).getByText("Expired")).toBeInTheDocument();
    expect(seed).not.toHaveTextContent("Ends");
    expect(seed).not.toHaveTextContent("rated incomplete");
  });
});

describe("HomePage with expired and past flights", () => {
  function makeItem(
    overrides: Partial<FlightList["items"][number]> = {},
  ): FlightList["items"][number] {
    const now = "2026-12-26T09:00:00Z";
    return {
      id: "00000000-0000-4000-8000-000000000701",
      title: "Row under test",
      target_aerodrome: "LZA1",
      etd_utc: "2026-12-26T11:00:00Z",
      etd_after_min: 60,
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
      earliest_stale_at: "2026-12-26T10:20:00Z",
      checked_in_time: true,
      has_exceeds_red: false,
      ...overrides,
    };
  }

  async function renderRow(
    now: string,
    item: FlightList["items"][number],
    me: MeResponse = TEST_ME,
  ) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(now));
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        new URL((input as Request).url).pathname === "/api/me"
          ? jsonResponse(me)
          : jsonResponse({ has_more: false, items: [item] }),
      ),
    });
    renderHome();
    return screen.findByRole("link", { name: /Row under test/ });
  }

  const chip = (row: HTMLElement) => row.querySelector('[data-slot$="chip"]');

  test.each([
    ["green", undefined, "● GREEN"],
    ["red", undefined, "■ RED"],
    ["purple", "judgement", "◆ PURPLE · judgement"],
  ] as const)("marks an expired %s rating", async (rating, subType, text) => {
    const row = await renderRow(
      "2026-12-26T10:25:00Z",
      makeItem({ auto_direction: { rating, sub_type: subType } }),
    );

    expect(chip(row)).toHaveTextContent(text);
    expect(chip(row)).toHaveAttribute("data-expired", "true");
    expect(row).toHaveTextContent("Expired 1020Z");
  });

  test("asks for a refresh where the briefing was made too early", async () => {
    const row = await renderRow("2026-12-26T10:25:00Z", makeItem({ checked_in_time: false }));

    expect(chip(row)).toHaveTextContent("was GREEN");
    expect(row).toHaveTextContent("Refresh needed");
    expect(row).not.toHaveTextContent("Expired");
  });

  test.each([
    ["green", "was GREEN"],
    ["amber", "▲ AMBER"],
  ] as const)("takes no weather deadline of a %s rating as one", async (rating, text) => {
    const row = await renderRow(
      "2026-12-26T10:25:00Z",
      makeItem({ auto_direction: { rating }, earliest_stale_at: null }),
    );

    expect(chip(row)).toHaveTextContent(text);
    expect(chip(row)).not.toHaveAttribute("data-expired");
    expect(row).not.toHaveTextContent("Expired");
  });

  test("asks for a refresh where only the list says checked in time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-26T10:25:00Z"));
    const item = makeItem({
      auto_direction: { rating: "amber" },
      latest_snapshot_id: "00000000-0000-4000-8000-000000000801",
    });
    const cached = makeRouteFlight({
      latest_snapshot: makeRouteSnapshot({
        checked_in_time: false,
        auto_direction: { rating: "amber" },
        findings: [
          makeRouteFinding("departure", "LZA1", {
            rating: "amber",
            stale_at: "2026-12-26T10:20:00Z",
          }),
        ],
      }),
    });
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        new URL((input as Request).url).pathname === "/api/me"
          ? jsonResponse(TEST_ME)
          : jsonResponse({ has_more: false, items: [item] }),
      ),
    });
    renderHome((qc) => {
      qc.setQueryData(flightDetailQueryKey(item.id), {
        ...cached,
        id: item.id,
        latest_snapshot: { ...cached.latest_snapshot, id: item.latest_snapshot_id },
      });
    });
    const row = await screen.findByRole("link", { name: /Row under test/ });

    expect(row).toHaveTextContent("Refresh needed");
    expect(row).not.toHaveTextContent("Expired");
  });

  test("shows a flight as past exactly when its window ends", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T12:00:00Z"));
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        new URL((input as Request).url).pathname === "/api/me"
          ? jsonResponse(TEST_ME)
          : jsonResponse({ has_more: false, items: [makeItem()] }),
      ),
    });
    renderHome();
    const row = await screen.findByRole("link", { name: /Row under test/ });

    expect(row).toHaveTextContent("Past · was GREEN");
  });

  test.each([undefined, "not-a-timestamp"])(
    "asks for a refresh where the end of the data is unknown: %s",
    async (end) => {
      const row = await renderRow(
        "2026-12-26T09:10:00Z",
        makeItem({ auto_direction: { rating: "amber" }, earliest_stale_at: end }),
      );

      expect(row).toHaveTextContent("Refresh needed");
      expect(row).not.toHaveTextContent("Expired");
    },
  );

  test("shows the row as before one minute before the window ends", async () => {
    const row = await renderRow("2026-12-26T11:59:00Z", makeItem());

    expect(row).not.toHaveTextContent("Past");
    expect(row).toHaveTextContent("Expired 1020Z");
  });

  test.each([
    [{}, "Past · was GREEN"],
    [{ auto_direction: { rating: "amber" } }, "Past · was AMBER"],
    [{ auto_direction: { rating: "red" }, refresh_failed: true }, "Past · was RED"],
    [{ checked_in_time: false }, "Past · checked early"],
    [{ changed_profiles: ["personal_minima"] }, "Past"],
    [{ auto_direction: { rating: "unknown" } }, "Past"],
  ] as const)("shows a flight past its window: %o", async (overrides, text) => {
    const row = await renderRow(
      "2026-12-26T12:01:00Z",
      makeItem(overrides as Partial<FlightList["items"][number]>),
    );

    expect(row.querySelector('[data-slot="past-label"]')?.textContent).toBe(text);
    expect(chip(row)).toBeNull();
    expect(document.querySelector(".rating-rail")).toBeNull();
    expect(row).not.toHaveTextContent(/Expired|Refresh|changed/);
    expect(row).toHaveTextContent("26 Dec 1100Z");
  });

  test("takes the inherited window, also over midnight", async () => {
    const me = { ...TEST_ME, settings: { ...TEST_ME.settings, etd_after_min_default: 120 } };
    const item = makeItem({ etd_utc: "2026-12-26T23:00:00Z", etd_after_min: null });

    const before = await renderRow("2026-12-27T00:59:00Z", item, me);
    expect(before).not.toHaveTextContent("Past");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });

    expect(before).toHaveTextContent("Past · was GREEN");
  });
});

test("reads 200 flights", async () => {
  const urls: string[] = [];
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL((input as Request).url);
      urls.push(url.pathname + url.search);
      return jsonResponse(url.pathname === "/api/me" ? TEST_ME : { has_more: false, items: [] });
    }),
  });

  renderHome();

  await waitFor(() => expect(urls).toContain("/api/flights?limit=200"));
});
