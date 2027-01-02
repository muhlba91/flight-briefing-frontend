import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { ChangedProfile, FlightDetail, FlightSummary } from "@/api";
import { client } from "@/api/client.gen";
import { Toaster, toast } from "@/components/ui/toast";
import { AuthProvider } from "@/lib/auth";
import { nextReadNumber, readAfterProfileSave, receiveFlightList } from "@/lib/briefing-runs";
import {
  clearFlightFailure,
  getFlightFailureState,
  recordFlightOnlineFailure,
  recordListOnlineFailure,
} from "@/lib/briefing-trust";
import * as connection from "@/lib/online";
import { FLIGHTS_QUERY_KEY, flightDetailQueryKey } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";
import { accepted, jsonResponse, makeRun, statusResponse } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const MINIMA: ChangedProfile[] = ["personal_minima"];
const HINT = "Your personal minima changed after this briefing.";
const ASK = "Refresh to rate it again.";
// longer than the first poll delay
const POLL_WAIT = { timeout: 3_000 };

function greenFlight(overrides?: Partial<FlightDetail>): FlightDetail {
  return {
    id: FLIGHT_ID,
    title: "Quick check: LZA1",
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
    created_at: "2026-12-26T09:05:00Z",
    updated_at: "2026-12-26T09:05:00Z",
    change_since_mark: [],
    latest_snapshot: {
      id: "00000000-0000-4000-8000-000000000801",
      created_at: "2026-12-26T09:05:00Z",
      trigger: "create",
      checked_in_time: false,
      overall: { rating: "green" },
      auto_direction: { rating: "green" },
      inputs_status: { degraded_checks: 0, missing_inputs: [], later_phase_count: 0, summary: "" },
      oldest_input_at: "2026-12-26T09:00:00Z",
      inputs: [],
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
          stale_at: "2026-12-26T11:00:00Z",
          input_ids: [],
        },
      ],
      not_checked: [],
      references: [],
      sources: [],
    },
    ...overrides,
  };
}

function summary({ latest_snapshot: snapshot, ...flight }: FlightDetail): FlightSummary {
  const { change_since_mark: _changes, ...rest } = flight;
  return {
    ...rest,
    latest_snapshot_id: snapshot?.id ?? null,
    latest_snapshot_created_at: snapshot?.created_at ?? null,
    overall: snapshot?.overall,
    auto_direction: snapshot?.auto_direction,
    oldest_input_at: snapshot?.oldest_input_at ?? null,
    earliest_stale_at: null,
    has_exceeds_red: false,
    checked_in_time: false,
  };
}

function serve(initial: FlightDetail, greenEndsAt: string | null = null) {
  const server = {
    flight: initial,
    job: makeRun("running"),
    // set to keep the reads of flights pending
    hold: null as Promise<void> | null,
  };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      if (!navigator.onLine) {
        throw new TypeError("Failed to fetch");
      }
      const req = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(req.url, window.location.origin);
      if (pathname === "/api/me") {
        return jsonResponse({
          user_id: "00000000-0000-4000-8000-000000000001",
          email: "pilot@example.test",
          csrf_token: "token",
          settings: { units: {}, time_display: "utc", theme: "system" },
          has_unverified_aircraft: false,
          default_seed_status: "ok",
          default_seed_valid_to: "2999-12-31",
        });
      }
      if (pathname.startsWith("/api/flights")) {
        await server.hold;
      }
      if (pathname === "/api/flights") {
        return jsonResponse({
          items: [{ ...summary(server.flight), earliest_stale_at: greenEndsAt }],
        });
      }
      if (pathname === `/api/flights/${FLIGHT_ID}`) {
        return jsonResponse(server.flight);
      }
      if (pathname === `/api/flights/${FLIGHT_ID}/refresh`) {
        server.flight = { ...server.flight, briefing_job: server.job, briefing_sequence: 2 };
        return accepted(server.flight, false, server.job);
      }
      if (pathname === `/api/flights/${FLIGHT_ID}/briefing-status`) {
        const { briefing_job: job, latest_snapshot: snapshot } = server.flight;
        return statusResponse(
          job,
          snapshot?.id ?? null,
          `"${server.flight.briefing_sequence}"`,
          false,
          server.flight.briefing_sequence,
        );
      }
      return jsonResponse({ message: "not found" }, 404);
    }),
  });
  return server;
}

