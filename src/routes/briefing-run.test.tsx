import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import type {
  BriefingJob,
  BriefingSnapshotDetail,
  FlightDetail,
  FlightSummary,
  MeResponse,
} from "@/api";
import { client } from "@/api/client.gen";
import { getFlight } from "@/api/sdk.gen";
import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { Toaster } from "@/components/ui/toast";
import { AuthProvider } from "@/lib/auth";
import { resetBriefingRuns } from "@/lib/briefing-runs";
import {
  getFlightFailureState,
  recordFlightOnlineFailure,
  recordListOnlineFailure,
  resetBriefingTrustStore,
} from "@/lib/briefing-trust";
import { loadFlightPage } from "@/lib/flight-page";
import { createQueryClient } from "@/lib/query";
import { flightDetailQueryKey } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { serveServerTime } from "@/test/clock";
import { setOnline } from "@/test/online";
import { accepted, jsonResponse, makeFailure, makeRun, statusResponse } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000801";
const TITLE = "Quick check: LZA1";

const ME: MeResponse = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "run-csrf-token",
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
  default_seed_valid_to: "2999-12-31",
  default_seed_status: "ok",
};

function fromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function greenSnapshot(): BriefingSnapshotDetail {
  return {
    id: SNAPSHOT_ID,
    created_at: fromNow(-1),
    trigger: "create",
    checked_in_time: false,
    overall: { rating: "green" },
    auto_direction: { rating: "green" },
    inputs_status: { degraded_checks: 0, missing_inputs: [], later_phase_count: 0, summary: "" },
    flight_params: {},
    computed: {},
    oldest_input_at: fromNow(-2),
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
        stale_at: fromNow(600),
        input_ids: [],
      },
    ],
    not_checked: [],
    references: [],
    sources: [],
  };
}

function detail(
  job: BriefingJob | null,
  snapshot: BriefingSnapshotDetail | null,
  refreshFailed = false,
  sequence = 1,
): FlightDetail {
  return {
    id: FLIGHT_ID,
    title: TITLE,
    target_aerodrome: "LZA1",
    etd_utc: fromNow(120),
    keep: false,
    created_at: fromNow(-10),
    updated_at: fromNow(-10),
    latest_snapshot: snapshot ?? undefined,
    briefing_job: job,
    refreshing: false,
    refresh_failed: refreshFailed,
    refresh_failure: refreshFailed ? makeFailure() : null,
    changed_profiles: [],
    briefing_sequence: sequence,
    version_floor: 0,
    change_since_mark: [],
  };
}

// the route loads the page on first use, which the first test would wait for within its own limit
beforeAll(async () => {
  await loadFlightPage();
});

const FAILED_NOTE = /^Refresh failed at /;

// a failure without the server's word that it was a failed refresh
function unconfirmed(flight: FlightDetail): FlightDetail {
  return { ...flight, refresh_failure: null };
}

function summary(flight: FlightDetail): FlightSummary {
  const { latest_snapshot: snapshot, change_since_mark: _, ...rest } = flight;
  return {
    ...rest,
    latest_snapshot_id: snapshot?.id ?? null,
    latest_snapshot_created_at: snapshot?.created_at ?? null,
    auto_direction: snapshot?.auto_direction,
    oldest_input_at: snapshot?.oldest_input_at ?? null,
    earliest_stale_at: snapshot ? fromNow(600) : null,
    has_exceeds_red: false,
    checked_in_time: false,
  };
}

type Handler = (request: Request, path: string) => Response | Promise<Response> | undefined;

function testClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function open(
  flight: FlightDetail,
  handler?: Handler,
  path = `/flights/${FLIGHT_ID}`,
  queryClient = testClient(),
) {
  const posts: string[] = [];
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url, window.location.origin);
      if (url.pathname === "/api/me") {
        return handler?.(request, url.pathname) ?? jsonResponse(ME);
      }
      if (request.method === "POST") {
        posts.push(url.pathname);
      }
      const handled = handler?.(request, url.pathname);
      if (handled) {
        return handled;
      }
      if (url.pathname === "/api/flights") {
        return jsonResponse({ has_more: false, items: [summary(flight)] });
      }
      if (url.pathname === `/api/flights/${FLIGHT_ID}`) {
        return jsonResponse(flight);
      }
      if (url.pathname.endsWith("/briefing-status")) {
        return statusResponse(
          flight.briefing_job,
          flight.latest_snapshot?.id ?? null,
          '"1"',
          flight.refresh_failed,
          flight.briefing_sequence,
        );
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
  const goTo = (to: string) => act(() => testRouter.navigate({ to }));
  return { ...view, posts, goTo, queryClient, user: userEvent.setup() };
}

function greens(container: HTMLElement): number {
  return (
    container.querySelectorAll('[data-rating="green"]').length +
    // the direction chip, a count chip and a change since the mark
    screen.queryAllByText(/(● |\b\d+ |→ )GREEN\b/).length
  );
}

async function findButton(name: string) {
  return screen.findByRole("button", { name }, { timeout: 3_000 });
}

function expectNoBriefingParts() {
  expect(screen.getByText("Weather at LZA1 against your minima")).toBeInTheDocument();
  expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Official briefing" })).toHaveAttribute(
    "href",
    "https://briefing.example.org",
  );
}

// past expires_at and its grace
const OLD = () => ({ enqueued_at: fromNow(-7) });

const RUNS: ReadonlyArray<[string, () => BriefingJob | null, boolean]> = [
  ["no run", () => null, false],
  ["queued", () => makeRun("queued"), false],
  ["queued past its end", () => makeRun("queued", OLD()), true],
  ["running", () => makeRun("running"), false],
  ["running past its end", () => makeRun("running", OLD()), true],
  ["succeeded", () => makeRun("succeeded"), false],
  ["failed", () => makeRun("failed"), false],
  ["canceled", () => makeRun("canceled"), false],
  ["expired", () => makeRun("expired"), false],
];

const FAILURES = [
  "none",
  "failed read",
  "failed list read",
  "offline",
  "offline after a failed read",
] as const;

// the status of the page besides the region which waits for a failed refresh
function pageStatus(): HTMLElement {
  const [status, ...others] = screen
    .getAllByRole("status")
    .filter((element) => element.dataset.slot !== "refresh-failure-region");
  expect(others).toEqual([]);
  return status;
}

describe("no rating without a completed, confirmed briefing", () => {
  const cases = RUNS.flatMap(([name, job, isOverdue]) =>
    [false, true].flatMap((hasSnapshot) =>
      [false, true].flatMap((refreshFailed) =>
        FAILURES.map((failure) => ({
          name,
          job,
          isOverdue,
          hasSnapshot,
          refreshFailed,
          failure,
        })),
      ),
    ),
  );

  test.each(cases)(
    "$name, snapshot $hasSnapshot, refresh failed $refreshFailed, trust $failure",
    async ({ name, job, isOverdue, hasSnapshot, refreshFailed, failure }) => {
      const flight: FlightDetail = {
        ...detail(job(), hasSnapshot ? greenSnapshot() : null, refreshFailed),
        change_since_mark: [{ subject: "flight", label: "Direction", from: "AMBER", to: "GREEN" }],
      };
      const isFailed = name === "failed" || name === "expired";
      for (const path of [`/flights/${FLIGHT_ID}`, "/"]) {
        // only the server says that a failed run was a failed refresh, which ends no GREEN. The flight
        // page reads its own flight, so a failed read of the list is none of its concern
        const mayShowGreen =
          hasSnapshot &&
          !isOverdue &&
          (!isFailed || refreshFailed) &&
          (failure === "none" ||
            failure === "offline" ||
            (failure === "failed list read" && path !== "/"));
        cleanup();
        setOnline(true);
        resetBriefingRuns();
        resetBriefingTrustStore();
        const view = open(flight, undefined, path);
        await screen.findByText(TITLE);
        // after the load, which would end an earlier one
        if (failure === "failed list read") {
          act(() => recordListOnlineFailure("failed"));
        } else if (failure !== "none" && failure !== "offline") {
          act(() => recordFlightOnlineFailure(FLIGHT_ID, "error", "failed"));
        }
        if (failure.startsWith("offline")) {
          act(() => setOnline(false));
        }

        if (mayShowGreen) {
          await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0));
        } else {
          expect(greens(view.container)).toBe(0);
          if (!hasSnapshot) {
            expect(view.container.querySelectorAll("[data-rating]")).toHaveLength(0);
          }
        }
      }
    },
  );
});

