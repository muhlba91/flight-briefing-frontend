import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { FlightDetail, FlightSummary, RefreshFailure } from "@/api";
import { client } from "@/api/client.gen";
import { Toaster } from "@/components/ui/toast";
import { resetServerTime } from "@/lib/api-client";
import { AuthProvider } from "@/lib/auth";
import { resetBriefingRuns } from "@/lib/briefing-runs";
import { recordFlightOnlineFailure, resetBriefingTrustStore } from "@/lib/briefing-trust";
import { flightDetailQueryKey } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";
import { ME } from "@/test/route";
import { jsonResponse, makeRun, statusResponse } from "@/test/runs";

const NOW = "2026-12-26T10:20:00Z";
const FAILURE: RefreshFailure = {
  failed_at: "2026-12-26T10:12:00Z",
  error_code: "weather_unavailable",
};
const REPORTS = "This briefing uses reports from 0920Z, newer ones may exist.";
const AGAIN = "Try again in a minute or use the official briefing.";
const OFFICIAL = "Use the official briefing.";

function quickFlight(): FlightDetail {
  return {
    id: "00000000-0000-4000-8000-000000000701",
    title: "Quick check: LZA1",
    target_aerodrome: "LZA1",
    etd_utc: "2026-12-26T12:00:00Z",
    keep: false,
    created_at: "2026-12-26T09:00:00Z",
    updated_at: "2026-12-26T09:00:00Z",
    briefing_job: null,
    refreshing: false,
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: [],
    briefing_sequence: 1,
    version_floor: 0,
    change_since_mark: [],
    latest_snapshot: {
      id: "00000000-0000-4000-8000-000000000801",
      created_at: "2026-12-26T09:30:00Z",
      trigger: "create",
      checked_in_time: false,
      overall: { rating: "green" },
      auto_direction: { rating: "green" },
      inputs_status: { degraded_checks: 0, missing_inputs: [], later_phase_count: 0, summary: "" },
      flight_params: {},
      computed: {},
      oldest_input_at: "2026-12-26T09:20:00Z",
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
          stale_at: "2026-12-26T11:30:00Z",
          input_ids: [],
        },
      ],
      not_checked: [],
      references: [],
      sources: [],
    },
  };
}

function flightWith(failure: RefreshFailure, snapshot: Record<string, unknown> = {}): FlightDetail {
  const flight = quickFlight();
  const shown = flight.latest_snapshot;
  if (!shown) {
    throw new Error("the fixture has no briefing");
  }
  return {
    ...flight,
    refresh_failed: true,
    refresh_failure: failure,
    briefing_job: makeRun(failure.error_code ? "failed" : "expired", {
      error_code: failure.error_code,
    }),
    latest_snapshot: {
      ...shown,
      ...snapshot,
    },
  };
}

function summary(flight: FlightDetail): FlightSummary {
  const { latest_snapshot: snapshot, change_since_mark: _, ...rest } = flight;
  return {
    ...rest,
    latest_snapshot_id: snapshot?.id ?? null,
    latest_snapshot_created_at: snapshot?.created_at ?? null,
    auto_direction: snapshot?.auto_direction,
    oldest_input_at: snapshot?.oldest_input_at ?? null,
    earliest_stale_at: "2026-12-26T11:30:00Z",
    has_exceeds_red: false,
    checked_in_time: false,
  };
}

type Handler = (request: Request, path: string) => Response | Promise<Response> | undefined;

interface Options {
  timeDisplay?: string;
  handler?: Handler;
  cached?: FlightDetail;
}

function open(
  flight: FlightDetail,
  path = `/flights/${flight.id}`,
  { timeDisplay = "utc", handler, cached }: Options = {},
) {
  const queryClient = new QueryClient({
    // as the app does, so that a query is not paused offline
    defaultOptions: {
      queries: { retry: false, networkMode: "always" },
      mutations: { retry: false, networkMode: "always" },
    },
  });
  if (cached) {
    queryClient.setQueryData(flightDetailQueryKey(cached.id), cached);
  }
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request;
      const { pathname } = new URL(request.url);
      const handled = handler?.(request, pathname);
      if (handled) {
        return handled;
      }
      if (pathname === "/api/me") {
        return jsonResponse({
          ...ME,
          settings: { ...ME.settings, time_display: timeDisplay },
        });
      }
      if (pathname === "/api/flights") {
        return jsonResponse({ has_more: false, items: [summary(flight)] });
      }
      if (pathname === `/api/flights/${flight.id}`) {
        return jsonResponse(flight);
      }
      if (pathname.endsWith("/briefing-status")) {
        return statusResponse(flight.briefing_job, flight.latest_snapshot?.id ?? null);
      }
      return jsonResponse({ message: "not found" }, 404);
    }),
  });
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
  return { ...view, user: userEvent.setup() };
}

async function note(): Promise<HTMLElement> {
  const title = await screen.findByText(/^Refresh failed at /);
  return title.closest<HTMLElement>('[data-slot="refresh-failure"]') as HTMLElement;
}

function lines(element: HTMLElement): (string | null)[] {
  return Array.from(element.querySelectorAll("p"), (line) => line.textContent);
}