function open(path = `/flights/${FLIGHT_ID}`) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const testRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFoundPage,
  });
  render(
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
  return { queryClient, testRouter };
}

const summaryRegion = () => screen.findByRole("region", { name: "Briefing summary" });
const green = () => screen.queryAllByText("● GREEN");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
});

afterEach(() => {
  toast.close();
  vi.useRealTimers();
  setOnline(true);
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
});

describe("a briefing with changed profiles", () => {
  test.each<[ChangedProfile[], string]>([
    [MINIMA, HINT],
    [["aircraft"], "The aircraft data changed after this briefing."],
    [
      ["personal_minima", "aircraft"],
      "Your personal minima and the aircraft data changed after this briefing.",
    ],
    [["reference_data"], "The reference data changed after this briefing."],
    [
      ["personal_minima", "reference_data"],
      "Your personal minima and the reference data changed after this briefing.",
    ],
    [
      ["aircraft", "reference_data"],
      "The aircraft data and the reference data changed after this briefing.",
    ],
    [
      ["personal_minima", "aircraft", "reference_data"],
      "Your personal minima, the aircraft data and the reference data changed after this briefing.",
    ],
  ])("shows %s as stale and says what changed", async (changed, hint) => {
    serve(greenFlight({ changed_profiles: changed }));
    open();

    expect(await screen.findByText(hint)).toBeInTheDocument();
    expect(screen.getByText(ASK)).toBeInTheDocument();
    expect(await summaryRegion()).toHaveTextContent("was GREEN");
    expect(green()).toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
    // the weather data itself is still current
    expect(screen.queryByText(/passed its freshness window/)).toBeNull();
  });

  test("keeps a worse rating and says what changed", async () => {
    const flight = greenFlight({ changed_profiles: MINIMA });
    if (flight.latest_snapshot) {
      flight.latest_snapshot.auto_direction = { rating: "amber" };
    }
    serve(flight);
    open();

    expect(await screen.findByText(HINT)).toBeInTheDocument();
    expect(await summaryRegion()).toHaveTextContent("AMBER");
  });

  test.each([{ changed: [] as ChangedProfile[] }, { changed: MINIMA }])(
    "says that a passed end expired the briefing: $changed",
    async (entry) => {
      const flight = greenFlight({
        etd_utc: "2026-12-26T10:00:00Z",
        changed_profiles: entry.changed,
      });
      const finding = flight.latest_snapshot?.findings[0];
      if (finding) {
        finding.stale_at = "2026-12-26T08:00:00Z";
        finding.values = { departure_refresh_utc: "2026-12-26T08:00:00Z" };
      }
      serve(flight);
      open();

      await summaryRegion();
      expect(screen.getByText(/^Expired 0800Z/)).toBeInTheDocument();
      expect(screen.queryAllByText(HINT)).toHaveLength(entry.changed.length);
    },
  );

  test("stays stale during a refresh and is GREEN with the new briefing", async () => {
    const user = userEvent.setup();
    const server = serve(greenFlight({ changed_profiles: MINIMA }));
    open();
    await screen.findByText(ASK);

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("Refreshing")).toBeInTheDocument();
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(screen.queryByText(ASK)).toBeNull();
    expect(green()).toHaveLength(0);

    const { latest_snapshot: snapshot } = greenFlight();
    server.flight = greenFlight({
      briefing_job: { ...server.job, state: "succeeded" },
      briefing_sequence: 3,
      latest_snapshot: snapshot && { ...snapshot, id: "00000000-0000-4000-8000-000000000802" },
    });

    await vi.waitFor(() => expect(screen.queryByText(HINT)).toBeNull(), POLL_WAIT);
    await vi.waitFor(() => expect(green().length).toBeGreaterThan(0), POLL_WAIT);
  });

  test("is GREEN again when the values are changed back", async () => {
    const server = serve(greenFlight({ changed_profiles: MINIMA }));
    const { queryClient } = open();
    await screen.findByText(HINT);

    server.flight = greenFlight();
    await act(() => queryClient.invalidateQueries({ queryKey: flightDetailQueryKey(FLIGHT_ID) }));

    await vi.waitFor(() => expect(screen.queryByText(HINT)).toBeNull());
    expect(green().length).toBeGreaterThan(0);
  });

  test("is stale when opened offline from a list which was read later", async () => {
    const user = userEvent.setup();
    const server = serve(greenFlight());
    const { queryClient, testRouter } = open();
    await summaryRegion();
    expect(green().length).toBeGreaterThan(0);

    server.flight = greenFlight({ changed_profiles: MINIMA });
    await act(() => testRouter.navigate({ to: "/" }));
    await act(() => queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true }));
    await vi.waitFor(() => expect(screen.getByText(/was GREEN/)).toBeInTheDocument());

    act(() => setOnline(false));
    await user.click(screen.getByRole("link", { name: /Quick check: LZA1/ }));

    expect(await screen.findByText(HINT)).toBeInTheDocument();
    expect(await summaryRegion()).toHaveTextContent("was GREEN");
    expect(green()).toHaveLength(0);
    expect(screen.getByText(/^Offline, as of/)).toHaveTextContent("live device clock");
    expect(screen.getByText("Reconnect, then refresh to rate it again.")).toBeInTheDocument();
  });

  test("says why GREEN is stale when the app goes offline right after a profile save", async () => {
    serve(greenFlight());
    const { queryClient } = open();
    await summaryRegion();
    expect(green().length).toBeGreaterThan(0);

    act(() => setOnline(false));
    await act(() => readAfterProfileSave(queryClient));

    await vi.waitFor(() =>
      expect(screen.getByText(/^Offline, as of/)).toHaveTextContent(
        'The briefing could not be loaded from the server; GREEN ratings of the cached one read "was GREEN" until it is loaded again.',
      ),
    );
    expect(await summaryRegion()).toHaveTextContent("was GREEN");
    expect(green()).toHaveLength(0);

    act(() => setOnline(true));
    await vi.waitFor(() => expect(green().length).toBeGreaterThan(0));
  });

  test("says what is checked when the read after a save takes long", async () => {
    const CHECKING = "Checking whether your changes affect this briefing";
    const server = serve(greenFlight());
    const { queryClient } = open();
    await summaryRegion();
    let answer = () => {};
    server.hold = new Promise((resolve) => {
      answer = resolve;
    });

    await act(() => readAfterProfileSave(queryClient));

    expect(await screen.findByText(CHECKING, {}, POLL_WAIT)).toBeInTheDocument();
    expect(green()).toHaveLength(0);

    await act(async () => answer());
    await vi.waitFor(() => expect(green().length).toBeGreaterThan(0));
    expect(screen.queryByText(CHECKING)).toBeNull();
  });
});