describe("a flight without a briefing", () => {
  test("shows a running check with its stations, without ratings", async () => {
    const job = makeRun("running", {
      progress: {
        stage: "fetching",
        stations: [
          { icao: "LZA1", status: "done" },
          { icao: "LZA2", status: "partial" },
          { icao: "LZA3", status: "failed" },
          { icao: "LZA4", status: "pending" },
          { icao: "LZA5", status: "no_report" },
        ],
      },
    });
    open(detail(job, null));

    const trigger = await findButton(
      "4 of 5 stations finished, 1 partial, 1 without report, 1 failed Details",
    );
    await userEvent.click(trigger);
    expect(screen.getByRole("list", { name: "Weather stations" })).toHaveTextContent(
      "LZA1DoneLZA2PartialLZA3FailedLZA4WaitingLZA5No report",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Checking weather");
    expect(screen.getByText("Fetching reports.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Refreshing" })).toBeDisabled();
    expectNoBriefingParts();
  });

  test("cancels the first check and offers to run it", async () => {
    const running = makeRun("running");
    const view = open(detail(running, null), (request, path) =>
      request.method === "POST" && path.endsWith("/cancel")
        ? statusResponse(makeRun("canceled"), null, '"2"', false, 2)
        : undefined,
    );

    await view.user.click(await findButton("Cancel"));

    expect(await findButton("Check weather")).toBeEnabled();
    expect(screen.getByText(/^ETD \d{4}Z$/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Check canceled");
    expect(view.posts).toEqual([`/api/flights/${FLIGHT_ID}/briefing-jobs/${running.id}/cancel`]);
    expectNoBriefingParts();
  });

  test.each(["failed", "expired"] as const)("offers to try a %s check again", async (state) => {
    const view = open(detail(makeRun(state), null), (request, path) =>
      request.method === "POST" && path.endsWith("/refresh")
        ? accepted(detail(null, null), false, makeRun("queued", { id: "next" }))
        : undefined,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not check");
    expectNoBriefingParts();
    await view.user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Checking weather");
  });

  test("reports an unknown result past the end and checks the status on request", async () => {
    let polls = 0;
    const flight = detail(makeRun("running", OLD()), null);
    const view = open(flight, (_request, path) => {
      if (path.endsWith("/briefing-status")) {
        polls += 1;
      }
      return undefined;
    });

    const check = await findButton("Check status");
    expect(screen.getByText("Result unknown")).toHaveAttribute("role", "status");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expectNoBriefingParts();
    // one request already asked how the run ended
    expect(polls).toBe(1);
    await view.user.click(check);

    await waitFor(() => expect(polls).toBe(2));
  });

  test("offers to load again when the flight of an ended run cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let ended = false;
    open(detail(makeRun("running"), null), (_request, path) => {
      if (path.endsWith("/briefing-status")) {
        ended = true;
        return statusResponse(makeRun("succeeded"), SNAPSHOT_ID, '"2"', false, 2);
      }
      return ended && path === `/api/flights/${FLIGHT_ID}`
        ? jsonResponse({ message: "boom" }, 500)
        : undefined;
    });

    const alert = await screen.findByRole("alert", {}, { timeout: 5_000 });
    expect(alert).toHaveTextContent("Could not load the briefing");
    await waitFor(() => expect(screen.getByRole("button", { name: "Load again" })).toBeEnabled(), {
      timeout: 3_000,
    });
    expect(screen.queryByText("Could not load the flight.")).not.toBeInTheDocument();
    expectNoBriefingParts();
  });

  test("keeps the parts when no run is known", async () => {
    open(detail(null, null));

    expect(await findButton("Check weather")).toBeEnabled();
    expectNoBriefingParts();
  });
});

describe("a refresh of an existing briefing", () => {
  test("keeps the rating while refreshing, and after a cancel", async () => {
    const view = open(detail(makeRun("running"), greenSnapshot()), (request, path) =>
      request.method === "POST" && path.endsWith("/cancel")
        ? statusResponse(makeRun("canceled"), SNAPSHOT_ID, '"2"', false, 2)
        : undefined,
    );

    const cancel = await findButton("Cancel");
    expect(pageStatus()).toHaveTextContent("Refreshing");
    expect(greens(view.container)).toBeGreaterThan(0);
    await view.user.click(cancel);

    const close = await findButton("Close");
    expect(screen.getByText("Refresh canceled")).toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await view.user.click(close);
    expect(screen.queryByText("Refresh canceled")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: TITLE })).toHaveFocus();
  });

  test.each(["csrf_rejected", "account_not_allowed"])(
    "reads nothing after a cancel which is refused with %s",
    async (code) => {
      let reads = 0;
      const flight = detail(makeRun("running"), greenSnapshot());
      const view = open(flight, (request, path) => {
        if (request.method === "GET" && path === `/api/flights/${FLIGHT_ID}`) {
          reads += 1;
        }
        return request.method === "POST" && path.endsWith("/cancel")
          ? jsonResponse({ message: "no", code }, 403)
          : undefined;
      });
      const cancel = await findButton("Cancel");
      const before = reads;

      await view.user.click(cancel);
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));

      expect(view.posts).toHaveLength(1);
      expect(reads).toBe(before);
    },
  );

  test("notes a failed refresh which only the server remembers and keeps GREEN", async () => {
    const view = open(detail(makeRun("failed"), greenSnapshot(), true));

    expect(await screen.findByText(FAILED_NOTE)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });

  test("degrades a failed run which the server does not confirm", async () => {
    const view = open(unconfirmed(detail(makeRun("failed"), greenSnapshot(), true)));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not refresh the briefing.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(greens(view.container)).toBe(0);
  });

  test("keeps GREEN and the note when the retry of a failed refresh is canceled", async () => {
    const view = open(detail(makeRun("failed"), greenSnapshot(), true), (request, path) => {
      if (request.method !== "POST") {
        return undefined;
      }
      if (path.endsWith("/refresh")) {
        return accepted(
          detail(null, greenSnapshot(), true, 2),
          false,
          makeRun("queued", { id: "next" }),
        );
      }
      return statusResponse(makeRun("canceled", { id: "next" }), SNAPSHOT_ID, '"2"', true, 3);
    });

    await view.user.click(await findButton("Refresh"));
    await view.user.click(await findButton("Cancel"));

    await findButton("Close");
    expect(screen.getByText(FAILED_NOTE)).toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });

  test("keeps GREEN and the note after failed, canceled and a new page load", async () => {
    const flight = detail(makeRun("canceled"), greenSnapshot(), true);

    const page = open(flight);
    await findButton("Close");
    expect(screen.getByText("Refresh canceled")).toBeInTheDocument();
    expect(screen.getByText("Showing the previous briefing.")).toBeInTheDocument();
    expect(screen.getByText(FAILED_NOTE)).toBeInTheDocument();
    expect(greens(page.container)).toBeGreaterThan(0);

    cleanup();
    resetBriefingRuns();
    resetBriefingTrustStore();
    const list = open(flight, undefined, "/");
    expect(await screen.findByText("Refresh failed")).toBeInTheDocument();
    expect(screen.getByText(FAILED_NOTE)).toBeInTheDocument();
    expect(greens(list.container)).toBeGreaterThan(0);
  });

  test("offers a status check, not a retry, past the end", async () => {
    const view = open(detail(makeRun("running", OLD()), greenSnapshot()));

    expect(await findButton("Check status")).toBeEnabled();
    expect(screen.getByText("Result unknown")).toHaveAttribute("role", "status");
    expect(screen.getByText(/should have ended by now/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });

  test("follows a check which is already running", async () => {
    const view = open(detail(null, greenSnapshot()), (request, path) =>
      request.method === "POST" && path.endsWith("/refresh")
        ? accepted(detail(null, greenSnapshot()), true, makeRun("running"))
        : undefined,
    );

    await view.user.click(await findButton("Refresh"));

    const card = await screen.findByRole("region", { name: "Before you go" });
    expect(await within(card).findByText("A check is already running.")).toBeInTheDocument();
    expect(
      screen.getByText(/A check is already running\./, { selector: '[data-slot="run-notice"] *' }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  test("shows the wait time on 429 without degrading", async () => {
    const view = open(detail(null, greenSnapshot()), (request, path) =>
      request.method === "POST" && path.endsWith("/refresh")
        ? jsonResponse({ message: "too soon", code: "refresh_cooldown" }, 429, {
            "Retry-After": "12",
          })
        : undefined,
    );

    await view.user.click(await findButton("Refresh"));

    const title = await screen.findByText("The weather was just checked.");
    const notice = title.closest<HTMLElement>('[data-slot="run-notice"]') as HTMLElement;
    expect(within(notice).getByText(/possible again in 12 s\./)).toBeInTheDocument();
    const card = screen.getByRole("region", { name: "Before you go" });
    expect(within(card).getByText(/possible again in 12 s\./)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });

  test("handles 409 when marking", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(detail(null, greenSnapshot()), (_request, path) =>
      path.endsWith("/mark")
        ? jsonResponse({ message: "no snapshot", code: "no_snapshot" }, 409)
        : undefined,
    );

    await view.user.click(await findButton("Briefed, going with this"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This flight has no briefing to mark yet.",
    );
  });
});

describe("the flight list", () => {
  test.each([
    ["Checking", () => makeRun("running"), false],
    ["Canceled", () => makeRun("canceled"), false],
    ["Could not check", () => makeRun("failed"), false],
    ["Result unknown", () => makeRun("running", OLD()), false],
    ["Refreshing", () => makeRun("running"), true],
    ["Refresh failed", () => makeRun("expired"), true, true],
    ["Result unknown", () => makeRun("queued", OLD()), true],
  ])("labels a run as %s", async (label, job, hasSnapshot, refreshFailed = false) => {
    open(detail(job(), hasSnapshot ? greenSnapshot() : null, refreshFailed), undefined, "/");

    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  test("polls a listed run and shows its result", async () => {
    let done = false;
    const flight = detail(makeRun("running"), null);
    open(
      flight,
      (_request, path) => {
        if (path.endsWith("/briefing-status")) {
          done = true;
          return statusResponse(makeRun("failed"), null, '"2"', false, 2);
        }
        return path === "/api/flights" && done
          ? jsonResponse({ has_more: false, items: [summary(detail(makeRun("failed"), null))] })
          : undefined;
      },
      "/",
    );

    await screen.findByText("Checking");
    expect(await screen.findByText("Could not check", {}, { timeout: 3_000 })).toBeInTheDocument();
  });
});

const NEWER_ID = "00000000-0000-4000-8000-000000000802";
const OTHER_FLIGHT_ID = "00000000-0000-4000-8000-000000000702";
const FLIGHT_PATH = `/flights/${FLIGHT_ID}`;
const API_PATH = `/api${FLIGHT_PATH}`;

function redSnapshot(): BriefingSnapshotDetail {
  const green = greenSnapshot();
  return {
    ...green,
    id: NEWER_ID,
    overall: { rating: "red" },
    auto_direction: { rating: "red" },
    findings: green.findings.map((finding) => ({ ...finding, rating: "red" })),
  };
}

function deferred() {
  let resolve: (response: Response) => void = () => {};
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// a server whose answers change while the app runs, read through the real query client
function serve(initial: FlightDetail, path: string, handler?: Handler) {
  const server = { flight: initial };
  const view = open(
    initial,
    (request, requestPath) => {
      const handled = handler?.(request, requestPath);
      if (handled) {
        return handled;
      }
      if (requestPath === "/api/flights") {
        return jsonResponse({ has_more: false, items: [summary(server.flight)] });
      }
      if (requestPath === API_PATH) {
        return jsonResponse(server.flight);
      }
      if (requestPath.endsWith("/briefing-status")) {
        return statusResponse(
          server.flight.briefing_job,
          server.flight.latest_snapshot?.id ?? null,
          '"2"',
          server.flight.refresh_failed,
          server.flight.briefing_sequence,
        );
      }
      return undefined;
    },
    path,
    createQueryClient(),
  );
  return { ...view, server };
}

function finished(): FlightDetail {
  return detail(makeRun("succeeded"), redSnapshot(), false, 2);
}

async function expectRed() {
  expect((await screen.findAllByText("■ RED", {}, { timeout: 3_000 })).length).toBeGreaterThan(0);
  expect(screen.queryByText("● GREEN")).not.toBeInTheDocument();
}

describe("a newer briefing reported by another request", () => {
  test("is shown on the flight page after the list reported it", async () => {
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request, path) => {
      if (request.method === "POST" && path.endsWith("/refresh")) {
        view.server.flight = finished();
        return accepted(detail(null, greenSnapshot()));
      }
      return undefined;
    });

    await view.user.click(await findButton("Refresh"));
    await view.goTo("/");
    await expectRed();
    await view.goTo(FLIGHT_PATH);

    await expectRed();
    expect(greens(view.container)).toBe(0);
  });

  test("is shown on the list after the flight page reported it", async () => {
    const view = serve(detail(null, greenSnapshot()), "/");
    await screen.findByText("● GREEN");

    view.server.flight = finished();
    await view.goTo(FLIGHT_PATH);
    await expectRed();
    await view.goTo("/");

    await expectRed();
    expect(greens(view.container)).toBe(0);
  });

  test("is shown after the list reported the first briefing", async () => {
    const view = serve(detail(makeRun("running"), null), FLIGHT_PATH);
    await screen.findByText("Checking weather");
    await view.goTo("/");
    await screen.findByText("Checking");

    view.server.flight = finished();
    await view.queryClient.invalidateQueries({ queryKey: ["flights"], exact: true });
    await view.goTo(FLIGHT_PATH);

    await expectRed();
  });

  test("leaves no GREEN while its reload hangs", async () => {
    let done = false;
    const reload = deferred();
    const view = serve(
      detail(makeRun("running"), greenSnapshot()),
      FLIGHT_PATH,
      (_request, path) => {
        if (path.endsWith("/briefing-status")) {
          done = true;
          view.server.flight = finished();
          return statusResponse(makeRun("succeeded"), NEWER_ID, '"2"', false, 2);
        }
        return done && path === API_PATH ? reload.promise : undefined;
      },
    );

    expect(
      await screen.findByText("Loading the new briefing", {}, { timeout: 3_000 }),
    ).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
    expect(screen.queryByText("Weather check finished")).not.toBeInTheDocument();
    // the lower Refresh button says why it cannot be used
    expect(screen.getByText("Loading the newer briefing.")).toBeInTheDocument();

    await act(async () => reload.resolve(jsonResponse(finished())));
    await expectRed();
    expect(screen.queryByText("Loading the new briefing")).not.toBeInTheDocument();
    expect(await screen.findByText("Weather check finished")).toBeInTheDocument();
  });

  test("can be loaded again when its reload failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let done = false;
    let broken = true;
    const view = serve(
      detail(makeRun("running"), greenSnapshot()),
      FLIGHT_PATH,
      (_request, path) => {
        if (path.endsWith("/briefing-status")) {
          done = true;
          view.server.flight = finished();
          return statusResponse(makeRun("succeeded"), NEWER_ID, '"2"', false, 2);
        }
        if (done && path === API_PATH) {
          return broken ? jsonResponse({ message: "boom" }, 500) : jsonResponse(finished());
        }
        return undefined;
      },
    );

    const load = await screen.findByRole("button", { name: "Load again" }, { timeout: 3_000 });
    await waitFor(() => expect(load).toBeEnabled(), { timeout: 3_000 });
    expect(greens(view.container)).toBe(0);
    const heading = await screen.findByRole("alert");
    expect(heading).toHaveTextContent("Could not load the briefing");
    const failed = heading.closest('[data-slot="run-notice"]');
    expect(failed).toHaveTextContent("Load it again.");
    expect(failed).toHaveTextContent(/It shows data from .+\./);
    expect(failed).toHaveTextContent('GREEN ratings read "was GREEN"');
    expect(screen.queryByText("Loading the new briefing")).not.toBeInTheDocument();

    act(() => setOnline(false));
    const offline = screen.getByText("Could not load the briefing");
    expect(offline).toHaveAttribute("role", "status");
    expect(offline.closest('[data-slot="run-notice"]')).toHaveTextContent(
      "Reconnect, then load it again.",
    );
    // the banner leaves the cause to the notice, and the notice the age to the banner
    expect(screen.getByText(/^Offline, as of [^.]+\.$/)).toBeInTheDocument();
    expect(offline.closest('[data-slot="run-notice"]')).not.toHaveTextContent("It shows data");
    act(() => setOnline(true));
    broken = false;
    await view.user.click(load);

    await expectRed();
  });
});

describe("the age of an older briefing whose newer one cannot be read", () => {
  async function failedReload(shown: BriefingSnapshotDetail, refreshFailed: boolean) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let done = false;
    const state = refreshFailed ? "failed" : "succeeded";
    serve(detail(makeRun("running"), shown), FLIGHT_PATH, (_request, path) => {
      if (path.endsWith("/briefing-status")) {
        done = true;
        return statusResponse(makeRun(state), NEWER_ID, '"2"', refreshFailed, 2);
      }
      return done && path === API_PATH ? jsonResponse({ message: "boom" }, 500) : undefined;
    });
    const load = await screen.findByRole("button", { name: "Load again" }, { timeout: 3_000 });
    await waitFor(() => expect(load).toBeEnabled(), { timeout: 3_000 });
    return load.closest('[data-slot="run-notice"]');
  }

  test("is named after a failed refresh, which shows no note on the older briefing", async () => {
    const notice = await failedReload(greenSnapshot(), true);

    expect(notice).toHaveTextContent("It shows data");
    expect(screen.queryByText(FAILED_NOTE)).not.toBeInTheDocument();
  });

  test("is not named with a device clock behind the server", async () => {
    const shown = { ...greenSnapshot(), oldest_input_at: "2099-01-01T00:00:00Z" };

    const notice = await failedReload(shown, false);

    expect(notice).toHaveTextContent("Load it again.");
    expect(notice).not.toHaveTextContent("It shows data");
    expect(notice).not.toHaveTextContent("device clock");
  });
});

describe("answers which arrive late", () => {
  test("stores the refresh answer of one flight only under that flight", async () => {
    const answer = deferred();
    const other = { ...detail(null, redSnapshot()), id: OTHER_FLIGHT_ID, title: "Other flight" };
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request, path) => {
      if (request.method === "POST") {
        return answer.promise;
      }
      return path === `/api/flights/${OTHER_FLIGHT_ID}` ? jsonResponse(other) : undefined;
    });

    await view.user.click(await findButton("Refresh"));
    await view.goTo(`/flights/${OTHER_FLIGHT_ID}`);
    await screen.findByRole("heading", { name: "Other flight" });
    await act(async () => answer.resolve(accepted(detail(null, greenSnapshot()))));

    expect(view.queryClient.getQueryData(["flights", OTHER_FLIGHT_ID])).toMatchObject({
      id: OTHER_FLIGHT_ID,
    });
    expect(screen.getByRole("heading", { name: "Other flight" })).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });

  test("records the refresh failure of one flight only for that flight", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = deferred();
    const other = { ...detail(null, greenSnapshot()), id: OTHER_FLIGHT_ID, title: "Other flight" };
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request, path) => {
      if (request.method === "POST") {
        return answer.promise;
      }
      return path === `/api/flights/${OTHER_FLIGHT_ID}` ? jsonResponse(other) : undefined;
    });

    await view.user.click(await findButton("Refresh"));
    await view.goTo(`/flights/${OTHER_FLIGHT_ID}`);
    await screen.findByRole("heading", { name: "Other flight" });
    await act(async () =>
      answer.resolve(jsonResponse({ message: "queue full", code: "briefing_queue_full" }, 503)),
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });

  test("never replaces a newer briefing with a late refresh answer", async () => {
    const answer = deferred();
    let isHanging = false;
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request, path) => {
      if (request.method === "POST") {
        return answer.promise;
      }
      // no later reload may repair what the late answer did
      return isHanging && path === API_PATH ? deferred().promise : undefined;
    });

    await view.user.click(await findButton("Refresh"));
    view.server.flight = { ...finished(), briefing_sequence: 3 };
    await view.queryClient.invalidateQueries({ queryKey: ["flights", FLIGHT_ID] });
    await expectRed();
    isHanging = true;
    await act(async () => answer.resolve(accepted(detail(null, greenSnapshot()))));

    await expectRed();
    expect(greens(view.container)).toBe(0);
    expect(view.queryClient.getQueryData(["flights", FLIGHT_ID])).toMatchObject({
      latest_snapshot: { id: NEWER_ID },
    });
  });
});