function greens(container: HTMLElement): number {
  return container.querySelectorAll('[data-rating="green"]').length;
}

beforeEach(() => {
  resetServerTime();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
  setOnline(true);
  resetBriefingRuns();
  resetBriefingTrustStore();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

describe("the flight page after a failed refresh", () => {
  test.each([
    ["weather_unavailable", "The weather service could not be reached.", AGAIN],
    ["internal_error", "The server hit an error.", AGAIN],
    ["lease_expired", "The refresh was interrupted.", AGAIN],
    ["worker_shutdown", "The refresh was interrupted.", AGAIN],
    ["inputs_changed", "The flight or its data changed during the refresh.", AGAIN],
    ["aerodrome_not_found", "An aerodrome is missing from the reference data.", OFFICIAL],
    [null, "The refresh took too long and was stopped.", AGAIN],
    ["a_later_code", "The check did not finish.", AGAIN],
  ])("says why for %s and keeps GREEN", async (code, cause, advice) => {
    const { container } = open(
      flightWith({ ...FAILURE, error_code: code as RefreshFailure["error_code"] }),
    );

    expect(lines(await note())).toEqual([`Refresh failed at 1012Z. ${cause}`, REPORTS, advice]);
    expect(greens(container)).toBeGreaterThan(0);
    expect(screen.queryByText("Could not refresh the briefing.")).toBeNull();
    expect(screen.queryByRole("button", { name: /^retry/i })).toBeNull();
  });

  test("names the time of the briefing without a report time", async () => {
    open(flightWith(FAILURE, { oldest_input_at: null }));

    expect(lines(await note())[1]).toBe(
      "This briefing was made at 0930Z, newer reports may exist.",
    );
  });

  test("shows the times as the settings say", async () => {
    open(flightWith(FAILURE), undefined, { timeDisplay: "local" });

    await waitFor(async () =>
      expect(lines(await note()).slice(0, 2)).toEqual([
        "Refresh failed at 1012Z (1112 LT). The weather service could not be reached.",
        "This briefing uses reports from 0920Z (1020 LT), newer ones may exist.",
      ]),
    );
  });

  test("adds the date to a time of an earlier day", async () => {
    vi.setSystemTime(new Date("2026-12-27T00:10:00Z"));
    open(flightWith({ ...FAILURE, failed_at: "2026-12-26T23:55:00Z" }));

    expect(lines(await note())[0]).toMatch(/^Refresh failed at 26 Dec 2355Z\./);
  });

  test("does not advise to try again offline, nor call anything stale", async () => {
    const { container } = open(flightWith(FAILURE));
    await note();

    act(() => setOnline(false));

    await waitFor(async () => expect(lines(await note())[2]).toBe(OFFICIAL));
    expect(greens(container)).toBeGreaterThan(0);
    expect(screen.queryByText(/stale/i)).toBeNull();
  });

  test("keeps the note beside a failed read, which ends the GREEN", async () => {
    const flight = flightWith(FAILURE);
    const { container } = open(flight);
    await note();

    act(() => recordFlightOnlineFailure(flight.id, "error", "failed"));

    await screen.findByRole("alert");
    expect(greens(container)).toBe(0);
    expect(await note()).toBeInTheDocument();
  });

  test("leaves the word to a run which is under way", async () => {
    const flight = { ...flightWith(FAILURE), briefing_job: makeRun("running") };
    const { container } = open(flight);

    await screen.findByText("Refreshing", { selector: "p" });
    expect(screen.queryByText(/^Refresh failed at /)).toBeNull();
    expect(greens(container)).toBeGreaterThan(0);
  });

  const running = () => ({ ...flightWith(FAILURE), briefing_job: makeRun("running") });
  const hang: Handler = (_request, pathname) =>
    pathname.endsWith("/briefing-status") ? new Promise<Response>(() => {}) : undefined;

  test("notes it while a run cannot be followed offline", async () => {
    open(running(), undefined, { handler: hang });
    await screen.findByText("Refreshing", { selector: "p" });

    act(() => setOnline(false));

    expect(await note()).toBeInTheDocument();
  });

  test("notes it while the status requests of a run fail", async () => {
    const { container } = open(running(), undefined, {
      handler: (_request, pathname) =>
        pathname.endsWith("/briefing-status") ? jsonResponse({}, 500) : undefined,
    });
    await screen.findByText("Refreshing", { selector: "p" });
    expect(screen.queryByText(/^Refresh failed at /)).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(121_000));

    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(greens(container)).toBe(0);
    // the run is still active, so nothing can be tried again yet
    expect(lines(await note()).at(-1)).toBe(OFFICIAL);
  });

  test("ends the GREEN when the device goes offline before the flight is read", async () => {
    const changed = flightWith({ ...FAILURE, error_code: "inputs_changed" });
    let isAnswered = false;
    const { container } = open(running(), undefined, {
      handler: (_request, pathname) => {
        if (pathname.endsWith("/briefing-status")) {
          isAnswered = true;
          return statusResponse(
            changed.briefing_job,
            changed.latest_snapshot?.id ?? null,
            '"2"',
            true,
            2,
          );
        }
        if (!isAnswered) {
          return undefined;
        }
        setOnline(false);
        return Promise.reject(new DOMException("offline", "OfflineError"));
      },
    });
    await screen.findByText("Refreshing", { selector: "p" });
    expect(greens(container)).toBeGreaterThan(0);

    await act(() => vi.advanceTimersByTimeAsync(2_000));

    await waitFor(() => expect(greens(container)).toBe(0));
  });

  test("leaves the word to a refresh which is being requested", async () => {
    const { user } = open(flightWith(FAILURE), undefined, {
      handler: (request) =>
        request.method === "POST" ? new Promise<Response>(() => {}) : undefined,
    });
    await note();

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(screen.queryByText(/^Refresh failed at /)).toBeNull());
  });

  test("announces a failure which appears, in a region which was there before", async () => {
    let isFailed = false;
    const flight = running();
    const failed = flightWith(FAILURE);
    const { container } = open(flight, undefined, {
      handler: (_request, pathname) => {
        if (pathname.endsWith("/briefing-status")) {
          isFailed = true;
          return statusResponse(
            failed.briefing_job,
            failed.latest_snapshot?.id ?? null,
            '"2"',
            true,
            2,
          );
        }
        return isFailed && pathname === `/api/flights/${flight.id}`
          ? jsonResponse({ ...failed, briefing_sequence: 2 })
          : undefined;
      },
    });
    await screen.findByText("Refreshing", { selector: "p" });
    const region = container.querySelector('[data-slot="refresh-failure-region"]');
    expect(region).toHaveAttribute("role", "status");
    expect(region).toBeEmptyDOMElement();

    await act(() => vi.advanceTimersByTimeAsync(2_000));

    expect(region).toContainElement(await note());
  });

  test("says that data changed for an entry which it does not know", async () => {
    const changed = ["a_later_entry"] as unknown as FlightDetail["changed_profiles"];
    const { container } = open({ ...flightWith(FAILURE), changed_profiles: changed });

    expect(
      await screen.findByText("The data used changed after this briefing."),
    ).toBeInTheDocument();
    expect(greens(container)).toBe(0);
  });

  test("has a warning tone and no rating color", async () => {
    open(flightWith(FAILURE));

    const box = await note();
    expect(box.className).toContain("warning");
    expect(box.outerHTML).not.toContain("rating-");
  });
});