test("says only that it refreshes while a refresh runs during the read after a save", async () => {
  const server = serve(greenFlight());
  const { queryClient } = open();
  await summaryRegion();
  await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByText("Refreshing")).toBeInTheDocument();
  server.hold = new Promise(() => {});

  await act(() => readAfterProfileSave(queryClient));
  await act(() => vi.advanceTimersByTimeAsync(1_500));

  expect(screen.getByText("Refreshing")).toBeInTheDocument();
  expect(screen.queryByText("Checking whether your changes affect this briefing")).toBeNull();
});

describe("the reason in the flight list", () => {
  const row = () => screen.findByRole("link", { name: /Quick check: LZA1/ });

  test.each<[ChangedProfile[], string]>([
    [MINIMA, "Minima changed"],
    [["aircraft"], "Aircraft changed"],
    [["reference_data"], "Reference data changed"],
    [["personal_minima", "aircraft"], "Data changed"],
    [["aircraft", "reference_data"], "Data changed"],
  ])("names %s, also for a worse rating", async (changed, label) => {
    const server = serve(greenFlight({ changed_profiles: changed }));
    const { queryClient } = open("/");
    expect(await row()).toHaveTextContent(label);
    expect(await row()).toHaveTextContent("was GREEN");

    const flight = greenFlight({ changed_profiles: changed });
    if (flight.latest_snapshot) {
      flight.latest_snapshot.auto_direction = { rating: "amber" };
    }
    server.flight = flight;
    await act(() => queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true }));
    await vi.waitFor(async () => expect(await row()).toHaveTextContent("AMBER"));
    expect(await row()).toHaveTextContent(label);
  });

  test("says that the changes are being checked", async () => {
    const server = serve(greenFlight());
    const { queryClient } = open("/");
    await row();
    server.hold = new Promise(() => {});

    await act(() => readAfterProfileSave(queryClient));

    expect(await row()).toHaveTextContent("Checking changes");
  });

  test("does not say offline that the changes are being checked", async () => {
    // only what the view knows: a real loss of the network also ends the pending read
    const real = connection.useIsOffline;
    let isOffline = false;
    vi.spyOn(connection, "useIsOffline").mockImplementation(() => real() || isOffline);
    const server = serve(greenFlight());
    const { queryClient } = open("/");
    await row();
    server.hold = new Promise(() => {});
    await act(() => readAfterProfileSave(queryClient));
    expect(await row()).toHaveTextContent("Checking changes");

    isOffline = true;
    // the device clock renders the list again
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    expect(await row()).toHaveTextContent("Changes not checked");
  });

  test("says that the changes could not be checked when the list read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const server = serve(greenFlight());
    const { queryClient } = open("/");
    await row();
    server.hold = Promise.reject(new TypeError("Failed to fetch"));
    server.hold.catch(() => {});

    await act(() => readAfterProfileSave(queryClient));

    await vi.waitFor(async () => expect(await row()).toHaveTextContent("Could not update"));
    expect(await row()).not.toHaveTextContent("Checking changes");
  });

  test("does not blame a read when the session has ended", async () => {
    const server = serve(greenFlight());
    const { queryClient } = open("/");
    await row();
    server.hold = new Promise(() => {});
    await act(() => readAfterProfileSave(queryClient));

    act(() => recordListOnlineFailure("Could not load your flights.", "unauthorized"));

    expect(await row()).toHaveTextContent("was GREEN");
    expect(await row()).not.toHaveTextContent(/Could not update|Checking changes/);
  });

  test("confirms the briefing again after the reads of a save failed on another page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serve(greenFlight());
    const { queryClient, testRouter } = open();
    await summaryRegion();
    await queryClient.prefetchQuery({
      queryKey: FLIGHTS_QUERY_KEY,
      queryFn: async () =>
        receiveFlightList(
          queryClient,
          { has_more: false, items: [summary(greenFlight())] },
          nextReadNumber(),
        ),
    });
    await act(() => testRouter.navigate({ to: "/profiles" }));
    setOnline(false);
    await act(() => readAfterProfileSave(queryClient));
    await vi.waitFor(() => expect(getFlightFailureState(FLIGHT_ID)).not.toBeNull());

    setOnline(true);
    await act(() => testRouter.navigate({ to: "/" }));

    await vi.waitFor(async () => expect(await row()).toHaveTextContent("GREEN"));
    expect(await row()).not.toHaveTextContent("Could not update");
  });

  test("says that the flight could not be read", async () => {
    serve(greenFlight());
    open("/");
    await row();

    act(() => recordFlightOnlineFailure(FLIGHT_ID, "error", "failed"));

    expect(await row()).toHaveTextContent("Could not update");
    act(() => clearFlightFailure(FLIGHT_ID));
  });

  test.each([
    ["2026-12-26T11:30:00Z", true],
    ["2026-12-26T13:00:00Z", false],
  ])("asks at %s for a refresh of an expired briefing: %s", async (now, isDue) => {
    serve(greenFlight(), "2026-12-26T11:00:00Z");
    vi.setSystemTime(new Date(now));
    open("/");

    expect(await row()).toHaveTextContent(isDue ? "was GREEN" : "Past");
    expect((await row()).textContent?.includes("Refresh needed")).toBe(isDue);
  });
});