describe("an answer with a lower sequence", () => {
  const outdated = () => detail(makeRun("succeeded", { id: "old" }), greenSnapshot(), false, 1);

  test.each(["list", "detail", "status", "mutation"] as const)(
    "changes neither rating, run nor failure when it comes from the %s",
    async (source) => {
      const job = makeRun(source === "status" ? "running" : "canceled");
      const current = detail(job, redSnapshot(), true, 5);
      let isLate = false;
      let served = 0;
      const answerLate = (response: Response) => {
        served += 1;
        return response;
      };
      const path = source === "list" ? "/" : FLIGHT_PATH;
      const view = serve(current, path, (request, requestPath) => {
        // no later read may repair what the late answer did
        if (
          served > 0 &&
          request.method === "GET" &&
          (requestPath === API_PATH || requestPath === "/api/flights")
        ) {
          return deferred().promise;
        }
        if (request.method === "POST") {
          return answerLate(accepted(outdated(), false, makeRun("queued", { id: "old" })));
        }
        if (source === "status" && requestPath.endsWith("/briefing-status")) {
          return answerLate(statusResponse(outdated().briefing_job, SNAPSHOT_ID, '"1"', false, 1));
        }
        if (isLate && source === "list" && requestPath === "/api/flights") {
          return answerLate(jsonResponse({ has_more: false, items: [summary(outdated())] }));
        }
        if (isLate && source === "detail" && requestPath === API_PATH) {
          return answerLate(jsonResponse(outdated()));
        }
        return undefined;
      });
      await expectRed();

      isLate = true;
      if (source === "mutation") {
        await view.user.click(await findButton("Refresh"));
      } else if (source !== "status") {
        await view.queryClient.invalidateQueries({ queryKey: ["flights"] });
      }
      await waitFor(() => expect(served).toBeGreaterThan(0), { timeout: 3_000 });
      await act(() => new Promise((done) => setTimeout(done, 50)));

      await expectRed();
      expect(greens(view.container)).toBe(0);
      expect(screen.queryByText(/Loading (the )?new briefing/)).not.toBeInTheDocument();
      expect(screen.queryByText("Weather check finished")).not.toBeInTheDocument();
      if (source === "list") {
        expect(screen.getByText("Refresh failed")).toBeInTheDocument();
      } else if (source === "status") {
        expect(screen.getByText("Refreshing", { selector: "p" })).toBeInTheDocument();
      } else {
        expect(screen.getByText("Refresh canceled")).toBeInTheDocument();
        expect(screen.getByText(FAILED_NOTE)).toBeInTheDocument();
      }
    },
  );
});

describe("a device clock ahead of the server", () => {
  test("polls a new run instead of reporting it unknown", async () => {
    const serverTime = fromNow(-3);
    const headers = { Date: new Date(serverTime).toUTCString() };
    const job = makeRun("running", { enqueued_at: serverTime });
    let polls = 0;
    const view = serve(detail(job, greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (path === API_PATH) {
        return jsonResponse(detail(job, greenSnapshot()), 200, headers);
      }
      if (path.endsWith("/briefing-status")) {
        polls += 1;
        return statusResponse(job, SNAPSHOT_ID, '"1"', false, 1, headers);
      }
      return undefined;
    });

    await screen.findByText("Refreshing", { selector: "p" });
    await waitFor(() => expect(polls).toBeGreaterThan(0), { timeout: 3_000 });
    expect(screen.queryByRole("button", { name: "Check status" })).not.toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });
});

describe("notices which have ended", () => {
  test("removes the wait time once it is over", async () => {
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request) =>
      request.method === "POST"
        ? jsonResponse({ message: "too soon", code: "refresh_cooldown" }, 429, {
            "Retry-After": "1",
          })
        : undefined,
    );

    await view.user.click(await findButton("Refresh"));
    const title = await screen.findByText("The weather was just checked.");
    const notice = title.closest<HTMLElement>('[data-slot="run-notice"]') as HTMLElement;
    expect(within(notice).getByText(/possible again in 1 s\./)).toBeInTheDocument();
    const card = screen.getByRole("region", { name: "Before you go" });
    expect(within(card).getByText(/possible again in 1 s\./)).toBeInTheDocument();

    await waitFor(() => expect(screen.queryByText(/possible again/)).not.toBeInTheDocument(), {
      timeout: 3_000,
    });
  });

  test("does not bring a closed cancel notice back with the next refresh", async () => {
    const view = serve(detail(makeRun("canceled"), greenSnapshot()), FLIGHT_PATH, (request) =>
      request.method === "POST"
        ? jsonResponse({ message: "too soon", code: "refresh_cooldown" }, 429, {
            "Retry-After": "12",
          })
        : undefined,
    );

    await view.user.click(await findButton("Close"));
    await view.user.click(screen.getByRole("button", { name: "Refresh" }));

    const title = await screen.findByText("The weather was just checked.");
    const notice = title.closest<HTMLElement>('[data-slot="run-notice"]') as HTMLElement;
    expect(within(notice).getByText(/possible again/)).toBeInTheDocument();
    const card = screen.getByRole("region", { name: "Before you go" });
    expect(within(card).getByText(/possible again/)).toBeInTheDocument();
    expect(screen.queryByText("Refresh canceled")).not.toBeInTheDocument();
  });

  test("hides the cancel notice while the next refresh runs", async () => {
    const answer = deferred();
    const view = serve(detail(makeRun("canceled"), greenSnapshot()), FLIGHT_PATH, (request) =>
      request.method === "POST" ? answer.promise : undefined,
    );

    await findButton("Close");
    await view.user.click(screen.getByRole("button", { name: "Refresh" }));

    await screen.findByText("Refreshing", { selector: "p" });
    expect(screen.queryByText("Refresh canceled")).not.toBeInTheDocument();
  });
});

describe("a read which was pending while a newer briefing was reported", () => {
  test("is followed by another read", async () => {
    const pending = deferred();
    let isHolding = false;
    const view = serve(detail(null, greenSnapshot()), "/", (_request, path) => {
      if (isHolding && path === "/api/flights") {
        isHolding = false;
        return pending.promise;
      }
      return undefined;
    });
    await screen.findByText("● GREEN");
    await view.goTo(FLIGHT_PATH);
    await screen.findAllByText("● GREEN");
    await view.goTo("/");

    isHolding = true;
    void view.queryClient.invalidateQueries({ queryKey: ["flights"], exact: true });
    await waitFor(() => expect(isHolding).toBe(false));
    view.server.flight = finished();
    // another answer about the flight, while the list stays shown
    await act(() =>
      view.queryClient.invalidateQueries({
        queryKey: ["flights", FLIGHT_ID],
        refetchType: "all",
      }),
    );
    await act(async () =>
      pending.resolve(
        jsonResponse({ has_more: false, items: [summary(detail(null, greenSnapshot()))] }),
      ),
    );

    await expectRed();
    expect(screen.queryByText("Loading new briefing")).not.toBeInTheDocument();
  });
});

describe("a run which the status poll does not find", () => {
  test("is polled on when the flight still shows it", async () => {
    let polls = 0;
    serve(detail(makeRun("running"), greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (!path.endsWith("/briefing-status")) {
        return undefined;
      }
      polls += 1;
      return polls === 1 ? jsonResponse({ message: "not found" }, 404) : undefined;
    });

    await waitFor(() => expect(polls).toBeGreaterThan(1), { timeout: 5_000 });

    expect(screen.getByText("Refreshing", { selector: "p, span" })).toBeInTheDocument();
  });

  test("ends as result unknown", async () => {
    // 2 s before the end and its grace
    const job = makeRun("running", { enqueued_at: fromNow(-388 / 60) });
    serve(detail(job, null), FLIGHT_PATH, (_request, path) =>
      path.endsWith("/briefing-status") ? jsonResponse({ message: "not found" }, 404) : undefined,
    );

    const check = await screen.findByRole("button", { name: "Check status" }, { timeout: 4_000 });

    expect(check).toBeEnabled();
    expect(screen.getByText("Result unknown")).toHaveAttribute("role", "status");
  });
});