describe("a list row after a failed refresh", () => {
  test("shows two lines below the row, inside its link", async () => {
    const { container } = open(flightWith(FAILURE), "/");

    const box = await note();
    expect(lines(box)).toEqual([
      "Refresh failed at 1012Z.",
      "Reports from 0920Z, newer ones may exist.",
    ]);
    const row = screen.getByRole("link", { name: /Quick check/ });
    expect(row).toContainElement(box);
    expect(within(row).getByText("Refresh failed", { exact: true })).toBeVisible();
    expect(greens(container)).toBeGreaterThan(0);
  });

  test("has no note while a run is under way", async () => {
    open({ ...flightWith(FAILURE), briefing_job: makeRun("running") }, "/");

    await screen.findByText("Refreshing", { selector: "span" });
    expect(screen.queryByText(/^Refresh failed at /)).toBeNull();
  });

  test("has its note while a run cannot be followed offline", async () => {
    open({ ...flightWith(FAILURE), briefing_job: makeRun("running") }, "/");
    await screen.findByText("Refreshing", { selector: "span" });

    act(() => setOnline(false));

    expect(await note()).toBeInTheDocument();
  });

  test("takes the report time from the list, not from an older cached briefing", async () => {
    const flight = flightWith(FAILURE);
    const older = flightWith(FAILURE, {
      id: "00000000-0000-4000-8000-000000000800",
      oldest_input_at: "2026-12-26T08:00:00Z",
    });
    open(flight, "/", {
      cached: { ...older, briefing_sequence: 0 },
      handler: (_request, pathname) =>
        pathname === `/api/flights/${flight.id}` ? new Promise<Response>(() => {}) : undefined,
    });

    expect(lines(await note())[1]).toBe("Reports from 0920Z, newer ones may exist.");
  });

  test("says that data changed for an entry which it does not know", async () => {
    const changed = ["a_later_entry"] as unknown as FlightDetail["changed_profiles"];
    open({ ...flightWith(FAILURE), changed_profiles: changed }, "/");

    await note();
    expect(screen.getByText("Data changed")).toBeVisible();
  });

  test("names what ends the GREEN before the failed refresh", async () => {
    const flight = { ...flightWith(FAILURE), changed_profiles: ["personal_minima" as const] };
    const { container } = open(flight, "/");

    await note();
    const row = screen.getByRole("link", { name: /Quick check/ });
    expect(within(row).getByText("Minima changed")).toBeVisible();
    expect(greens(container)).toBe(0);
  });

  test("names the time of the briefing without a report time", async () => {
    open(flightWith(FAILURE, { oldest_input_at: null }), "/");

    expect(lines(await note())[1]).toBe(
      "This briefing was made at 0930Z, newer reports may exist.",
    );
  });
});