describe("a refused refresh", () => {
  const busy = () =>
    jsonResponse({ message: "queue full", code: "briefing_queue_full" }, 503, {
      "Retry-After": "30",
    });

  test.each(["failed", "expired"] as const)("is shown after a %s first check", async (state) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(makeRun(state), null), FLIGHT_PATH, (request) =>
      request.method === "POST" ? busy() : undefined,
    );

    await view.user.click(await findButton("Try again"));

    const title = await screen.findByText("Could not start the check.");
    expect(title.closest('[data-slot="run-notice"]')).toHaveTextContent(
      "The briefing queue is full, so the refresh was not started. Try again in 30 s.",
    );
  });

  test("does not call a 503 of a gateway a full queue, and reads the flight", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let reads = 0;
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request, path) => {
      if (request.method === "GET" && path === API_PATH) {
        reads += 1;
      }
      return request.method === "POST"
        ? new Response("upstream unavailable", { status: 503, headers: { "Retry-After": "30" } })
        : undefined;
    });
    const refresh = await findButton("Refresh");
    const readsBefore = reads;

    await view.user.click(refresh);

    expect(await screen.findByText("Could not refresh the briefing.")).toBeInTheDocument();
    expect(screen.queryByText(/queue is full/)).toBeNull();
    await waitFor(() => expect(reads).toBe(readsBefore + 1));
  });

  test("says when to try again on a flight with a briefing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request) =>
      request.method === "POST" ? busy() : undefined,
    );

    await view.user.click(await findButton("Refresh"));

    expect(
      await screen.findByText(
        "The briefing queue is full, so the refresh was not started. Try again in 30 s.",
      ),
    ).toBeInTheDocument();
  });
});

describe("an answer which confirms nothing", () => {
  const OTHER_ID = "00000000-0000-4000-8000-000000000803";

  test("keeps GREEN stale when a late read has a lower sequence and another snapshot", async () => {
    const current = detail(null, greenSnapshot(), false, 5);
    let isLate = false;
    let isHeld = false;
    const view = serve(current, FLIGHT_PATH, (request, path) => {
      if (isLate && path === API_PATH) {
        isLate = false;
        isHeld = true;
        return jsonResponse(detail(null, { ...greenSnapshot(), id: OTHER_ID }, false, 1));
      }
      // the read which follows stays pending, so that the late one is what is shown
      return isHeld && path === API_PATH
        ? new Promise<Response>((_, reject) => {
            request.signal.addEventListener("abort", () => reject(request.signal.reason));
          })
        : undefined;
    });
    await screen.findAllByText("● GREEN");
    await view.goTo("/");
    view.queryClient.removeQueries({ queryKey: ["flights", FLIGHT_ID] });

    isLate = true;
    await view.goTo(FLIGHT_PATH);

    await waitFor(() => expect(isLate).toBe(false));
    expect(await screen.findByText("Loading the new briefing")).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });

  // a failed read of the flight; `then` lets one more read through and holds all others
  async function failedRead(answer?: () => Response) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reads: { next: "answered" | "broken" | "one more" | "held" } = { next: "answered" };
    let posts = 0;
    const view = serve(detail(null, greenSnapshot(), false, 5), FLIGHT_PATH, (request, path) => {
      if (request.method === "POST") {
        posts += 1;
        return accepted(detail(null, greenSnapshot(), false, 6));
      }
      if (path !== API_PATH || reads.next === "answered") {
        return undefined;
      }
      if (reads.next === "broken") {
        return jsonResponse({ message: "boom" }, 500);
      }
      if (reads.next === "one more") {
        reads.next = "held";
        return answer?.();
      }
      return new Promise<Response>((_, reject) => {
        request.signal.addEventListener("abort", () => reject(request.signal.reason));
      });
    });
    await screen.findAllByText("● GREEN");
    reads.next = "broken";
    await act(() => view.queryClient.invalidateQueries({ queryKey: ["flights", FLIGHT_ID] }));
    await screen.findByRole("alert", {}, { timeout: 3_000 });
    expect(greens(view.container)).toBe(0);
    return { view, reads, posts: () => posts };
  }

  test("keeps GREEN stale after a failed read when a refresh is accepted", async () => {
    const { view, reads, posts } = await failedRead();
    reads.next = "held";

    await view.user.click(await findButton("Refresh"));

    await waitFor(() => expect(posts()).toBe(1));
    await findButton("Cancel");
    expect(greens(view.container)).toBe(0);
  });

  test("keeps GREEN stale after a failed read when a late read has a lower sequence", async () => {
    const { view, reads } = await failedRead(() =>
      jsonResponse(detail(null, greenSnapshot(), false, 1)),
    );
    reads.next = "one more";

    await act(() => view.queryClient.invalidateQueries({ queryKey: ["flights", FLIGHT_ID] }));

    expect(reads.next).toBe("held");
    expect(view.queryClient.getQueryState(["flights", FLIGHT_ID])?.status).toBe("success");
    expect(greens(view.container)).toBe(0);
  });

  test("takes GREEN from the list rows when the session expires", async () => {
    const view = serve(detail(null, greenSnapshot()), "/", (_request, path) =>
      path === API_PATH ? jsonResponse({ message: "expired" }, 401) : undefined,
    );
    await screen.findByText("● GREEN");

    // any request which the server answers with 401 ends the session
    await act(() => getFlight({ path: { id: FLIGHT_ID } }));

    expect(await screen.findByText("was GREEN")).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });
});

describe("the station list of a run", () => {
  const stations = (second: "pending" | "failed") => ({
    stage: "fetching" as const,
    stations: [
      { icao: "LZA1", status: "done" as const },
      { icao: "LZA2", status: second },
    ],
  });

  test.each([
    ["first check", null],
    ["refresh", greenSnapshot()],
  ])("opens on request and stays open over a poll during a %s", async (_name, snapshot) => {
    const job = makeRun("running", { progress: stations("pending") });
    serve(detail(job, snapshot), FLIGHT_PATH, (_request, path) =>
      path.endsWith("/briefing-status")
        ? statusResponse(
            { ...job, progress: stations("failed") },
            snapshot?.id ?? null,
            '"2"',
            false,
            2,
          )
        : undefined,
    );
    const trigger = await findButton("1 of 2 stations finished Details");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Weather stations" })).not.toBeInTheDocument();

    await userEvent.click(trigger);

    await screen.findByText("2 of 2 stations finished, 1 failed", {}, { timeout: 3_000 });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("list", { name: "Weather stations" })).toHaveTextContent(
      "LZA1DoneLZA2Failed",
    );
  });
});

describe("a refresh which may have left a run behind", () => {
  // the first POST fails as given, the server then holds what the test sets
  function refreshing(...failures: Array<() => Response>) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request) =>
      request.method === "POST" ? failures.shift()?.() : undefined,
    );
    return view;
  }

  const cooldown = () =>
    jsonResponse({ message: "too soon", code: "refresh_cooldown" }, 429, { "Retry-After": "12" });
  const dropped = (): Response => {
    throw new TypeError("Failed to fetch");
  };

  test("shows the newer briefing after a 429", async () => {
    const view = refreshing(() => {
      view.server.flight = finished();
      return cooldown();
    });

    await view.user.click(await findButton("Refresh"));

    await expectRed();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("keeps no GREEN when the reload after a 429 fails", async () => {
    let isBroken = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request, path) => {
      if (request.method === "POST") {
        isBroken = true;
        return cooldown();
      }
      return isBroken && path === API_PATH ? jsonResponse({ message: "broken" }, 500) : undefined;
    });

    await view.user.click(await findButton("Refresh"));

    await screen.findByRole("alert", {}, { timeout: 3_000 });
    expect(greens(view.container)).toBe(0);
  });

  test("ends an earlier network failure when a 429 leads to a newer briefing", async () => {
    const view = refreshing(dropped, () => {
      view.server.flight = finished();
      return cooldown();
    });
    await view.user.click(await findButton("Refresh"));
    await screen.findByRole("alert");

    await view.user.click(await findButton("Retry"));

    await expectRed();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test.each([
    ["a dropped connection", dropped],
    ["a 500", () => jsonResponse({ message: "broken" }, 500)],
    ["a 502", () => jsonResponse({ message: "bad gateway" }, 502)],
  ])("shows the run which %s left behind", async (_name, failure) => {
    const view = refreshing(() => {
      view.server.flight = detail(makeRun("running"), greenSnapshot(), false, 2);
      return failure();
    });

    await view.user.click(await findButton("Refresh"));

    expect(await screen.findByText("Refreshing", { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByText(STALE_SENTENCE)).not.toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });
});

describe("a run whose limit passed before it was looked at", () => {
  test.each([
    ["the flight page", FLIGHT_PATH],
    ["the list", "/"],
  ])("keeps no GREEN on %s until the answer says how it ended", async (_name, path) => {
    const job = makeRun("running", OLD());
    const status = deferred();
    let isAsked = false;
    const view = serve(detail(job, greenSnapshot()), path, (_request, requestPath) => {
      if (!requestPath.endsWith("/briefing-status")) {
        return undefined;
      }
      isAsked = true;
      return status.promise;
    });
    await waitFor(() => expect(isAsked).toBe(true));
    expect((await screen.findAllByText("was GREEN")).length).toBeGreaterThan(0);
    expect(greens(view.container)).toBe(0);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    const canceled = { ...job, state: "canceled" as const };
    view.server.flight = detail(canceled, greenSnapshot(), false, 2);
    await act(async () => status.resolve(statusResponse(canceled, SNAPSHOT_ID, '"2"', false, 2)));

    await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

// unmounted first, so that reconnecting does not let a view report into the next test
function reconnectUnmounted() {
  cleanup();
  setOnline(true);
}

describe("offline", () => {
  afterEach(() => {
    vi.useRealTimers();
    reconnectUnmounted();
  });

  const views = [
    ["the flight page", FLIGHT_PATH],
    ["the list", "/"],
  ] as const;

  const UNKNOWN = /^Result unknown$/;

  function expectUnknown(container: HTMLElement) {
    expect(greens(container)).toBe(0);
    expect(screen.getByText(UNKNOWN)).toBeInTheDocument();
    expect(screen.queryByText("Refreshing")).not.toBeInTheDocument();
    expect(container.querySelector(".animate-spin")).toBeNull();
  }

  async function reconnectCanceled(view: ReturnType<typeof serve>, job: BriefingJob) {
    view.server.flight = detail({ ...job, state: "canceled" }, greenSnapshot(), false, 2);
    act(() => setOnline(true));
    await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0), { timeout: 3_000 });
    expect(screen.queryByText(UNKNOWN)).not.toBeInTheDocument();
  }

  test.each(views)("keeps a doubted run stale on %s", async (_name, path) => {
    const job = makeRun("running", OLD());
    let isHeld = true;
    const view = serve(detail(job, greenSnapshot()), path, (_request, requestPath) =>
      isHeld && requestPath.endsWith("/briefing-status") ? deferred().promise : undefined,
    );
    expect((await screen.findAllByText("was GREEN")).length).toBeGreaterThan(0);

    act(() => setOnline(false));

    await waitFor(() => expectUnknown(view.container));
    isHeld = false;
    await reconnectCanceled(view, job);
  });

  test.each(views)("degrades a run which passes its end offline on %s", async (_name, path) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 1 min before expires_at
    const job = makeRun("running", { enqueued_at: fromNow(-5) });
    const view = serve(detail(job, greenSnapshot()), path);
    await screen.findByText(/^(Refreshing|Taking longer than expected)$/, { selector: "p, span" });
    await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0));

    act(() => setOnline(false));
    expect(greens(view.container)).toBeGreaterThan(0);

    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expectUnknown(view.container);
    await reconnectCanceled(view, job);
  });
});

describe("the not checked list of a flight without a briefing", () => {
  test.each([
    ["running", "Not yet available"],
    ["canceled", "Missing"],
  ] as const)("names every check which did not run, %s", async (state, reason) => {
    open(detail(makeRun(state), null));

    await screen.findByText("Weather at LZA1 against your minima");
    const list = screen.getByRole("region", { name: "Not checked" });

    for (const item of [
      "Weather at LZA1 against your minima",
      "Crosswind, tailwind, surface wind and gust spread at LZA1",
      "Daylight at LZA1",
    ]) {
      expect(within(list).getByText(item)).toBeInTheDocument();
    }
    expect(within(list).getAllByText(reason)).toHaveLength(3);
  });
});

describe("a status answer while the other reads do not succeed", () => {
  test("takes GREEN from a list row on another snapshot", async () => {
    const job = makeRun("running");
    const status = deferred();
    let isListRead = false;
    const view = serve(detail(job, greenSnapshot()), "/", (_request, path) => {
      if (path.endsWith("/briefing-status")) {
        return status.promise;
      }
      if (path === "/api/flights" && isListRead) {
        return deferred().promise;
      }
      isListRead ||= path === "/api/flights";
      return undefined;
    });
    await screen.findByText("● GREEN");

    await act(async () => status.resolve(statusResponse(job, NEWER_ID, '"2"', false, 2)));

    await waitFor(() => expect(greens(view.container)).toBe(0), { timeout: 3_000 });
  });

  test("reloads a flight whose run reports another snapshot while still active", async () => {
    const job = makeRun("running");
    const view = serve(detail(job, greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (!path.endsWith("/briefing-status")) {
        return undefined;
      }
      view.server.flight = detail(job, redSnapshot(), false, 2);
      return statusResponse(job, NEWER_ID, '"2"', false, 2);
    });
    await screen.findAllByText("● GREEN");

    await expectRed();
  });
});

describe("a device clock which steps back during a run", () => {
  afterEach(() => {
    vi.useRealTimers();
    reconnectUnmounted();
  });

  test.each([
    ["the flight page", FLIGHT_PATH],
    ["the list", "/"],
  ])("still ends the limit offline on %s", async (_name, path) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // older than the stepped clock, so that the snapshot does not look like a future one
    const snapshot = {
      ...greenSnapshot(),
      created_at: fromNow(-90),
      oldest_input_at: fromNow(-91),
    };
    const view = serve(detail(makeRun("running"), snapshot), path);
    await screen.findByText("Refreshing", { selector: "p, span" });
    await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0));

    vi.setSystemTime(Date.now() - 3_600_000);
    act(() => setOnline(false));
    await act(() => vi.advanceTimersByTimeAsync(121_000));

    expect(greens(view.container)).toBe(0);
    expect(screen.getByText(/^Result unknown$|refresh is unknown/)).toBeInTheDocument();
    expect(screen.queryByText("Refreshing")).not.toBeInTheDocument();
  });
});

describe("unavailable reference data", () => {
  test.each([
    ["missing", "Missing"],
    ["expired", "Expired"],
    ["not_yet_effective", "Not yet effective"],
  ] as const)("is named as not checked without a snapshot, %s", async (status, label) => {
    open(detail(makeRun("running"), null), (_request, path) =>
      path === "/api/me" ? jsonResponse({ ...ME, default_seed_status: status }) : undefined,
    );

    const item = await screen.findByText("Aerodrome and runway reference data");

    expect(item.closest("li")).toHaveTextContent(label);
  });

  test("is named as expired past its end while the server still says ok", async () => {
    // the device clock runs a day behind the server, which is past the end
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2027-01-20T12:00:00Z"));
    open(detail(makeRun("running"), null), (_request, path) =>
      path === "/api/me" ? jsonResponse({ ...ME, default_seed_valid_to: "2027-01-20" }) : undefined,
    );
    serveServerTime("2027-01-21T12:00:00Z");

    const item = await screen.findByText("Aerodrome and runway reference data");

    expect(item.closest("li")).toHaveTextContent("Expired");
  });

  test("is not listed while the reference data is ok", async () => {
    open(detail(makeRun("running"), null));

    await screen.findByText("Daylight at LZA1");

    expect(screen.queryByText("Aerodrome and runway reference data")).not.toBeInTheDocument();
  });
});

describe("the offline banner", () => {
  afterEach(reconnectUnmounted);

  const AFTER_RECONNECT_CHECK = "The app checks the status after you reconnect.";

  async function offlineBanner(flight: FlightDetail) {
    serve(flight, FLIGHT_PATH, (_request, path) =>
      path.endsWith("/briefing-status") ? deferred().promise : undefined,
    );
    await screen.findByRole("heading", { name: TITLE });
    await screen.findAllByText("was GREEN");
    act(() => setOnline(false));
    return screen.findByText(/^Offline.*[Cc]ached/);
  }

  test("says the result is unknown for a run past the limit", async () => {
    const job = makeRun("running", OLD());

    const banner = await offlineBanner(detail(job, greenSnapshot()));

    expect(banner).toHaveTextContent('Cached GREEN ratings read "was GREEN".');
    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(screen.getByText((text) => text.endsWith(AFTER_RECONNECT_CHECK))).toBeInTheDocument();
    expect(banner).not.toHaveTextContent("failed");
  });

  test("blames the run in doubt and not the earlier failed refresh", async () => {
    const job = makeRun("running", OLD());

    const banner = await offlineBanner(detail(job, greenSnapshot(), true));

    expect(banner).toHaveTextContent('Cached GREEN ratings read "was GREEN".');
    expect(banner).not.toHaveTextContent("failed");
    expect(screen.getByText("Result unknown")).toBeInTheDocument();
  });

  test("says that the last refresh failed where the server does not confirm it", async () => {
    const job = makeRun("running", OLD());

    const banner = await offlineBanner(unconfirmed(detail(job, greenSnapshot(), true)));

    expect(banner).toHaveTextContent("Last refresh failed");
    expect(screen.getByText("Result unknown")).toBeInTheDocument();
  });
});

const FAILED_TITLE = "Could not refresh the briefing.";
const STALE_SENTENCE = /GREEN ratings read "was GREEN"/;

function timedOut(): Response {
  throw Object.assign(new Error("Request timed out."), { name: "TimeoutError" });
}

describe("page and list on an unknown result", () => {
  async function expectRefreshing(
    view: ReturnType<typeof serve>,
    isDegraded = true,
    pageTitle = "Refreshing",
  ) {
    const expectRating = () =>
      isDegraded
        ? expect(greens(view.container)).toBe(0)
        : expect(greens(view.container)).toBeGreaterThan(0);
    expect(await screen.findByText(pageTitle, { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByText("Result unknown")).not.toBeInTheDocument();
    expectRating();
    await view.goTo("/");
    expect(await screen.findByText("Refreshing", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText("Result unknown")).not.toBeInTheDocument();
    expectRating();
  }

  test("stay unknown after a status check past the end", async () => {
    let polls = 0;
    const view = serve(
      detail(makeRun("running", OLD()), greenSnapshot()),
      FLIGHT_PATH,
      (_request, path) => {
        if (!path.endsWith("/briefing-status")) {
          return undefined;
        }
        polls += 1;
        return polls > 1 ? deferred().promise : undefined;
      },
    );

    await view.user.click(await findButton("Check status"));

    await waitFor(() => expect(polls).toBe(2));
    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
    await view.goTo("/");
    expect(await screen.findByText("Result unknown")).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });

  test("agree after a refresh request timeout which left a run", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request) => {
      if (request.method !== "POST") {
        return undefined;
      }
      view.server.flight = detail(makeRun("queued"), greenSnapshot(), false, 2);
      return timedOut();
    });

    await view.user.click(await findButton("Refresh"));

    await expectRefreshing(view, false);
  });

  test("agree while the first status request of a doubted run is pending", async () => {
    const view = serve(
      detail(makeRun("running", OLD()), greenSnapshot()),
      FLIGHT_PATH,
      (_request, path) => (path.endsWith("/briefing-status") ? deferred().promise : undefined),
    );

    await expectRefreshing(view, true, "Taking longer than expected");
  });
});

describe("a paused run", () => {
  afterEach(reconnectUnmounted);

  const AFTER_RECONNECT = /checks the status after you reconnect/;
  const AFTER_SIGN_IN = /checks the status after you sign in again/;
  const signedOut = (_request: Request, path: string) =>
    path.endsWith("/briefing-status") ? jsonResponse({ message: "expired" }, 401) : undefined;

  function expectStill(container: HTMLElement) {
    expect(container.querySelector(".animate-spin")).toBeNull();
    expect(screen.queryByRole("button", { name: "Refreshing" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refreshing..." })).not.toBeInTheDocument();
  }

  test.each([
    ["a briefing", greenSnapshot()],
    ["no briefing", null],
  ])("stops spinning offline with %s", async (_name, snapshot) => {
    const view = serve(detail(makeRun("running"), snapshot), FLIGHT_PATH);
    await findButton("Cancel");

    act(() => setOnline(false));

    expect(await screen.findByText(AFTER_RECONNECT)).toBeInTheDocument();
    expectStill(view.container);
    await view.goTo("/");
    await screen.findByText(TITLE);
    expectStill(view.container);
  });

  test.each([
    ["a briefing", greenSnapshot()],
    ["no briefing", null],
  ])("stops spinning after a 401 with %s", async (_name, snapshot) => {
    const view = serve(detail(makeRun("running"), snapshot), FLIGHT_PATH, signedOut);

    expect(await screen.findByText(AFTER_SIGN_IN, {}, { timeout: 4_000 })).toBeInTheDocument();
    expectStill(view.container);
    await view.goTo("/");
    await screen.findByText(TITLE);
    expectStill(view.container);
  });

  test("disables the status check of a signed out pilot", async () => {
    serve(detail(makeRun("running", OLD()), greenSnapshot()), FLIGHT_PATH, signedOut);

    expect(await screen.findByText(AFTER_SIGN_IN)).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Check status" })).toBeDisabled();
  });

  test("disables loading again for a signed out pilot", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isEnded = false;
    serve(detail(makeRun("running"), greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (path.endsWith("/briefing-status")) {
        isEnded = true;
        return statusResponse(makeRun("succeeded"), NEWER_ID, '"2"', false, 2);
      }
      return isEnded && path === API_PATH ? jsonResponse({ message: "expired" }, 401) : undefined;
    });

    await screen.findByText("Loading the new briefing", {}, { timeout: 3_000 });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Load again" })).toHaveAttribute(
        "aria-disabled",
        "true",
      ),
    );
  });
});

describe("offline notices", () => {
  afterEach(reconnectUnmounted);

  test("name no cached briefing without one", async () => {
    serve(detail(makeRun("running"), null), FLIGHT_PATH);
    await findButton("Cancel");

    act(() => setOnline(false));

    expect(
      await screen.findByText("Offline. Reconnect to check the weather or update the status."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/cached briefing/)).not.toBeInTheDocument();
  });

  test("keep the unknown result notice of a briefing", async () => {
    serve(detail(makeRun("running", OLD()), greenSnapshot()), FLIGHT_PATH);
    await findButton("Check status");

    act(() => setOnline(false));

    await screen.findByText(/^Offline.*Cached GREEN ratings read "was GREEN"/);
    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check status" })).toBeDisabled();
  });
});

describe("the delete dialog offline", () => {
  afterEach(() => setOnline(true));

  test("cannot delete, and says why", async () => {
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH);
    await view.user.click(await findButton(`Delete ${TITLE}`));
    const dialog = await screen.findByRole("dialog");

    act(() => setOnline(false));

    expect(within(dialog).getByRole("button", { name: "Delete flight" })).toBeDisabled();
    expect(within(dialog).getByText("Reconnect to delete this flight.")).toBeInTheDocument();
  });
});

describe("the refresh buttons", () => {
  const card = () => screen.getByRole("region", { name: "Before you go" });

  test("do not spin once the result is unknown", async () => {
    serve(detail(makeRun("running", OLD()), greenSnapshot()), FLIGHT_PATH);
    await findButton("Check status");

    expect(within(card()).getByRole("button", { name: "Refresh weather" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh" })).toHaveAttribute("title", "Refresh");
  });

  test("say below the lower one that a check is running", async () => {
    serve(detail(makeRun("running"), greenSnapshot()), FLIGHT_PATH);

    expect(
      await within(await screen.findByRole("region", { name: "Before you go" })).findByText(
        "A check is already running.",
      ),
    ).toBeInTheDocument();
  });

  test("count a cooldown down and stay disabled until it ends", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request) =>
      request.method === "POST"
        ? jsonResponse({ message: "too soon", code: "refresh_cooldown" }, 429, {
            "Retry-After": "2",
          })
        : undefined,
    );

    await view.user.click(await findButton("Refresh"));

    const title = await screen.findByText("The weather was just checked.");
    const notice = title.closest<HTMLElement>('[data-slot="run-notice"]') as HTMLElement;
    for (const part of [notice, card()]) {
      expect(within(part).getByText("Refresh is possible again in 2 s.")).not.toHaveAttribute(
        "role",
      );
    }
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(within(card()).getByRole("button", { name: "Refresh weather" })).toBeDisabled();
    await waitFor(() => expect(title.closest('[data-slot="run-notice"]')).toHaveFocus());
    await within(card()).findByText("Refresh is possible again in 1 s.", {}, { timeout: 2_000 });
    expect(within(notice).getByText("Refresh is possible again in 1 s.")).toBeInTheDocument();
    expect(title).toHaveTextContent(/^The weather was just checked\.$/);
    await waitFor(() => expect(screen.queryByText(/possible again/)).not.toBeInTheDocument(), {
      timeout: 2_000,
    });
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  test("are disabled by a cooldown without a briefing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(null, null), FLIGHT_PATH, (request) =>
      request.method === "POST"
        ? jsonResponse({ message: "too soon", code: "refresh_cooldown" }, 429, {
            "Retry-After": "12",
          })
        : undefined,
    );

    await view.user.click(await findButton("Check weather"));
    await screen.findByText(/possible again/);

    expect(screen.getByRole("button", { name: "Check weather" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
  });

  test("are disabled while a newer briefing is loading", async () => {
    let isEnded = false;
    serve(detail(makeRun("running"), greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (path.endsWith("/briefing-status")) {
        isEnded = true;
        return statusResponse(makeRun("succeeded"), NEWER_ID, '"2"', false, 2);
      }
      return isEnded && path === API_PATH ? deferred().promise : undefined;
    });

    await screen.findByText("Loading the new briefing", {}, { timeout: 3_000 });

    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    expect(within(card()).getByRole("button", { name: "Refresh weather" })).toBeDisabled();
  });
});

describe("messages of a failed refresh", () => {
  test("say once that GREEN is stale after a canceled retry", async () => {
    open(unconfirmed(detail(makeRun("canceled"), greenSnapshot(), true)));

    await findButton("Close");

    expect(screen.getAllByText(STALE_SENTENCE)).toHaveLength(1);
    expect(screen.getByText("The previous briefing is not confirmed.")).toBeInTheDocument();
  });

  test("come inline only, without a toast", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request) =>
      request.method === "POST"
        ? jsonResponse({ message: "queue full", code: "briefing_queue_full" }, 503)
        : undefined,
    );

    await view.user.click(await findButton("Refresh"));
    await screen.findByRole("alert");

    expect(screen.getAllByText(/The briefing queue is full/)).toHaveLength(1);
  });

  test("show a check which did not start as an error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(detail(null, null), FLIGHT_PATH, (request) =>
      request.method === "POST" ? jsonResponse({ message: "boom" }, 500) : undefined,
    );

    await view.user.click(await findButton("Check weather"));

    const title = await screen.findByText("Could not start the check.");
    expect(title.closest('[data-slot="run-notice"]')).toHaveClass("bg-destructive/10");
  });

  test("keep the note of a failed refresh beside a failed read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isBroken = false;
    const view = serve(
      detail(makeRun("running"), greenSnapshot(), true),
      FLIGHT_PATH,
      (request, path) => {
        if (path.endsWith("/briefing-status")) {
          isBroken = true;
          return statusResponse(makeRun("failed"), SNAPSHOT_ID, '"2"', true, 2);
        }
        return isBroken && request.method === "GET" && path === API_PATH
          ? jsonResponse({ message: "boom" }, 500)
          : undefined;
      },
    );
    await waitFor(() => expect(isBroken).toBe(true), { timeout: 3_000 });
    await screen.findByRole("alert");
    // the read is tried once more before it counts as failed
    await waitFor(
      () =>
        expect(view.queryClient.getQueryState(flightDetailQueryKey(FLIGHT_ID))?.status).toBe(
          "error",
        ),
      { timeout: 3_000 },
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the briefing");
    expect(screen.getByText(FAILED_NOTE)).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });

  test("give no departure warning without a briefing", async () => {
    open({ ...detail(makeRun("canceled"), null), etd_utc: fromNow(-5) });

    await findButton("Check weather");

    expect(screen.queryByText(/departure time has passed/)).not.toBeInTheDocument();
  });
});

describe("an accepted answer", () => {
  test.each([
    ["200", () => jsonResponse({ flight: detail(null, greenSnapshot()) }, 200)],
    ["202 without a flight", () => jsonResponse({ already_running: false }, 202)],
  ])("is not a %s on refresh", async (_name, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let reads = 0;
    const view = serve(detail(null, greenSnapshot()), FLIGHT_PATH, (request, path) => {
      reads += request.method === "GET" && path === API_PATH ? 1 : 0;
      return request.method === "POST" ? answer() : undefined;
    });

    await view.user.click(await findButton("Refresh"));

    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED_TITLE);
    await waitFor(() => expect(reads).toBe(2));
    expect(greens(view.container)).toBeGreaterThan(0);
  });
});

describe("details of a run", () => {
  const one = () => ({
    stage: "fetching" as const,
    stations: [{ icao: "LZA1", status: "done" as const }],
  });

  test.each([
    ["a briefing", greenSnapshot()],
    ["no briefing", null],
  ])("keep the stations past the end with %s", async (_name, snapshot) => {
    open(detail(makeRun("running", { ...OLD(), progress: one() }), snapshot));
    await findButton("Check status");

    expect(await findButton("1 of 1 station finished Details")).toBeInTheDocument();
  });

  test("share the breadcrumb without a briefing", async () => {
    open(detail(null, null));
    await findButton("Check weather");

    const header = screen.getByRole("heading", { name: TITLE }).parentElement as HTMLElement;

    expect(within(header).getByRole("link", { name: "Quick Check" })).toBeInTheDocument();
  });

  test("show that a cancel is pending", async () => {
    const view = serve(detail(makeRun("running"), greenSnapshot()), FLIGHT_PATH, (request) =>
      request.method === "POST" ? deferred().promise : undefined,
    );

    await view.user.click(await findButton("Cancel"));

    expect(await findButton("Canceling...")).toBeDisabled();
  });

  test("spin in the list while refreshing", async () => {
    const view = open(detail(makeRun("running"), greenSnapshot()), undefined, "/");

    const label = await screen.findByText("Refreshing");

    expect(label.querySelector(".animate-spin")).not.toBeNull();
    expect(label).toHaveClass("whitespace-nowrap");
    expect(view.container.querySelector(".animate-spin")).toHaveClass("motion-reduce:animate-none");
  });

  test.each([
    ["Refresh failed", makeRun("expired"), greenSnapshot(), true],
    ["Could not check", makeRun("failed"), null, false],
    ["Result unknown", makeRun("running", OLD()), greenSnapshot(), false],
  ])("stress %s in the list", async (label, job, snapshot, refreshFailed) => {
    open(detail(job, snapshot, refreshFailed), undefined, "/");

    expect(await screen.findByText(label)).toHaveClass("font-semibold", "text-foreground");
  });
});

describe("a canceled run after the limit", () => {
  test("restores GREEN, as a cancel before the limit does", async () => {
    const job = makeRun("running", OLD());
    const view = serve(detail(job, greenSnapshot()), FLIGHT_PATH, (request) => {
      if (!request.url.endsWith("/cancel")) {
        return undefined;
      }
      view.server.flight = detail({ ...job, state: "canceled" }, greenSnapshot(), false, 2);
      return statusResponse({ ...job, state: "canceled" }, SNAPSHOT_ID, '"3"', false, 2);
    });
    await findButton("Check status");
    expect(greens(view.container)).toBe(0);

    await view.user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

const MINUTE_MS = 60_000;

// every answer of this server carries its own clock
function serverAhead(flight: FlightDetail, aheadMs: number, path: string) {
  const headers = () => ({ Date: new Date(Date.now() + aheadMs).toUTCString() });
  return serve(flight, path, (request, requestPath) => {
    if (request.method !== "GET") {
      return undefined;
    }
    if (requestPath === "/api/flights") {
      return jsonResponse({ has_more: false, items: [summary(flight)] }, 200, headers());
    }
    return requestPath === API_PATH ? jsonResponse(flight, 200, headers()) : undefined;
  });
}

function expiringSnapshot(inMinutes: number): BriefingSnapshotDetail {
  const snapshot = greenSnapshot();
  return {
    ...snapshot,
    findings: snapshot.findings.map((finding) => ({ ...finding, stale_at: fromNow(inMinutes) })),
  };
}

describe("a device clock behind the server", () => {
  test.each([
    ["the flight page", FLIGHT_PATH],
    ["the list", "/"],
  ])("shows no GREEN and says so on %s", async (_name, path) => {
    const view = serverAhead(detail(null, expiringSnapshot(10)), 20 * MINUTE_MS, path);

    expect((await screen.findAllByText(/Device clock (appears )?behind/)).length).toBeGreaterThan(
      0,
    );
    expect(greens(view.container)).toBe(0);
  });

  test("rates by the server's time within the tolerance", async () => {
    const view = serverAhead(detail(null, expiringSnapshot(0.5)), MINUTE_MS, FLIGHT_PATH);

    expect((await screen.findAllByText("was GREEN")).length).toBeGreaterThan(0);
    expect(greens(view.container)).toBe(0);
    expect(screen.queryByText(/Device clock appears behind/)).not.toBeInTheDocument();
  });

  test("rates a list row by the server's time", async () => {
    const flight = detail(null, greenSnapshot());
    const item = { ...summary(flight), earliest_stale_at: fromNow(0.5) };
    const view = open(
      flight,
      (_request, path) =>
        path === "/api/flights"
          ? jsonResponse({ has_more: false, items: [item] }, 200, {
              Date: new Date(Date.now() + MINUTE_MS).toUTCString(),
            })
          : undefined,
      "/",
    );

    expect(await screen.findByText("was GREEN")).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });
});

describe("a passed limit which is derived from the run", () => {
  afterEach(() => {
    vi.useRealTimers();
    reconnectUnmounted();
  });

  test("keeps GREEN stale during a status check", async () => {
    let polls = 0;
    const view = serve(
      detail(makeRun("running", OLD()), greenSnapshot()),
      FLIGHT_PATH,
      (_request, path) => {
        if (!path.endsWith("/briefing-status")) {
          return undefined;
        }
        polls += 1;
        return polls > 1 ? deferred().promise : undefined;
      },
    );

    await view.user.click(await findButton("Check status"));

    await waitFor(() => expect(polls).toBe(2));
    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
    await view.goTo("/");
    await screen.findByText(TITLE);
    expect(greens(view.container)).toBe(0);
  });

  test("keeps GREEN stale offline from page to list after the clock was set back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const snapshot = {
      ...greenSnapshot(),
      created_at: fromNow(-90),
      oldest_input_at: fromNow(-91),
    };
    const view = serve(detail(makeRun("running"), snapshot), "/");
    // read while online: an answer which arrives later would confirm the run again
    await screen.findByText("Refreshing", { selector: "span" });
    await view.goTo(FLIGHT_PATH);
    await findButton("Cancel");
    act(() => setOnline(false));
    await act(() => vi.advanceTimersByTimeAsync(121_000));
    vi.setSystemTime(Date.now() - 3_600_000);

    await view.goTo("/");

    expect(await screen.findByText("Result unknown")).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });
});

describe("a 401 while a run is followed", () => {
  const expired = () => jsonResponse({ message: "expired" }, 401);

  test("of another request stops the spinners at once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = serve(
      detail(makeRun("running"), greenSnapshot()),
      FLIGHT_PATH,
      (request, path) => {
        if (path.endsWith("/briefing-status")) {
          return deferred().promise;
        }
        return request.method === "POST" && path.endsWith("/mark") ? expired() : undefined;
      },
    );

    await view.user.click(await findButton("Briefed, going with this"));

    expect(await screen.findByText(/after you sign in again/)).toBeInTheDocument();
    expect(view.container.querySelector("[data-slot='run-notice'] .animate-spin")).toBeNull();
  });

  test("asks for the session on focus and leaves the result unknown", async () => {
    let sessions = 0;
    let polls = 0;
    let isSignedIn = false;
    serve(detail(makeRun("running", OLD()), greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (path === "/api/me") {
        sessions += 1;
        return sessions === 1 || isSignedIn ? jsonResponse(ME) : expired();
      }
      if (!path.endsWith("/briefing-status")) {
        return undefined;
      }
      polls += 1;
      return isSignedIn ? undefined : expired();
    });
    await screen.findByText(/after you sign in again/);

    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(sessions).toBeGreaterThan(1));

    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(polls).toBe(1);

    isSignedIn = true;
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(polls).toBeGreaterThan(1));
    expect(screen.queryByText(/after you sign in again/)).not.toBeInTheDocument();
  });
});

describe("a first check which is being started or canceled", () => {
  test("says that it starts, without an error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let posts = 0;
    const view = serve(detail(null, null), FLIGHT_PATH, (request) => {
      if (request.method !== "POST") {
        return undefined;
      }
      posts += 1;
      return posts === 1 ? jsonResponse({ message: "boom" }, 500) : deferred().promise;
    });
    await view.user.click(await findButton("Check weather"));
    await screen.findByText("Could not start the check.");

    await view.user.click(await findButton("Check weather"));

    expect(await screen.findByText("Starting the check.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Checking weather");
    expect(screen.getByRole("status").querySelector(".animate-spin")).not.toBeNull();
    expect(screen.queryByText("Could not start the check.")).not.toBeInTheDocument();
  });

  test("does not reload after a cancel which was answered with 401", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let reads = 0;
    const view = serve(detail(makeRun("running"), null), FLIGHT_PATH, (request, path) => {
      reads += request.method === "GET" && path === API_PATH ? 1 : 0;
      if (path.endsWith("/briefing-status")) {
        return deferred().promise;
      }
      return request.method === "POST" ? jsonResponse({ message: "expired" }, 401) : undefined;
    });

    await view.user.click(await findButton("Cancel"));
    await waitFor(() => expect(view.queryClient.isMutating()).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(reads).toBe(1);
    // the session banner says it
    expect(screen.queryByText("Could not cancel the check.")).not.toBeInTheDocument();
  });
});

describe("a refresh which is not accepted after a failed read", () => {
  // no read succeeds after the retry, which would end the retrying by itself
  async function retryFailed(answer: () => Response | Promise<Response>) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isAsked = false;
    const view = open(detail(null, greenSnapshot()), (request, path) => {
      if (request.method === "POST" && path.endsWith("/refresh")) {
        isAsked = true;
        return answer();
      }
      // ends with the test, or its offline listener would reach into the next one
      return isAsked && path === `/api/flights/${FLIGHT_ID}`
        ? new Promise<Response>((_, reject) => {
            request.signal.addEventListener("abort", () => reject(request.signal.reason));
          })
        : undefined;
    });
    await screen.findAllByText("● GREEN");
    act(() => recordFlightOnlineFailure(FLIGHT_ID, "error", "failed"));
    await view.user.click(await findButton("Refresh"));
    await waitFor(() => expect(view.posts).toHaveLength(1));
    return view;
  }

  test("does not stay on retrying after a 429", async () => {
    await retryFailed(() =>
      jsonResponse({ message: "cooldown", code: "refresh_cooldown" }, 429, { "Retry-After": "30" }),
    );

    await waitFor(() => expect(getFlightFailureState(FLIGHT_ID)?.retrying).toBe(false));
  });

  test("does not stay on retrying after an offline abort", async () => {
    await retryFailed(() => new Promise<Response>(() => {}));
    expect(getFlightFailureState(FLIGHT_ID)?.retrying).toBe(true);

    act(() => setOnline(false));

    await waitFor(() => expect(getFlightFailureState(FLIGHT_ID)?.retrying).toBe(false));
    reconnectUnmounted();
  });
});

describe("Retry on the error banner", () => {
  test.each([
    ["a failed read", detail(null, greenSnapshot()), `/api/flights/${FLIGHT_ID}`],
    [
      "an unconfirmed failed refresh",
      unconfirmed(detail(makeRun("failed"), greenSnapshot(), true)),
      `/api/flights/${FLIGHT_ID}/refresh`,
    ],
  ])("is disabled and keeps GREEN stale while it runs after %s", async (name, flight, held) => {
    let isHeld = false;
    const view = open(flight, (request, path) =>
      isHeld && path === held
        ? new Promise<Response>((_, reject) => {
            request.signal.addEventListener("abort", () => reject(request.signal.reason));
          })
        : undefined,
    );
    await screen.findByRole("heading", { name: TITLE });
    if (name === "a failed read") {
      act(() => recordFlightOnlineFailure(FLIGHT_ID, "error", "failed"));
    }
    isHeld = true;

    await view.user.click(await findButton("Retry"));

    expect(await findButton("Retrying...")).toHaveAttribute("aria-disabled", "true");
    expect(greens(view.container)).toBe(0);
  });
});

const SLOW = "Taking longer than expected";
const CONTINUES = /You can leave this page; the check continues\./;

describe("the notices of a run without a final state", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    vi.useRealTimers();
    reconnectUnmounted();
  });

  // nothing changes in the answers meanwhile
  const unchanged = (_request: Request, path: string) =>
    path.endsWith("/briefing-status") ? new Response(null, { status: 304 }) : undefined;
  const queued = (secondsAgo: number) =>
    makeRun("running", { enqueued_at: fromNow(-secondsAgo / 60) });

  test.each([
    ["a refresh", greenSnapshot(), "Refreshing"],
    ["a first check", null, "Checking weather"],
  ])("says so after 1 min for %s, once, and keeps the focus", async (_name, snapshot, title) => {
    const view = serve(detail(queued(50), snapshot), FLIGHT_PATH, unchanged);
    const cancel = await findButton("Cancel");
    const announced = screen.getByText(title, { selector: "[role='status']" });
    expect(screen.queryByRole("link", { name: "Open Activity" })).not.toBeInTheDocument();
    cancel.focus();

    await act(() => vi.advanceTimersByTimeAsync(10_000));

    // the same live region, so that only the new title is read out
    expect(announced).toHaveTextContent(SLOW);
    expect(screen.getByText(CONTINUES)).not.toHaveAttribute("role");
    expect(screen.getByRole("link", { name: "Open Activity" })).toHaveAttribute(
      "href",
      "/activity",
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBe(cancel);
    expect(cancel).toHaveFocus();
    if (snapshot) {
      expect(greens(view.container)).toBeGreaterThan(0);
    }
  });

  test("stays GREEN past 2 min while the run is confirmed, then shows the new briefing", async () => {
    let isDone = false;
    const job = queued(0);
    const view = serve(detail(job, greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (!(isDone && path.endsWith("/briefing-status"))) {
        return undefined;
      }
      const done = { ...job, state: "succeeded" as const };
      view.server.flight = detail(done, redSnapshot(), false, 3);
      return statusResponse(done, redSnapshot().id, '"3"', false, 3);
    });
    await findButton("Cancel");

    await act(() => vi.advanceTimersByTimeAsync(150_000));

    expect(screen.queryByText("Result unknown")).not.toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
    isDone = true;
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    await expectRed();
  });

  test("does not wait longer for the slow notice than a timer can", async () => {
    const timer = vi.spyOn(globalThis, "setTimeout");
    // queued in 30 days by the server, which a longer timer would take as at once
    serve(detail(queued(-30 * 86_400), greenSnapshot()), FLIGHT_PATH, unchanged);
    await findButton("Cancel");

    const longest = Math.max(...timer.mock.calls.map(([, ms]) => ms ?? 0));

    expect(longest).toBe(2_147_483_647);
    timer.mockRestore();
  });

  test("counts from the time the run was queued, on the server's clock", async () => {
    const view = serverAhead(detail(queued(5), greenSnapshot()), MINUTE_MS, FLIGHT_PATH);

    expect(await screen.findByText(SLOW)).toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });

  test("gives the lists no notice or link", async () => {
    serve(detail(queued(90), greenSnapshot()), "/", unchanged);

    expect(await screen.findByText("Refreshing")).toBeInTheDocument();
    expect(screen.queryByText(SLOW)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open Activity" })).not.toBeInTheDocument();
  });

  const failing = (_request: Request, path: string) =>
    path.endsWith("/briefing-status") ? jsonResponse({ message: "boom" }, 500) : undefined;
  const NOT_CONFIRMED = /The server has not confirmed the (refresh|check) for 2 minutes\./;

  test.each([
    [
      "a refresh",
      greenSnapshot(),
      'The server has not confirmed the refresh for 2 minutes. It may still finish. GREEN ratings read "was GREEN" until the server answers.',
    ],
    [
      "a first check",
      null,
      "The server has not confirmed the check for 2 minutes. It may still finish.",
    ],
  ])("says that %s is not confirmed after 2 min", async (_name, snapshot, text) => {
    const view = serve(detail(queued(0), snapshot), FLIGHT_PATH, failing);
    await findButton("Cancel");

    await act(() => vi.advanceTimersByTimeAsync(121_000));

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check status" })).toBeEnabled();
    expect(screen.queryByRole("link", { name: "Open Activity" })).not.toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
    await view.goTo("/");
    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    expect(screen.queryByText(NOT_CONFIRMED)).not.toBeInTheDocument();
  });

  test.each([
    [
      "a refresh",
      greenSnapshot(),
      'The refresh should have ended by now, but the server has not reported a result. GREEN ratings read "was GREEN" until the check ends.',
    ],
    [
      "a first check",
      null,
      "The check should have ended by now, but the server has not reported a result.",
    ],
  ])("says that %s should have ended", async (_name, snapshot, text) => {
    serve(detail(makeRun("running", OLD()), snapshot), FLIGHT_PATH);

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText(CONTINUES)).not.toBeInTheDocument();
  });

  test.each(["failed", "expired"] as const)("notes a slow run which %s", async (state) => {
    const run = queued(90);
    const view = serve(detail(run, greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (!path.endsWith("/briefing-status")) {
        return undefined;
      }
      view.server.flight = detail({ ...run, state }, greenSnapshot(), true, 2);
      return statusResponse({ ...run, state }, SNAPSHOT_ID, '"2"', true, 2);
    });
    await screen.findByText(SLOW);

    await act(() => vi.advanceTimersByTimeAsync(2_000));

    expect(await screen.findByText(FAILED_NOTE)).toBeInTheDocument();
    expect(await findButton("Refresh")).toBeEnabled();
    expect(screen.queryByText(SLOW)).not.toBeInTheDocument();
  });

  test("shows Result unknown in the list for a silent run while online", async () => {
    const view = serve(detail(queued(0), greenSnapshot()), "/", failing);
    await screen.findByText("Refreshing");

    await act(() => vi.advanceTimersByTimeAsync(121_000));

    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
  });

  const UNTIL_SUCCESS = 'GREEN ratings read "was GREEN" until a refresh succeeds.';

  test.each([
    ["silent", () => queued(0), failing],
    ["past its end", () => makeRun("running", OLD()), undefined],
  ])("promises no GREEN after an unconfirmed failed refresh, %s", async (_name, job, handler) => {
    serve(unconfirmed(detail(job(), greenSnapshot(), true)), FLIGHT_PATH, handler);
    await findButton("Cancel");

    await act(() => vi.advanceTimersByTimeAsync(121_000));

    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(screen.getByText((text) => text.endsWith(UNTIL_SUCCESS))).toBeInTheDocument();
    expect(screen.queryByText(/until the (server answers|check ends)/)).not.toBeInTheDocument();
  });

  const pending = (_request: Request, path: string) =>
    path.endsWith("/briefing-status") ? deferred().promise : undefined;

  test("names what ends the doubt while it asks about a run past its end", async () => {
    serve(detail(makeRun("running", OLD()), greenSnapshot()), FLIGHT_PATH, pending);

    expect(await screen.findByText(/"was GREEN" until the check ends\./)).toBeInTheDocument();
    expect(screen.queryByText("Result unknown")).not.toBeInTheDocument();
    expect(screen.queryByText(/until a refresh succeeds/)).not.toBeInTheDocument();
  });

  test("names what ends the doubt while it asks about a silent run", async () => {
    serve(detail(queued(0), greenSnapshot()), FLIGHT_PATH, pending);
    await findButton("Cancel");
    const now = performance.now.bind(performance);
    const slept = vi.spyOn(performance, "now").mockImplementation(() => now() + 150_000);

    await act(async () => void window.dispatchEvent(new Event("focus")));

    expect(screen.getByText(/"was GREEN" until the server answers\./)).toBeInTheDocument();
    expect(screen.queryByText(/until a refresh succeeds/)).not.toBeInTheDocument();
    slept.mockRestore();
  });

  test("names the failed read next to the unknown result", async () => {
    serve(detail(makeRun("running", OLD()), greenSnapshot()), FLIGHT_PATH);
    await screen.findByText(/"was GREEN" until the check ends\./);

    act(() => recordFlightOnlineFailure(FLIGHT_ID, "error", "Could not load the briefing."));

    expect(
      screen.getByText(/has not reported a result\..*until the briefing is loaded again\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/until the check ends/)).not.toBeInTheDocument();
  });

  test("names the end of the run while it asks about an offline end", async () => {
    let isHeld = false;
    const view = serve(detail(queued(0), greenSnapshot()), FLIGHT_PATH, (_request, path) =>
      isHeld && path.endsWith("/briefing-status") ? deferred().promise : undefined,
    );
    await findButton("Cancel");
    await view.goTo("/activity");
    act(() => setOnline(false));
    await act(() => vi.advanceTimersByTimeAsync(370_000));
    isHeld = true;
    await act(async () => setOnline(true));

    await view.goTo(FLIGHT_PATH);

    expect(await screen.findByText(/"was GREEN" until the check ends\./)).toBeInTheDocument();
    expect(screen.queryByText(/until the server answers/)).not.toBeInTheDocument();
  });

  const NO_ANSWER = "The server did not answer. Try again.";
  const STILL_RUNNING = {
    refresh:
      "The server still reports the refresh as running. You can cancel it and refresh again.",
    check: "The server still reports the check as running. You can cancel it and check again.",
  };

  test.each([
    ["a refresh", greenSnapshot(), STILL_RUNNING.refresh, "Refresh"],
    ["a first check", null, STILL_RUNNING.check, "Try again"],
  ])("says what a status check of %s brought", async (_name, snapshot, running, again) => {
    const job = makeRun("running", OLD());
    let next: (() => Response | Promise<Response>) | null = null;
    const view = serve(detail(job, snapshot), FLIGHT_PATH, (request, path) => {
      if (path.endsWith("/cancel")) {
        // the backend lets a run past its end expire
        const expired = { ...job, state: "expired" as const };
        view.server.flight = detail(expired, snapshot, true, 2);
        return statusResponse(expired, snapshot ? SNAPSHOT_ID : null, '"2"', true, 2);
      }
      return request.method === "GET" && path.endsWith("/briefing-status") ? next?.() : undefined;
    });
    const check = await findButton("Check status");
    const held = deferred();
    next = () => held.promise;

    check.focus();
    await view.user.click(check);

    expect(check).toHaveTextContent("Checking...");
    expect(check).toHaveAttribute("aria-disabled", "true");
    expect(check).toHaveFocus();
    next = () => jsonResponse({ message: "boom" }, 500);
    await act(async () => held.resolve(jsonResponse({ message: "boom" }, 500)));
    expect(await screen.findByText(NO_ANSWER)).toHaveAttribute("role", "status");
    expect(check).toHaveTextContent("Check status");

    next = () => new Response(null, { status: 304 });
    await view.user.click(check);
    expect(await screen.findByText(running)).toHaveAttribute("role", "status");
    expect(screen.queryByText(NO_ANSWER)).not.toBeInTheDocument();

    await view.user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText(running)).not.toBeInTheDocument());
    expect(await findButton(again)).toBeEnabled();
  });

  test("drops the sentence of a status check once a later request is answered", async () => {
    const job = makeRun("running", OLD());
    let next: (() => Response) | null = null;
    const view = serve(detail(job, greenSnapshot()), FLIGHT_PATH, (_request, path) =>
      path.endsWith("/briefing-status") ? next?.() : undefined,
    );
    const check = await findButton("Check status");
    next = () => jsonResponse({ message: "boom" }, 500);
    await view.user.click(check);
    await screen.findByText(NO_ANSWER);

    next = () => new Response(null, { status: 304 });
    await act(async () => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(screen.queryByText(NO_ANSWER)).not.toBeInTheDocument());
    expect(screen.getByText("Result unknown")).toBeInTheDocument();
    expect(screen.queryByText(STILL_RUNNING.refresh)).not.toBeInTheDocument();

    next = () => jsonResponse({ message: "boom" }, 500);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(screen.queryByText(NO_ANSWER)).not.toBeInTheDocument();
  });

  test("keeps what a status check brought through a later failed request", async () => {
    let next: (() => Response) | null = null;
    let failed = 0;
    serve(detail(makeRun("running", OLD()), greenSnapshot()), FLIGHT_PATH, (_request, path) =>
      path.endsWith("/briefing-status") ? next?.() : undefined,
    );
    const check = await findButton("Check status");
    next = () => new Response(null, { status: 304 });
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(check);
    await screen.findByText(STILL_RUNNING.refresh);

    next = () => {
      failed += 1;
      return jsonResponse({ message: "boom" }, 500);
    };
    await act(async () => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(failed).toBe(1));
    expect(screen.getByText(STILL_RUNNING.refresh)).toBeInTheDocument();
    expect(screen.queryByText(NO_ANSWER)).not.toBeInTheDocument();
  });

  test.each([
    ["shows its end", "expired", null],
    ["shows it as running", "running", STILL_RUNNING.refresh],
    ["fails", null, NO_ANSWER],
  ] as const)(
    "waits for the flight after a 404 of a status check, whose read %s",
    async (_name, state, sentence) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const job = makeRun("running", OLD());
      const read = deferred();
      let isGone = false;
      const view = serve(detail(job, greenSnapshot()), FLIGHT_PATH, (_request, path) => {
        if (!isGone) {
          return undefined;
        }
        if (path.endsWith("/briefing-status")) {
          return jsonResponse({ message: "gone" }, 404);
        }
        return path === API_PATH ? read.promise : undefined;
      });
      const check = await findButton("Check status");
      isGone = true;

      await view.user.click(check);

      expect(check).toHaveTextContent("Checking...");
      const isDone = state === "expired";
      const answer = state
        ? jsonResponse(detail({ ...job, state }, greenSnapshot(), isDone, isDone ? 2 : 1))
        : jsonResponse({ message: "boom" }, 500);
      await act(async () => read.resolve(answer));
      if (sentence) {
        // a failed read is tried again first
        const result = await screen.findByText(sentence, {}, { timeout: 5_000 });
        expect(result).toHaveAttribute("role", "status");
        expect(check).toHaveTextContent("Check status");
      } else {
        await waitFor(() => expect(check).not.toBeInTheDocument());
        expect(screen.queryByText(NO_ANSWER)).not.toBeInTheDocument();
      }
    },
  );

  test.each([
    ["succeeded", "Refresh"],
    ["failed", null],
  ] as const)(
    "keeps the focus on the page when a status check finds a run %s",
    async (state, to) => {
      const job = makeRun("running", OLD());
      const hasFailed = state === "failed";
      let isDone = false;
      const view = serve(detail(job, greenSnapshot()), FLIGHT_PATH, (_request, path) => {
        if (!isDone || !path.endsWith("/briefing-status")) {
          return undefined;
        }
        const done = { ...job, state };
        const snapshot = hasFailed ? greenSnapshot() : { ...greenSnapshot(), id: NEWER_ID };
        view.server.flight = detail(done, snapshot, hasFailed, 2);
        return statusResponse(done, snapshot.id, '"2"', hasFailed, 2);
      });
      const check = await findButton("Check status");
      isDone = true;

      await view.user.click(check);

      await waitFor(() => expect(check).not.toBeInTheDocument());
      await waitFor(() => expect(document.body).not.toHaveFocus());
      if (to) {
        await waitFor(() => expect(screen.getByRole("button", { name: to })).toHaveFocus());
      } else {
        expect(document.activeElement).toHaveTextContent(FAILED_NOTE);
      }
    },
  );

  test("keeps one notice and its focus from a refresh to an unknown result and back", async () => {
    let isBroken = false;
    serve(detail(queued(50), greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (!path.endsWith("/briefing-status")) {
        return undefined;
      }
      return isBroken ? jsonResponse({ message: "boom" }, 500) : undefined;
    });
    const cancel = await findButton("Cancel");
    const title = screen.getByText("Refreshing", { selector: "[role='status']" });
    cancel.focus();

    isBroken = true;
    await act(() => vi.advanceTimersByTimeAsync(121_000));
    expect(title).toHaveTextContent("Result unknown");
    expect(screen.getByRole("button", { name: "Cancel" })).toBe(cancel);
    expect(cancel).toHaveFocus();

    isBroken = false;
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(title).toHaveTextContent(SLOW);
    expect(cancel).toHaveFocus();
  });

  test.each([
    ["a refresh", greenSnapshot()],
    ["a first check", null],
  ])("moves the focus to the notice when its button goes, for %s", async (_name, snapshot) => {
    let isBroken = false;
    const view = serve(detail(queued(90), snapshot), FLIGHT_PATH, (_request, path) => {
      if (!path.endsWith("/briefing-status")) {
        return undefined;
      }
      return isBroken ? jsonResponse({ message: "boom" }, 500) : undefined;
    });
    const link = await screen.findByRole("link", { name: "Open Activity" });
    const notice = link.closest("[data-slot='run-notice']");
    link.focus();

    isBroken = true;
    await act(() => vi.advanceTimersByTimeAsync(121_000));
    expect(link).not.toBeInTheDocument();
    expect(notice).toHaveFocus();
    expect(greens(view.container)).toBe(0);

    screen.getByRole("button", { name: "Check status" }).focus();
    isBroken = false;
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(screen.queryByRole("button", { name: "Check status" })).not.toBeInTheDocument();
    expect(notice).toHaveFocus();
    expect(greens(view.container) > 0).toBe(snapshot !== null);
  });

  test("moves no focus when a button goes which did not have it", async () => {
    serve(detail(queued(90), greenSnapshot()), FLIGHT_PATH, failing);
    await screen.findByRole("link", { name: "Open Activity" });
    const elsewhere = screen.getByRole("button", { name: `Edit ${TITLE}` });
    elsewhere.focus();

    await act(() => vi.advanceTimersByTimeAsync(121_000));

    expect(elsewhere).toHaveFocus();
  });

  test("notes a run which expired while the device was offline", async () => {
    const run = queued(0);
    let isExpired = false;
    const view = serve(detail(run, greenSnapshot()), FLIGHT_PATH, (_request, path) => {
      if (!(isExpired && path.endsWith("/briefing-status"))) {
        return undefined;
      }
      const expired = { ...run, state: "expired" as const };
      view.server.flight = detail(expired, greenSnapshot(), true, 2);
      return statusResponse(expired, SNAPSHOT_ID, '"2"', true, 2);
    });
    await findButton("Cancel");
    act(() => setOnline(false));
    await act(() => vi.advanceTimersByTimeAsync(370_000));
    act(() => setOnline(true));
    isExpired = true;

    await act(() => vi.advanceTimersByTimeAsync(10_000));

    expect(await screen.findByText(FAILED_NOTE)).toBeInTheDocument();
  });

  test("marks an unknown first check as an error", async () => {
    serve(detail(makeRun("running", OLD()), null), FLIGHT_PATH);

    expect(await screen.findByText("Result unknown")).toHaveClass("text-destructive");
  });
});
