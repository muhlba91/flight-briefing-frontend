import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  type BriefingJob,
  type BriefingJobListItem,
  type Finding,
  type FlightDetail,
  type FlightSummary,
  getFlight,
  type MeResponse,
} from "@/api";
import { client } from "@/api/client.gen";
import { Toaster } from "@/components/ui/toast";
import { resetServerTime, setRequestTimeoutMs } from "@/lib/api-client";
import { AuthProvider } from "@/lib/auth";
import { saveFlight, withoutReplaced } from "@/lib/briefing-runs";
import {
  getFlightFailureState,
  getListFailureState,
  recordFlightOnlineFailure,
} from "@/lib/briefing-trust";
import { quickCheckSubmit, startQuickCheckSubmit } from "@/lib/flight-submit";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";
import { accepted, jsonResponse, makeRun, statusResponse } from "@/test/runs";

// the codes which the backend sends with a refused refresh
const CODES: Partial<Record<number, string>> = {
  429: "refresh_cooldown",
  503: "briefing_queue_full",
};
const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const OTHER_ID = "00000000-0000-4000-8000-000000000702";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000801";
const REFRESH_PATH = `/api/flights/${FLIGHT_ID}/refresh`;

const ME: MeResponse = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "activity-csrf-token",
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
  },
  has_unverified_aircraft: false,
  default_seed_status: "ok",
  default_seed_valid_to: "2999-12-31",
};

function fromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function item(
  job: BriefingJob,
  overrides?: Partial<BriefingJobListItem> & { id?: string; title?: string },
): BriefingJobListItem {
  const { id = FLIGHT_ID, title = "Quick check: LZA1", ...rest } = overrides ?? {};
  return {
    flight: {
      id,
      title,
      target_aerodrome: "LZA1",
      departure: null,
      destination: null,
      etd_utc: fromNow(120),
      version_floor: 0,
    },
    job,
    attempt: 1,
    retain_until: null,
    ...rest,
  };
}

function run(state: BriefingJob["state"], id: string, overrides?: Partial<BriefingJob>) {
  return makeRun(state, { id, ...overrides });
}

function greenCheck(staleAt: string): Finding {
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
    stale_at: staleAt,
    input_ids: [],
  };
}

function greenFlight(): FlightDetail {
  return {
    id: FLIGHT_ID,
    title: "Quick check: LZA1",
    target_aerodrome: "LZA1",
    departure: null,
    destination: null,
    etd_utc: fromNow(120),
    keep: false,
    created_at: fromNow(-10),
    updated_at: fromNow(-10),
    briefing_job: null,
    refreshing: false,
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: [],
    briefing_sequence: 1,
    version_floor: 0,
    change_since_mark: [],
    latest_snapshot: {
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
      findings: [greenCheck(fromNow(600))],
      not_checked: [],
      references: [],
      sources: [],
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
    earliest_stale_at: snapshot?.findings[0]?.stale_at ?? fromNow(600),
    has_exceeds_red: false,
    checked_in_time: false,
  };
}

function hang(request: Request): Promise<Response> {
  return new Promise((_resolve, reject) => {
    request.signal.addEventListener("abort", () => reject(request.signal.reason));
  });
}

type Handler = (request: Request, path: string) => Response | Promise<Response> | undefined;

function open(items: () => BriefingJobListItem[], handler?: Handler, path = "/activity") {
  const posts: string[] = [];
  const reads: string[] = [];
  const flight = greenFlight();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url, window.location.origin);
      if (request.method === "POST") {
        posts.push(url.pathname);
      } else if (url.pathname === "/api/briefing-jobs") {
        reads.push(url.search);
      }
      const handled = handler?.(request, url.pathname);
      if (handled) {
        return handled;
      }
      if (url.pathname === "/api/me") {
        return jsonResponse(ME);
      }
      if (url.pathname === "/api/briefing-jobs") {
        return jsonResponse({ has_more: false, items: items() });
      }
      if (url.pathname === "/api/flights") {
        return jsonResponse({ has_more: false, items: [summary(flight)] });
      }
      if (url.pathname === `/api/flights/${FLIGHT_ID}`) {
        return jsonResponse(flight);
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
  return { ...view, posts, reads, flight, goTo, queryClient, user: userEvent.setup() };
}

async function rows() {
  const list = await screen.findByRole("list", { name: "Recent checks" }, { timeout: 3_000 });
  return Array.from(list.children) as HTMLElement[];
}

function announcement(): string | null {
  return document.querySelector('p.sr-only[role="status"]')?.textContent ?? null;
}

async function retry(view: ReturnType<typeof open>) {
  await view.user.click(await screen.findByRole("button", { name: "Retry" }));
  await view.user.click(await screen.findByRole("button", { name: "Start check" }));
}

function greens(container: HTMLElement): number {
  return (
    container.querySelectorAll('[data-rating="green"]').length +
    screen.queryAllByText(/(● |\b\d+ )GREEN\b/).length
  );
}

afterEach(() => {
  setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the cause of a failed refresh", () => {
  test.each([
    ["weather_unavailable", "The weather service could not be reached."],
    ["internal_error", "The server hit an error."],
    ["lease_expired", "The refresh was interrupted."],
    ["worker_shutdown", "The refresh was interrupted."],
    ["inputs_changed", "The flight or its data changed during the refresh."],
    ["aerodrome_not_found", "An aerodrome is missing from the reference data."],
    ["a_later_code", "The check did not finish."],
  ])("is named for %s", async (code, text) => {
    open(() => [item(run("failed", "j1", { error_code: code as BriefingJob["error_code"] }))]);

    const [row] = await rows();

    expect(row).toHaveTextContent("Failed");
    expect(row).toHaveTextContent(text);
  });

  test("is named for an expired run, which stays `Timed out`", async () => {
    open(() => [item(run("expired", "j1"))]);

    const [row] = await rows();

    expect(row).toHaveTextContent("Timed out");
    expect(row).toHaveTextContent("The refresh took too long and was stopped.");
  });

  test("is not used for another run than a refresh", async () => {
    open(() => [item(run("failed", "j1", { trigger: "create", error_code: "internal_error" }))]);

    const [row] = await rows();

    expect(row).toHaveTextContent("The check stopped because of an internal error.");
  });
});

describe("the activity list", () => {
  test("says of an empty run that no weather was received, without a success mark", async () => {
    open(() => [
      item(
        run("succeeded", "j1", {
          trigger: "create",
          progress: {
            stage: "evaluating",
            stations: [
              { icao: "LZA1", status: "no_report" },
              { icao: "LZA2", status: "failed" },
            ],
          },
        }),
      ),
    ]);

    const [row] = await rows();
    expect(within(row).getByText("Finished, no weather received")).toBeInTheDocument();
    const pill = row.querySelector('[data-slot="run-state"]');
    expect(pill).toHaveTextContent("Finished");
    expect(pill?.querySelector("svg")).toHaveClass("lucide-minus");
  });

  test("shows every state with its title, times and reason", async () => {
    const view = open(() => [
      item(run("queued", "j1", { trigger: "create" }), { title: "Club trip" }),
      item(
        run("running", "j2", {
          progress: {
            stage: "fetching",
            stations: [
              { icao: "LZA1", status: "done" },
              { icao: "LZA2", status: "pending" },
            ],
          },
        }),
      ),
      item(run("succeeded", "j3", { trigger: "edit" }), { attempt: 2 }),
      item(run("failed", "j4", { error_code: "internal_error" })),
      item(run("expired", "j5")),
      item(run("canceled", "j6")),
    ]);

    const list = await rows();
    const labels = list.map((row) => row.querySelector('[data-slot="run-state"]')?.textContent);
    expect(labels).toEqual(["Waiting", "Checking", "Finished", "Failed", "Timed out", "Canceled"]);
    expect(within(list[0]).getByRole("link", { name: "Club trip" })).toHaveAttribute(
      "href",
      `/flights/${FLIGHT_ID}`,
    );
    expect(list[0]).toHaveTextContent(/ETD .*Z.*First check · \d{4}Z/);
    expect(list[2]).toHaveTextContent(/Flight changed · \d{4}Z · 0 s/);
    expect(list[2]).toHaveTextContent("Attempt 2 of the run");
    expect(list[3]).not.toHaveTextContent("Attempt");
    expect(list[3]).toHaveTextContent("The server hit an error.");
    expect(list[4]).toHaveTextContent("The refresh took too long and was stopped.");
    const trigger = within(list[1]).getByRole("button", { name: /1 of 2 stations/ });
    expect(trigger).toHaveAccessibleDescription("Quick check: LZA1");
    await view.user.click(trigger);
    expect(within(list[1]).getByRole("list", { name: "Weather stations" })).toHaveTextContent(
      "LZA1DoneLZA2Waiting",
    );
    expect(view.reads[0]).toBe("?limit=50");
    expect(view.container.querySelectorAll("[data-rating]")).toHaveLength(0);
  });

  test("shows departure and destination of a route", async () => {
    const route = item(run("succeeded", "j1"), { title: "Club trip" });
    route.flight.departure = { icao: "LZA1", lat: 48, lon: 17 };
    route.flight.destination = { icao: "LZB2", lat: 48.2, lon: 17 };
    open(() => [route]);

    expect((await rows())[0]).toHaveTextContent("LZA1 → LZB2ETD");
  });

  test.each([
    [
      "aerodrome_not_found",
      "The aerodrome is no longer in the reference data, so this flight cannot be checked.",
    ],
    ["inputs_changed", "The flight or its reference data changed during the check."],
    ["internal_error", "The check stopped because of an internal error."],
    ["lease_expired", "The check stopped responding and was given up."],
    ["worker_shutdown", "The server stopped while the check was running."],
    ["a_later_code", "The check did not finish."],
  ])("explains the error code %s of a check which is no refresh", async (code, text) => {
    const error_code = code as BriefingJob["error_code"];
    open(() => [item(run("failed", "j1", { trigger: "create", error_code }))]);

    expect((await rows())[0]).toHaveTextContent(text);
  });

  test("offers a retry only on the newest run of each flight", async () => {
    open(() => [
      item(run("canceled", "j1")),
      item(run("failed", "j2", { error_code: "internal_error" })),
      item(run("running", "j3"), { id: OTHER_ID }),
      item(run("expired", "j4"), { id: OTHER_ID }),
    ]);

    const list = await rows();
    expect(list.map((row) => within(row).queryByRole("button")?.textContent ?? null)).toEqual([
      "Retry",
      null,
      "Cancel",
      null,
    ]);
  });

  test("marks runs which are deleted soon, but not a kept failure", async () => {
    const soon = { retain_until: fromNow(23 * 60) };
    open(() => [
      item(run("canceled", "j1"), soon),
      item(run("failed", "j2", { error_code: "internal_error" }), soon),
      item(run("succeeded", "j3"), { retain_until: fromNow(25 * 60) }),
      item(run("expired", "j4"), soon),
      item(run("failed", "j5", { error_code: "internal_error" }), { ...soon, id: OTHER_ID }),
    ]);

    const list = await rows();
    // the second is the last with a result and stays, a canceled run after it does not end that
    expect(list.map((row) => row.textContent?.includes("Deleted within 24 h"))).toEqual([
      true,
      false,
      false,
      true,
      false,
    ]);
  });

  test("marks a failed run which a change of its flight came after", async () => {
    const soon = { retain_until: fromNow(23 * 60) };
    open(() => [
      item(run("running", "j1", { trigger: "edit" })),
      item(run("failed", "j2", { error_code: "internal_error" }), soon),
    ]);

    expect((await rows())[1]).toHaveTextContent("Deleted within 24 h");
  });

  test("keeps a saved name over a list answer from before the save", async () => {
    const answers: Array<(response: Response) => void> = [];
    const view = open(
      () => [],
      (request, path) => {
        if (request.method === "PATCH") {
          return Promise.resolve(jsonResponse({ ...greenFlight(), title: "Evening hop" }));
        }
        return path === "/api/briefing-jobs"
          ? new Promise<Response>((resolve) => {
              answers.push(resolve);
            })
          : undefined;
      },
    );
    await screen.findByText("Loading activity...");

    await act(() => saveFlight(FLIGHT_ID, { title: "Evening hop" }, view.queryClient));
    const before = item(run("succeeded", "a01"));
    // the pending read was canceled, so its late answer stores nothing
    await act(async () => answers[0](jsonResponse({ has_more: false, items: [before] })));
    expect(screen.getByText("Loading activity...")).toBeInTheDocument();
    const after = item(run("succeeded", "a01"));
    after.flight.title = "Evening hop";
    await act(async () => answers[1](jsonResponse({ has_more: false, items: [after] })));

    expect((await rows())[0]).toHaveTextContent("Evening hop");
  });

  test("shows loading, then that there is nothing", async () => {
    let answer: (response: Response) => void = () => {};
    open(
      () => [],
      (_request, path) =>
        path === "/api/briefing-jobs"
          ? new Promise<Response>((resolve) => {
              answer = resolve;
            })
          : undefined,
    );

    expect(await screen.findByText("Loading activity...")).toBeInTheDocument();
    await waitFor(() => {
      answer(jsonResponse({ has_more: false, items: [] }));
      expect(screen.getByText("No recent checks")).toBeInTheDocument();
    });
  });

  test.each([
    ["went offline after a failed read", 500, "Offline. Reconnect to load the activity."],
    ["got 401 on the last read", 401, "Sign in again to load the checks."],
  ])("does not say that there is nothing once it %s", async (_case, status, reason) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = false;
    const view = open(
      () => [],
      (_request, path) =>
        broken && (path === "/api/briefing-jobs" || (status === 401 && path === "/api/me"))
          ? jsonResponse({ message: "x" }, status)
          : undefined,
    );
    await screen.findByText("No recent checks");

    broken = true;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));
    if (status !== 401) {
      await screen.findByRole("alert");
      act(() => setOnline(false));
    }

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.queryByText("No recent checks")).not.toBeInTheDocument();
  });

  test("loads again once signed in again after a read got 401", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isSignedIn = true;
    let isHeld = false;
    open(
      () => [],
      (request, path) => {
        if (path === "/api/briefing-jobs" && isHeld) return hang(request);
        if (path === "/api/briefing-jobs" || (path === "/api/me" && !isSignedIn)) {
          isSignedIn = false;
          return jsonResponse({ message: "expired" }, 401);
        }
        return undefined;
      },
    );
    await screen.findByText("Sign in again to load the checks.");

    // signed in again in another tab, which this one notices on focus
    isHeld = true;
    isSignedIn = true;
    await act(async () => {});
    act(() => void window.dispatchEvent(new Event("focus")));

    expect(await screen.findByText("Loading activity...")).toBeInTheDocument();
    expect(screen.queryByText(/session expired/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("keeps the button out of the alert, so that a new read is not announced again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    open(
      () => [],
      (_request, path) =>
        path === "/api/briefing-jobs" ? jsonResponse({ message: "boom" }, 500) : undefined,
    );

    const alert = await screen.findByRole("alert");

    expect(alert).toHaveTextContent("Could not load the activity.");
    expect(within(alert).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  test("offers no new read to a refused account, and says why", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    open(
      () => [],
      (_request, path) =>
        path === "/api/briefing-jobs"
          ? jsonResponse({ message: "Forbidden", code: "account_not_allowed" }, 403)
          : undefined,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the activity. Your account is no longer allowed to use this app. Contact the administrator.",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  test("keeps the rows under a load error and tries again", async () => {
    let broken = false;
    const view = open(
      () => [item(run("succeeded", "j1"))],
      (_request, path) =>
        broken && path === "/api/briefing-jobs"
          ? jsonResponse({ message: "boom" }, 500)
          : undefined,
    );
    await rows();

    broken = true;
    await act(() => view.queryClient.refetchQueries());

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the activity.");
    expect(await rows()).toHaveLength(1);
    broken = false;
    await view.user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  test("is cleared by signing out", async () => {
    const view = open(
      () => [item(run("succeeded", "j1"))],
      (request, path) =>
        request.method === "POST" && path === "/api/auth/logout"
          ? new Response(null, { status: 204 })
          : undefined,
    );
    await rows();

    await view.user.click(screen.getAllByRole("button", { name: "Sign out" })[0]);

    await waitFor(() => expect(view.queryClient.getQueryData(["briefing-jobs"])).toBeUndefined());
  });
});

describe("cancel", () => {
  test.each([
    ["the run was canceled", "canceled", "Check canceled"],
    ["the run had ended already", "succeeded", ""],
    ["the run had timed out", "expired", "Check timed out"],
  ] as const)("moves the focus to the row and announces it when %s", async (_n, ended, said) => {
    let state: BriefingJob["state"] = "running";
    const view = open(
      () => [item(run(state, "j1"))],
      (request, path) => {
        if (request.method === "POST" && path.endsWith("/cancel")) {
          state = ended;
          return statusResponse(run(ended, "j1"), null, '"2"', false, 2);
        }
        return undefined;
      },
    );

    await view.user.click(await screen.findByRole("button", { name: "Cancel" }));

    const link = await screen.findByRole("link", { name: "Quick check: LZA1" });
    await waitFor(() => expect(link).toHaveFocus());
    expect(announcement()).toBe(said);
  });

  test("moves the focus to the row after a failed cancel, without an announcement", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fail: (response: Response) => void = () => {};
    const view = open(
      () => [item(run("running", "j1"))],
      (request, path) =>
        request.method === "POST" && path.endsWith("/cancel")
          ? new Promise<Response>((resolve) => {
              fail = resolve;
            })
          : undefined,
    );

    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await view.user.click(cancel);
    await waitFor(() => expect(cancel).toBeDisabled());
    // a browser takes the focus from a disabled button, which jsdom does not
    act(() => cancel.blur());
    act(() => fail(jsonResponse({ message: "boom" }, 500)));

    const link = await screen.findByRole("link", { name: "Quick check: LZA1" });
    await waitFor(() => expect(link).toHaveFocus());
    expect(announcement()).toBe("");
  });

  test.each([
    ["it failed", false],
    ["the list could not be read after it", true],
  ])("leaves the focus alone when the run ends later: %s", async (_name, isAccepted) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let state: BriefingJob["state"] = "running";
    let isBroken = false;
    const view = open(
      () => [item(run(state, "j1"))],
      (request, path) => {
        if (request.method === "POST" && path.endsWith("/cancel")) {
          isBroken = isAccepted;
          return isAccepted
            ? statusResponse(run("canceled", "j1"), null, '"2"', false, 2)
            : jsonResponse({ message: "boom" }, 500);
        }
        return isBroken && path === "/api/briefing-jobs"
          ? jsonResponse({ message: "boom" }, 500)
          : undefined;
      },
    );

    await view.user.click(await screen.findByRole("button", { name: "Cancel" }));
    const link = screen.getByRole("link", { name: "Quick check: LZA1" });
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0), { timeout: 3_000 });
    act(() => {
      (document.activeElement as HTMLElement).blur();
    });
    state = "succeeded";
    isBroken = false;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull());
    expect(link).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });

  test("asks nothing and reads the list again", async () => {
    let state: BriefingJob["state"] = "running";
    const view = open(
      () => [item(run(state, "j1"))],
      (request, path) => {
        if (request.method === "POST" && path.endsWith("/cancel")) {
          state = "canceled";
          return statusResponse(run("canceled", "j1"), null, '"2"', false, 2);
        }
        return undefined;
      },
    );

    await view.user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("button", { name: "Retry" })).toBeEnabled();
    expect(view.posts).toEqual([`/api/flights/${FLIGHT_ID}/briefing-jobs/j1/cancel`]);
  });
});

describe("retry", () => {
  const failed = () => [item(run("failed", "j1", { error_code: "internal_error" }))];

  test("asks first and sends nothing when closed", async () => {
    const view = open(failed);
    await view.user.click(await screen.findByRole("button", { name: "Retry" }));

    const dialog = await screen.findByRole("dialog", { name: "Check the weather again?" });
    expect(dialog).toHaveTextContent(/Quick check: LZA1, ETD .*The previous check stays in the/);
    await view.user.click(within(dialog).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(view.posts).toEqual([]);
  });

  test("starts a check of a canceled run and shows it above the old one", async () => {
    let items = [item(run("canceled", "j1"))];
    const view = open(
      () => items,
      (_request, path) => {
        if (path === REFRESH_PATH) {
          items = [item(run("queued", "j2")), ...items];
          return accepted(greenFlight(), false, run("queued", "j2"));
        }
        return undefined;
      },
    );

    await retry(view);

    await waitFor(async () => expect(await rows()).toHaveLength(2));
    const [newest] = await rows();
    await waitFor(() => expect(within(newest).getByRole("link")).toHaveFocus());
    expect(announcement()).toBe("Check started");
    expect(view.posts).toEqual([REFRESH_PATH]);
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("says that a check already runs while the list shows it, not as an error", async () => {
    let items = failed();
    const view = open(
      () => items,
      (_request, path) => {
        if (path === REFRESH_PATH) {
          items = [item(run("running", "j2")), ...items];
          return accepted(greenFlight(), true, run("running", "j2"));
        }
        return undefined;
      },
    );

    await retry(view);

    expect(await screen.findByText("A check is already running")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(announcement()).toBe("");

    items = [item(run("succeeded", "j2")), ...failed()];
    await act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));
    await waitFor(() =>
      expect(screen.queryByText("A check is already running")).not.toBeInTheDocument(),
    );
  });

  test("keeps saying that a check runs until a later read of the list succeeds", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isBroken = false;
    const view = open(failed, (_request, path) => {
      if (path === REFRESH_PATH) {
        isBroken = true;
        return accepted(greenFlight(), true, run("running", "j2"));
      }
      return isBroken && path === "/api/briefing-jobs"
        ? jsonResponse({ message: "boom" }, 500)
        : undefined;
    });

    await retry(view);
    await screen.findByText("Could not load the activity.", {}, { timeout: 3_000 });
    expect(screen.getByText("A check is already running")).toBeInTheDocument();

    isBroken = false;
    await view.user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.queryByText("A check is already running")).not.toBeInTheDocument(),
    );
  });

  test("writes the answer to a flight which was opened before", async () => {
    let isHeld = false;
    const view = open(
      failed,
      (request, path) => {
        if (path === REFRESH_PATH) {
          const renamed = { ...greenFlight(), title: "Quick check: LZB2", briefing_sequence: 2 };
          return accepted(renamed, false, run("queued", "j2"));
        }
        return isHeld && path === `/api/flights/${FLIGHT_ID}` ? hang(request) : undefined;
      },
      `/flights/${FLIGHT_ID}`,
    );
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    isHeld = true;
    await view.goTo("/activity");

    await retry(view);
    await waitFor(() => expect(announcement()).toBe("Check started"));
    await view.goTo(`/flights/${FLIGHT_ID}`);

    expect(await screen.findByRole("heading", { name: "Quick check: LZB2" })).toBeInTheDocument();
  });

  test("offers no retry on a newest run which succeeded", async () => {
    open(() => [item(run("succeeded", "j2")), ...failed()]);

    await rows();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  test("disables every retry while a request is pending", async () => {
    const view = open(
      () => [...failed(), item(run("canceled", "j2"), { id: OTHER_ID })],
      (_request, path) => (path === REFRESH_PATH ? new Promise<Response>(() => {}) : undefined),
    );
    const [first] = await rows();

    await view.user.click(within(first).getByRole("button", { name: "Retry" }));
    await view.user.click(await screen.findByRole("button", { name: "Start check" }));

    // the dialog stays open until the server answers
    expect(await screen.findByRole("button", { name: "Starting..." })).toBeDisabled();
    // both buttons of the dialog are disabled, which must not drop the focus to the page
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
    await waitFor(() => {
      const buttons = screen.getAllByRole("button", { name: "Retry", hidden: true });
      expect(buttons).toHaveLength(2);
      for (const button of buttons) {
        expect(button).toBeDisabled();
      }
    });
  });

  test("disables only the flight which is cooling down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(
      () => [...failed(), item(run("canceled", "j2"), { id: OTHER_ID })],
      (_request, path) =>
        path === REFRESH_PATH
          ? jsonResponse({ message: "cooldown", code: "refresh_cooldown" }, 429, {
              "Retry-After": "30",
            })
          : undefined,
    );
    const [first, second] = await rows();

    await view.user.click(within(first).getByRole("button", { name: "Retry" }));
    await view.user.click(await screen.findByRole("button", { name: "Start check" }));
    await screen.findByText("A newer check just finished");

    await waitFor(() =>
      expect(within(second).getByRole("button", { name: "Retry" })).toBeEnabled(),
    );
    expect(within(first).getByRole("button", { name: "Retry" })).toBeDisabled();
  });

  test("closes the dialog once its run may not be retried", async () => {
    let items = failed();
    const view = open(() => items);
    await view.user.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByRole("dialog");

    items = [item(run("running", "j2")), ...failed()];
    await act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // a later list with the run as the newest again does not bring it back
    items = failed();
    await act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));
    await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("makes no query for a flight which was never opened", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(failed, (_request, path) =>
      path === REFRESH_PATH ? accepted(greenFlight(), false, run("queued", "j2")) : undefined,
    );

    await retry(view);
    await waitFor(() => expect(announcement()).toBe("Check started"));

    const queryKey = ["flights", FLIGHT_ID];
    expect(view.queryClient.getQueryCache().find({ queryKey, exact: true })).toBeUndefined();
    await view.goTo(`/flights/${FLIGHT_ID}`);
    expect(await screen.findByRole("heading", { name: "Quick check: LZA1" })).toBeInTheDocument();
    expect(errors).not.toHaveBeenCalled();
  });

  test("counts a cooldown down without degrading", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(failed, (_request, path) =>
      path === REFRESH_PATH
        ? jsonResponse({ message: "cooldown", code: "refresh_cooldown" }, 429, {
            "Retry-After": "2",
          })
        : undefined,
    );

    await retry(view);

    expect(await screen.findByText("A newer check just finished")).toBeInTheDocument();
    expect(screen.getByText("A new one is possible in 2 s.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled(), {
      timeout: 4_000,
    });
    expect(screen.queryByText("A newer check just finished")).not.toBeInTheDocument();
    await view.goTo("/");
    await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0));
  });

  test("says that the flight was deleted and reads the list again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let items = failed();
    const view = open(
      () => items,
      (_request, path) => {
        if (path === REFRESH_PATH) {
          items = [];
          return jsonResponse({ message: "flight not found" }, 404);
        }
        return undefined;
      },
    );

    await retry(view);

    expect(await screen.findByText("This flight was deleted")).toBeInTheDocument();
    expect(await screen.findByText("No recent checks")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("says that a check may have started when the connection drops, without degrading", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(failed, (_request, path) =>
      path === REFRESH_PATH ? new Promise<Response>(() => {}) : undefined,
    );

    await retry(view);
    await waitFor(() => expect(view.posts).toEqual([REFRESH_PATH]));
    act(() => setOnline(false));
    await screen.findByText(/^Offline, as of/);
    act(() => setOnline(true));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled());

    expect(screen.getByText(/a check may have started/)).toBeInTheDocument();
    await view.goTo("/");
    await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0));
  });

  test("leaves a retry which was never sent to the offline banner", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(failed);
    await view.user.click(await screen.findByRole("button", { name: "Retry" }));
    const start = await screen.findByRole("button", { name: "Start check" });

    // offline before the browser has said so
    setOnline(false, { notify: false });
    await view.user.click(start);
    await waitFor(() => expect(view.queryClient.isMutating()).toBe(0));

    expect(view.posts).toEqual([]);
    expect(screen.queryByText("Could not start the check")).not.toBeInTheDocument();
  });
});

describe("the notice of a failed retry", () => {
  const failed = () => [item(run("failed", "j1", { error_code: "internal_error" }))];
  const notice = () => screen.queryByText("Could not start the check");

  test.each([
    ["a 500", () => jsonResponse({}, 500)],
    ["a timeout", (request: Request) => hang(request)],
  ])("ends once the list shows the run which %s left, keeping the focus", async (name, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let items = failed();
    let isHeld = false;
    let release = () => {};
    const view = open(
      () => items,
      (request, path) => {
        if (path === REFRESH_PATH) {
          return answer(request);
        }
        // the read which follows the failure waits, so that the notice is seen first
        if (path === "/api/briefing-jobs" && isHeld) {
          isHeld = false;
          return new Promise<Response>((resolve) => {
            release = () => resolve(jsonResponse({ items }));
          });
        }
        return undefined;
      },
    );
    await screen.findByRole("button", { name: "Retry" });
    if (name === "a timeout") {
      setRequestTimeoutMs(100);
    }
    isHeld = true;
    await retry(view);
    setRequestTimeoutMs(30_000);
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert.closest('[data-slot="run-notice"]')).toHaveFocus());

    items = [item(run("queued", "j2")), ...failed()];
    await act(async () => release());

    await waitFor(() => expect(notice()).not.toBeInTheDocument());
    const [newest] = await rows();
    await waitFor(() => expect(within(newest).getByRole("link")).toHaveFocus());
  });

  test("stays after a 503 while no new run appears", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(failed, (_request, path) =>
      path === REFRESH_PATH ? jsonResponse({ code: "briefing_queue_full" }, 503) : undefined,
    );
    await retry(view);
    await screen.findByRole("alert");

    await act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));

    expect(notice()).toBeInTheDocument();
  });
});

describe("a retry which may not be sent", () => {
  const failed = () => [item(run("failed", "j1", { error_code: "internal_error" }))];

  test.each(["offline", "signed out"])("is blocked while %s, in row and dialog", async (state) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(failed, (_request, path) =>
      path === `/api/flights/${FLIGHT_ID}` ? jsonResponse({ message: "expired" }, 401) : undefined,
    );
    const rowRetry = await screen.findByRole("button", { name: "Retry" });
    await view.user.click(rowRetry);
    const start = await screen.findByRole("button", { name: "Start check" });

    if (state === "offline") {
      act(() => setOnline(false));
    } else {
      await act(() => getFlight({ path: { id: FLIGHT_ID } }));
    }

    await waitFor(() => expect(start).toBeDisabled());
    expect(rowRetry).toBeDisabled();
    expect(view.posts).toEqual([]);
  });
});

describe("a refresh request which does not get through", () => {
  const page = `/flights/${FLIGHT_ID}`;
  const listPath = "/api/flights";
  const flightPath = `/api/flights/${FLIGHT_ID}`;
  const statusPath = `/api/flights/${FLIGHT_ID}/briefing-status`;
  // a canceled run leaves the GREEN of the briefing before it
  const listed = run("canceled", "j1");
  const canceled = () => [item(listed)];

  type View = ReturnType<typeof open>;
  type Origin = "the flight page" | "Activity";
  const ORIGINS: Origin[] = ["the flight page", "Activity"];

  interface Server {
    // what the refresh request gets
    answer: (request: Request, view: View) => Response | Promise<Response>;
    isUnreadable: boolean;
    isSlow: boolean;
    statusReads: number;
    // of the flight and the list
    reads: number;
  }

  const rejected = (status: number, headers?: Record<string, string>) => (): Response =>
    jsonResponse({ message: "no", code: CODES[status] }, status, headers);

  function start(answer: Server["answer"], path = "/") {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const server: Server = { answer, isUnreadable: false, isSlow: false, statusReads: 0, reads: 0 };
    const view: View = open(
      canceled,
      (request, url) => {
        if (url === REFRESH_PATH) {
          return server.answer(request, view);
        }
        if (url === statusPath) {
          server.statusReads += 1;
          const job = view.flight.briefing_job;
          return statusResponse(job, SNAPSHOT_ID, '"2"', false, view.flight.briefing_sequence);
        }
        if (url === listPath || url === flightPath) {
          server.reads += 1;
          if (server.isSlow) {
            return hang(request);
          }
          return server.isUnreadable ? jsonResponse({ message: "boom" }, 500) : undefined;
        }
        return undefined;
      },
      path,
    );
    // the flight reports the run which the list shows
    Object.assign(view.flight, { briefing_job: listed });
    // as in the app: a shown query is not read again only because it is shown again
    view.queryClient.setDefaultOptions({
      queries: { retry: false, staleTime: 60_000 },
      mutations: { retry: false },
    });
    return { view, server };
  }

  const settle = (view: View) =>
    waitFor(() => expect(view.queryClient.isFetching()).toBe(0), { timeout: 3_000 });

  async function visit(view: View, path: string) {
    await view.goTo(path);
    await screen.findByRole(path === "/" ? "link" : "heading", { name: /Quick check: LZA1/ });
    await settle(view);
  }

  // both queries hold the briefing before anything fails
  async function load(view: View) {
    await visit(view, page);
    await visit(view, "/");
  }

  async function send(view: View, origin: Origin) {
    const sent = view.posts.length;
    if (origin === "Activity") {
      await view.goTo("/activity");
      await retry(view);
    } else {
      await view.goTo(page);
      await view.user.click(await screen.findByRole("button", { name: "Refresh" }));
    }
    await waitFor(() => expect(view.posts).toHaveLength(sent + 1));
  }

  const answered = (view: View) => waitFor(() => expect(view.queryClient.isMutating()).toBe(0));

  async function expectRating(view: View, isGreen: boolean, paths = ["/", page]) {
    for (const path of paths) {
      await visit(view, path);
      if (isGreen) {
        expect(greens(view.container)).toBeGreaterThan(0);
      } else {
        expect(greens(view.container)).toBe(0);
      }
    }
  }

  // the server has a newer briefing from now on
  function publish(view: View) {
    const snapshot = { ...view.flight.latest_snapshot, id: "00000000-0000-4000-8000-000000000802" };
    Object.assign(view.flight, { latest_snapshot: snapshot, briefing_sequence: 3 });
  }

  function expire(view: View) {
    const findings = [greenCheck(fromNow(-1))];
    Object.assign(view.flight, { latest_snapshot: { ...view.flight.latest_snapshot, findings } });
  }

  const REJECTIONS: [string, Server["answer"]][] = [
    ["503", rejected(503)],
    ["429", rejected(429, { "Retry-After": "30" })],
    ["404", rejected(404)],
  ];

  describe.each(ORIGINS)("sent from %s", (origin) => {
    test.each(REJECTIONS)("keeps a fresh GREEN after a %s", async (_name, answer) => {
      const { view } = start(answer);
      await load(view);

      await send(view, origin);
      await answered(view);

      await expectRating(view, true);
    });

    test.each(REJECTIONS)("keeps a stale briefing stale after a %s", async (_name, answer) => {
      const { view } = start(answer);
      expire(view);
      await load(view);

      await send(view, origin);
      await answered(view);

      await expectRating(view, false);
    });

    test.each([
      ["a 503", rejected(503)],
      ["a 401", rejected(401)],
      ["an offline abort", (request: Request) => hang(request)],
    ])("reads neither flight nor list after %s", async (name, answer) => {
      const { view, server } = start(answer);
      await load(view);
      const before = server.reads;

      await send(view, origin);
      if (name === "an offline abort") {
        act(() => setOnline(false));
      }
      await answered(view);
      await settle(view);

      expect(server.reads).toBe(before);
    });

    // the session banner and its rule stand for every 401
    test("leaves no failure behind after a 401", async () => {
      const { view } = start(rejected(401));
      await load(view);

      await send(view, origin);
      await answered(view);

      expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
      expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
      await expectRating(view, false);
    });

    test.each([
      ["fresh", true],
      ["stale", false],
    ])("leaves a %s briefing as it is after an offline abort", async (_name, isFresh) => {
      const { view } = start((request) => hang(request));
      if (!isFresh) {
        expire(view);
      }
      await load(view);
      await send(view, origin);

      act(() => setOnline(false));
      await answered(view);

      await expectRating(view, isFresh);
      act(() => setOnline(true));
      await expectRating(view, isFresh);
    });

    const UNCLEAR: [string, Server["answer"]][] = [
      ["500", rejected(500)],
      [
        "dropped connection",
        () => {
          throw new TypeError("Failed to fetch");
        },
      ],
      [
        "timeout",
        (request) => {
          return hang(request);
        },
      ],
      ["200", () => jsonResponse({}, 200)],
    ];

    describe.each(UNCLEAR)("and answered by a %s", (name, answer) => {
      async function fail(change: (view: View, server: Server) => void) {
        const started = start((request, view) => {
          change(view, started.server);
          return answer(request, view);
        });
        await load(started.view);
        if (name === "timeout") {
          setRequestTimeoutMs(100);
        }
        await send(started.view, origin);
        await answered(started.view);
        setRequestTimeoutMs(30_000);
        return started;
      }

      test("keeps GREEN when the briefing read afterwards is unchanged", async () => {
        const { view } = await fail(() => {});

        await expectRating(view, true);
      });

      test("follows a run which the read shows", async () => {
        const { view, server } = await fail((target) => {
          const job = run("queued", "j2");
          Object.assign(target.flight, { briefing_job: job, briefing_sequence: 2 });
        });

        await expectRating(view, true);
        expect(screen.getByText("Refreshing", { selector: "p" })).toBeInTheDocument();
        await waitFor(() => expect(server.statusReads).toBeGreaterThan(0), { timeout: 3_000 });
      });

      test("is stale when the read reports a failed refresh", async () => {
        const { view } = await fail((target) => {
          Object.assign(target.flight, { refresh_failed: true, briefing_sequence: 2 });
        });

        await expectRating(view, false);
      });

      test.each([
        ["Home first", ["/", page]],
        ["the flight page first", [page, "/"]],
      ])("is stale while the reads fail, %s", async (_order, paths) => {
        const { view, server } = await fail((_target, current) => {
          current.isUnreadable = true;
        });

        await expectRating(view, false, paths);
        server.isUnreadable = false;
        await act(() => view.queryClient.refetchQueries({ queryKey: ["flights"] }));
        await expectRating(view, true, paths);
      });
    });

    test("leaves the server's failed refresh as it is after a 503", async () => {
      const { view } = start(rejected(503, { "Retry-After": "30" }));
      Object.assign(view.flight, { refresh_failed: true });
      await load(view);

      await send(view, origin);
      await answered(view);

      await expectRating(view, false);
    });
  });

  test("does not report a read which is still pending as failed", async () => {
    const { view, server } = start(() => {
      server.isSlow = true;
      return jsonResponse({}, 500);
    });
    await load(view);

    await send(view, "Activity");
    await answered(view);
    await view.goTo("/");

    expect(await screen.findByRole("link", { name: /Quick check: LZA1/ })).toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });

  test("shows its own notice, without a word about stale ratings, until there is something newer", async () => {
    const { view } = start(rejected(503, { "Retry-After": "30" }));
    await load(view);

    await send(view, "the flight page");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not refresh the briefing.");
    expect(
      screen.getByText(
        "The briefing queue is full, so the refresh was not started. Try again in 30 s.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/read "was GREEN"/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();

    publish(view);
    await act(() => view.queryClient.refetchQueries({ queryKey: ["flights", FLIGHT_ID] }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(greens(view.container)).toBeGreaterThan(0);
  });

  test("adds its text to the banner of the server's failed refresh instead of a second one", async () => {
    const { view } = start(rejected(503, { "Retry-After": "30" }));
    Object.assign(view.flight, { refresh_failed: true });
    await load(view);

    await send(view, "the flight page");
    await answered(view);

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The briefing queue is full, so the refresh was not started.",
    );
  });

  // after a quick check which went offline, the list is read without being shown, and stays so
  test("is stale after failed reads of a list which a quick check read last", async () => {
    let isListRead = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isUnreadable = false;
    let isSlow = false;
    const view = open(
      canceled,
      (request, url) => {
        if (url === REFRESH_PATH) {
          isUnreadable = true;
          return jsonResponse({}, 500);
        }
        if (url === listPath && request.method === "POST") {
          return hang(request);
        }
        if (url !== listPath && url !== flightPath) {
          return undefined;
        }
        if (isSlow) {
          return hang(request);
        }
        isListRead ||= url === listPath;
        return isUnreadable && url === listPath
          ? jsonResponse({ message: "boom" }, 500)
          : undefined;
      },
      "/",
    );
    Object.assign(view.flight, { briefing_job: run("canceled", "j1") });
    await visit(view, "/");
    await visit(view, page);
    // no list is shown here
    await view.goTo("/activity");
    await rows();
    await settle(view);
    isListRead = false;
    act(() =>
      startQuickCheckSubmit({
        queryClient: view.queryClient,
        targetAerodrome: "LZA1",
        etdUtc: fromNow(120),
        etdBeforeMin: 15,
        etdAfterMin: 60,
        registrationId: null,
      }),
    );
    await waitFor(() => expect(view.posts).toContain(listPath));
    act(() => setOnline(false));
    await waitFor(() => expect(quickCheckSubmit.getState().status).toBe("offline_aborted"));
    act(() => setOnline(true));
    await waitFor(() => expect(isListRead).toBe(true));
    await settle(view);

    await send(view, "the flight page");
    await answered(view);
    await settle(view);
    isSlow = true;
    await view.goTo("/");

    expect(await screen.findByRole("link", { name: /Quick check: LZA1/ })).toBeInTheDocument();
    expect(greens(view.container)).toBe(0);
    quickCheckSubmit.reset();
  });

  test("is stale after failed reads of a flight whose pages were never opened", async () => {
    const { view, server } = start((_request, _view) => jsonResponse({}, 500), "/activity");
    server.isUnreadable = true;

    await send(view, "Activity");
    await answered(view);

    await view.goTo(page);
    await screen.findByText("Briefing unavailable", {}, { timeout: 3_000 });
    expect(greens(view.container)).toBe(0);
  });
});

describe("offline", () => {
  // unmounted first, so that reconnecting does not bring the other clock into the next test
  afterEach(() => {
    cleanup();
    resetServerTime();
  });

  test("says the time of the last list by the server's clock", async () => {
    // the server is an hour ahead of this device
    const date = new Date(Date.now() + 60 * 60_000);
    open(
      () => [],
      (_request, path) =>
        path === "/api/briefing-jobs"
          ? jsonResponse({ has_more: false, items: [] }, 200, { Date: date.toUTCString() })
          : undefined,
    );
    await screen.findByText("No recent checks");

    act(() => setOnline(false));

    const hour = String(date.getUTCHours()).padStart(2, "0");
    expect(await screen.findByText(/^Offline, as of/)).toHaveTextContent(
      new RegExp(`as of ${hour}\\d{2}Z`),
    );
  });
});

describe("polling", () => {
  const pass = (milliseconds: number) => act(() => vi.advanceTimersByTimeAsync(milliseconds));

  test("runs every 5 s only while a listed run is active and the view is shown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let state: BriefingJob["state"] = "running";
    const view = open(() => [item(run(state, "j1"))]);
    await rows();
    expect(view.reads).toHaveLength(1);

    await pass(5_000);
    expect(view.reads).toHaveLength(2);
    await view.goTo("/settings");
    await pass(15_000);
    expect(view.reads).toHaveLength(2);
    await view.goTo("/activity");
    await pass(5_100);
    expect(view.reads).toHaveLength(4);

    state = "succeeded";
    await pass(5_000);
    expect(view.reads).toHaveLength(5);
    await pass(20_000);
    expect(view.reads).toHaveLength(5);
  });

  test("pauses offline, where the active row stands still and nothing can be sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = open(() => [item(run("running", "j1"))]);
    const [row] = await rows();
    expect(row.querySelector(".animate-spin")).not.toBeNull();

    act(() => setOnline(false));
    await pass(20_000);

    expect(view.reads).toHaveLength(1);
    expect(screen.getByText(/^Offline, as of/).closest('[role="status"]')).toHaveTextContent(
      /^Offline, as of \d{4}Z\. Showing the last known checks\.$/,
    );
    expect(row.querySelector(".animate-spin")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    act(() => setOnline(true));
    await pass(5_100);
    expect(view.reads.length).toBeGreaterThan(1);
  });

  test("stops after a 401", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let expired = false;
    const view = open(
      () => [item(run("running", "j1"))],
      (_request, path) =>
        expired && path === "/api/briefing-jobs"
          ? jsonResponse({ message: "expired" }, 401)
          : undefined,
    );
    const [row] = await rows();

    expired = true;
    await pass(5_000);
    await screen.findByText(/Your session expired/);
    const reads = view.reads.length;
    await pass(20_000);

    expect(view.reads).toHaveLength(reads);
    expect(screen.queryByText("Could not load the activity.")).not.toBeInTheDocument();
    expect(row.querySelector(".animate-spin")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });
});

describe("a run which ends while only the activity list is shown", () => {
  const page = `/flights/${FLIGHT_ID}`;
  const listPath = "/api/flights";
  const flightPath = `/api/flights/${FLIGHT_ID}`;
  const before = run("canceled", "j1", { enqueued_at: fromNow(-10) });

  function start(items: () => BriefingJobListItem[], handler?: Handler) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reads = { flight: 0, list: 0 };
    const view = open(items, (request, path) => {
      reads.flight += path === flightPath ? 1 : 0;
      reads.list += path === listPath ? 1 : 0;
      return handler?.(request, path);
    });
    view.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 } });
    return { view, reads };
  }

  async function visit(view: ReturnType<typeof open>, path: string) {
    await view.goTo(path);
    await screen.findByRole(path === "/" ? "link" : "heading", { name: /Quick check: LZA1/ });
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0), { timeout: 3_000 });
  }

  const poll = (view: ReturnType<typeof open>) =>
    act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));

  // both pages have seen the queued run before the list is all that is shown
  async function withQueuedRun(handler?: Handler, flight: Partial<FlightDetail> = {}) {
    const queued = run("queued", "j2");
    let items = [item(queued), item(before)];
    const started = start(() => items, handler);
    Object.assign(started.view.flight, flight, { briefing_job: queued, briefing_sequence: 2 });
    await visit(started.view, page);
    await visit(started.view, "/");
    await started.view.goTo("/activity");
    await rows();
    const end = (job: BriefingJob, change: object = {}) => {
      items = [item(job), item(before)];
      Object.assign(started.view.flight, { briefing_job: job, briefing_sequence: 3, ...change });
    };
    return { ...started, queued, end };
  }

  const red = () => ({
    latest_snapshot: {
      ...greenFlight().latest_snapshot,
      id: "00000000-0000-4000-8000-000000000802",
      overall: { rating: "red" },
      auto_direction: { rating: "red" },
      findings: [],
    },
  });

  const failed = (error_code: "internal_error" | null) => () => ({
    refresh_failed: true,
    refresh_failure: { failed_at: fromNow(0), error_code },
  });

  test.each([
    ["failed", "failed", failed("internal_error")],
    ["timed out", "expired", failed(null)],
  ] as const)(
    "keeps the GREEN after it %s, once the flight says so",
    async (_name, state, change) => {
      const { view, queued, end } = await withQueuedRun();

      end({ ...queued, state }, change());
      await poll(view);

      for (const path of ["/", page]) {
        await visit(view, path);
        expect(greens(view.container)).toBeGreaterThan(0);
        expect(screen.getByText(/^Refresh failed at /)).toBeInTheDocument();
      }
    },
  );

  test("shows no old GREEN after it finished with a RED briefing", async () => {
    const { view, queued, end } = await withQueuedRun();

    end({ ...queued, state: "succeeded" }, red());
    await poll(view);

    for (const path of ["/", page]) {
      await visit(view, path);
      expect(greens(view.container)).toBe(0);
    }
  });

  test("does not take an earlier confirmed failure for the run which the list reports", async () => {
    let isHeld = false;
    const { view, queued, end } = await withQueuedRun(
      (request, path) =>
        isHeld && (path === flightPath || path === listPath) ? hang(request) : undefined,
      failed("internal_error")(),
    );

    isHeld = true;
    end({ ...queued, state: "failed" });
    await poll(view);
    act(() => setOnline(false));
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));

    for (const path of ["/", page]) {
      await view.goTo(path);
      await screen.findByRole(path === "/" ? "link" : "heading", { name: /Quick check: LZA1/ });
      expect(greens(view.container)).toBe(0);
    }
  });

  test("shows no old GREEN when the device goes offline before the flight is read", async () => {
    let isHeld = false;
    const { view, queued, end } = await withQueuedRun((request, path) =>
      isHeld && (path === flightPath || path === listPath) ? hang(request) : undefined,
    );

    isHeld = true;
    end({ ...queued, state: "failed" }, failed("internal_error")());
    await poll(view);
    act(() => setOnline(false));
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));

    for (const path of ["/", page]) {
      await view.goTo(path);
      await screen.findByRole(path === "/" ? "link" : "heading", { name: /Quick check: LZA1/ });
      expect(greens(view.container)).toBe(0);
    }
  });

  test("shows no old GREEN on Home for a flight which was never opened", async () => {
    const queued = run("queued", "j2");
    let items = [item(queued)];
    let isHeld = false;
    const { view } = start(
      () => items,
      (request, path) => (isHeld && path === listPath ? hang(request) : undefined),
    );
    Object.assign(view.flight, { briefing_job: queued, briefing_sequence: 2 });
    await visit(view, "/");
    await view.goTo("/activity");
    await rows();

    isHeld = true;
    items = [item({ ...queued, state: "failed" })];
    await poll(view);
    act(() => setOnline(false));
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));
    await view.goTo("/");

    await screen.findByRole("link", { name: /Quick check: LZA1/ });
    expect(greens(view.container)).toBe(0);
  });

  test("reads the flight once for an ended run, however often it is listed", async () => {
    let isBroken = false;
    const { view, queued, end, reads } = await withQueuedRun((_request, path) =>
      path === flightPath && isBroken ? jsonResponse({ message: "no" }, 403) : undefined,
    );
    isBroken = true;
    const before = reads.flight;

    end({ ...queued, state: "failed" });
    for (let count = 0; count < 3; count += 1) {
      await poll(view);
      await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));
    }
    isBroken = false;

    expect(reads.flight).toBe(before + 1);
  });

  test("reads nothing for an ended run below the newest one of a flight", async () => {
    const held = run("canceled", "j0", { enqueued_at: fromNow(-30) });
    const { view, reads } = start(() => [
      item(run("queued", "j2")),
      item(held),
      item(run("failed", "j1", { enqueued_at: fromNow(-40) })),
    ]);
    Object.assign(view.flight, { briefing_job: held });
    await visit(view, page);
    await visit(view, "/");
    const seen = { ...reads };

    await view.goTo("/activity");
    await rows();
    await poll(view);

    expect(reads).toEqual(seen);
  });

  test("reads the flights list once for many flights", async () => {
    let state: BriefingJob["state"] = "queued";
    const other = { ...greenFlight(), id: OTHER_ID, briefing_job: run("queued", "j3") };
    const { view, reads } = start(
      () => [item(run(state, "j2")), item(run(state, "j3"), { id: OTHER_ID })],
      (_request, path) =>
        path === listPath
          ? jsonResponse({ has_more: false, items: [summary(view.flight), summary(other)] })
          : undefined,
    );
    Object.assign(view.flight, { briefing_job: run("queued", "j2") });
    await view.goTo("/");
    await waitFor(() => expect(reads.list).toBe(1));
    await view.goTo("/activity");
    await rows();

    // counted at the query: a restarted request is given up before it reaches the server
    let starts = 0;
    view.queryClient.getQueryCache().subscribe((event) => {
      const isList = event.query.queryKey.join() === "flights";
      starts += isList && event.type === "updated" && event.action.type === "fetch" ? 1 : 0;
    });
    state = "failed";
    await poll(view);
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));

    expect(starts).toBe(1);
  });

  test.each([
    ["nothing changed", () => [item(before)]],
    [
      "the list is the older answer",
      () => [item(run("failed", "j0", { enqueued_at: fromNow(-20) }))],
    ],
  ])("reads nothing when %s", async (_name, items) => {
    const { view, reads } = start(items);
    Object.assign(view.flight, { briefing_job: before });
    await visit(view, page);
    await visit(view, "/");
    const seen = { ...reads };

    await view.goTo("/activity");
    await rows();
    await poll(view);

    expect(reads).toEqual(seen);
  });
});

describe("the list after something happened on this device", () => {
  const submit = (view: ReturnType<typeof open>) =>
    act(() =>
      startQuickCheckSubmit({
        queryClient: view.queryClient,
        targetAerodrome: "LZA1",
        etdUtc: fromNow(120),
        etdBeforeMin: 15,
        etdAfterMin: 60,
        registrationId: null,
      }),
    );
  const creating = (answer: (request: Request) => Response | Promise<Response>): Handler => {
    return (request, path) =>
      path === "/api/flights" && request.method === "POST" ? answer(request) : undefined;
  };

  afterEach(() => {
    setRequestTimeoutMs(30_000);
    quickCheckSubmit.reset();
  });

  test("is read again after a quick check was created, without a query for its page", async () => {
    const view = open(
      () => [],
      creating(() => accepted(greenFlight())),
    );
    await screen.findByText("No recent checks");

    submit(view);

    await waitFor(() => expect(view.reads).toHaveLength(2));
    const queryKey = ["flights", FLIGHT_ID];
    expect(view.queryClient.getQueryCache().find({ queryKey, exact: true })).toBeUndefined();
  });

  test("is read again after a quick check timed out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(() => [], creating(hang));
    await screen.findByText("No recent checks");
    setRequestTimeoutMs(100);

    submit(view);

    await waitFor(() => expect(view.reads).toHaveLength(2));
  });

  test("is read again when back online after a quick check was cut off", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(() => [], creating(hang));
    await screen.findByText("No recent checks");
    submit(view);
    await waitFor(() => expect(view.posts).toHaveLength(1));
    act(() => setOnline(false));
    await waitFor(() => expect(quickCheckSubmit.getState().status).toBe("offline_aborted"));
    const before = view.reads.length;

    act(() => setOnline(true));

    await waitFor(() => expect(view.reads.length).toBeGreaterThan(before));
  });

  test("holds a cancel from the flight page, also while not shown", async () => {
    let state: BriefingJob["state"] = "running";
    const view = open(
      () => [item(run(state, "j1"))],
      (request, path) => {
        if (request.method === "POST" && path.endsWith("/cancel")) {
          state = "canceled";
          return statusResponse(run("canceled", "j1"), SNAPSHOT_ID, '"2"', false, 2);
        }
        return path === `/api/flights/${FLIGHT_ID}`
          ? jsonResponse({ ...greenFlight(), briefing_job: run(state, "j1") })
          : undefined;
      },
    );
    await rows();
    await view.goTo(`/flights/${FLIGHT_ID}`);

    await view.user.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(view.queryClient.getQueryData(["briefing-jobs"])).toMatchObject({
        items: [{ job: { state: "canceled" } }],
      }),
    );
  });

  test("drops the rows of a flight deleted on its page", async () => {
    const view = open(
      () => [item(run("succeeded", "j1")), item(run("succeeded", "j2"), { id: OTHER_ID })],
      (request) => (request.method === "DELETE" ? new Response(null, { status: 204 }) : undefined),
    );
    await rows();
    await view.goTo(`/flights/${FLIGHT_ID}`);

    await view.user.click(await screen.findByRole("button", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    await view.user.click(within(dialog).getByRole("button", { name: /Delete/ }));

    await waitFor(() =>
      expect(view.queryClient.getQueryData(["briefing-jobs"])).toMatchObject({
        items: [{ flight: { id: OTHER_ID } }],
      }),
    );
    expect(view.reads).toHaveLength(1);
  });
});

describe("a request which leaves nothing to read", () => {
  const rejected = (status: number) => () =>
    jsonResponse({ message: "no", code: CODES[status] }, status);
  const toast = () => screen.queryByText(/the check\. It may|was not canceled/);

  test.each([
    ["Retry", "a 401", rejected(401)],
    ["Retry", "a 503", rejected(503)],
    ["Retry", "an offline abort", hang],
    ["Cancel", "a 401", rejected(401)],
    ["Cancel", "an offline abort", hang],
  ])("does not read the list after %s and %s", async (action, name, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const state = action === "Retry" ? "failed" : "running";
    const view = open(
      () => [item(run(state, "j1"))],
      (request) => (request.method === "POST" ? answer(request) : undefined),
    );
    await rows();

    if (action === "Retry") {
      await retry(view);
    } else {
      await view.user.click(screen.getByRole("button", { name: "Cancel" }));
    }
    if (name === "an offline abort") {
      await waitFor(() => expect(view.posts).toHaveLength(1));
      act(() => setOnline(false));
    }
    await waitFor(() => expect(view.queryClient.isMutating()).toBe(0));

    expect(view.reads).toHaveLength(1);
    if (action === "Retry" && name === "a 401") {
      expect(screen.queryByText("Could not start the check")).not.toBeInTheDocument();
    }
    if (action === "Retry" && name === "an offline abort") {
      // it was sent before the connection dropped
      expect(screen.getByText(/a check may have started/)).toBeInTheDocument();
    }
    if (action === "Cancel" && name === "a 401") {
      expect(toast()).not.toBeInTheDocument();
    } else if (action === "Cancel") {
      // it was sent before the connection dropped
      expect(
        await screen.findByText(
          "Could not cancel the check of Quick check: LZA1. It may still be running.",
        ),
      ).toBeInTheDocument();
    }
  });
});

test("says that a cancel made offline was not sent", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const view = open(() => [item(run("running", "j1"))]);
  const cancel = await screen.findByRole("button", { name: "Cancel" });
  // the browser is offline before the page has noticed it
  setOnline(false, { notify: false });
  await view.user.click(cancel);

  expect(
    await screen.findByText(
      "The app is offline, so the check of Quick check: LZA1 was not canceled and is still running.",
    ),
  ).toBeInTheDocument();
});

test.each([500, 503])(
  "reads the list again after a cancel which failed with %s",
  async (status) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(
      () => [item(run("running", "j1"))],
      (request) =>
        request.method === "POST" ? jsonResponse({ message: "boom" }, status) : undefined,
    );

    await view.user.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(view.reads).toHaveLength(2));
  },
);

describe("a list read which fails", () => {
  const page = `/flights/${FLIGHT_ID}`;
  const listPath = "/api/flights";

  function start(
    answer: (request: Request, count: number) => Response | Promise<Response> | undefined,
  ) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const server = { isBroken: false, listReads: 0 };
    const view = open(
      () => [],
      (request, path) => {
        if (path === listPath) {
          server.listReads += 1;
        }
        if (path !== listPath && path !== `/api/flights/${FLIGHT_ID}`) {
          return undefined;
        }
        return server.isBroken ? answer(request, server.listReads) : undefined;
      },
      "/",
    );
    view.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 } });
    return { view, server };
  }

  const home = () => screen.findByRole("link", { name: /Quick check: LZA1/ });
  const settle = (view: ReturnType<typeof open>) =>
    waitFor(() => expect(view.queryClient.isFetching()).toBe(0), { timeout: 3_000 });

  test("is stale when the device goes offline before the retry", async () => {
    const { view, server } = start(() => {
      if (!navigator.onLine) {
        throw new TypeError("Failed to fetch");
      }
      return jsonResponse({ message: "boom" }, 500);
    });
    await view.goTo(page);
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    await view.goTo("/");
    await home();
    await settle(view);

    server.isBroken = true;
    const failed = server.listReads;
    act(() => void view.queryClient.refetchQueries({ queryKey: ["flights"] }));
    await waitFor(() => expect(server.listReads).toBeGreaterThan(failed));
    await screen.findByRole("button", { name: "Retrying..." });
    act(() => setOnline(false));
    await settle(view);

    expect(greens(view.container)).toBe(0);
    await view.goTo(page);
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    expect(greens(view.container)).toBe(0);
  });

  test("records a timeout without a retry", async () => {
    const { view, server } = start(hang);
    await home();
    await settle(view);
    server.isBroken = true;
    setRequestTimeoutMs(100);
    const before = server.listReads;

    await act(() => view.queryClient.refetchQueries({ queryKey: ["flights"], exact: true }));
    setRequestTimeoutMs(30_000);

    expect(await screen.findByRole("button", { name: "Retry" })).toBeEnabled();
    expect(server.listReads).toBe(before + 1);
    expect(greens(view.container)).toBe(0);
  });

  test("ends the failure when the retry succeeds", async () => {
    let failures = 0;
    const { view, server } = start(() => {
      failures += 1;
      return failures === 1 ? jsonResponse({ message: "boom" }, 500) : undefined;
    });
    await home();
    await settle(view);
    server.isBroken = true;

    await act(() => view.queryClient.refetchQueries({ queryKey: ["flights"], exact: true }));

    expect(failures).toBe(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(greens(view.container)).toBeGreaterThan(0);
  });

  test("shows no error before the retry when nothing was loaded yet", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let count = 0;
    open(
      () => [],
      (_request, path) => {
        if (path !== listPath) {
          return undefined;
        }
        count += 1;
        return count === 1 ? jsonResponse({ message: "boom" }, 500) : undefined;
      },
      "/",
    );
    await waitFor(() => expect(count).toBe(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await home();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("where a notice leaves the focus", () => {
  const failed = () => [item(run("failed", "j1", { error_code: "internal_error" }))];
  const newer = () => [item(run("queued", "j2")), ...failed()];
  const poll = (view: ReturnType<typeof open>) =>
    act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));
  const newestLink = async () => within((await rows())[0]).getByRole("link");
  const focusNotice = async (title: string) => {
    const notice = (await screen.findByText(title)).closest('[data-slot="run-notice"]');
    await waitFor(() => expect(notice).toHaveFocus());
  };

  test("takes the run which a poll listed before the answer", async () => {
    let items = failed();
    let release = () => {};
    const view = open(
      () => items,
      (_request, path) =>
        path === REFRESH_PATH
          ? new Promise<Response>((resolve) => {
              release = () => resolve(accepted(greenFlight(), false, run("queued", "j2")));
            })
          : undefined,
    );
    await retry(view);
    await waitFor(() => expect(view.posts).toEqual([REFRESH_PATH]));
    items = newer();
    await poll(view);
    // the open dialog hides the list from queries by role
    await waitFor(() =>
      expect(
        screen.getByRole("list", { name: "Recent checks", hidden: true }).children,
      ).toHaveLength(2),
    );

    await act(async () => release());

    const link = await newestLink();
    await waitFor(() => expect(link).toHaveFocus());
  });

  test("shows no failure when the new run is listed already", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let items = failed();
    let release = () => {};
    const view = open(
      () => items,
      (_request, path) =>
        path === REFRESH_PATH
          ? new Promise<Response>((resolve) => {
              release = () => resolve(jsonResponse({}, 500));
            })
          : undefined,
    );
    await retry(view);
    await waitFor(() => expect(view.posts).toEqual([REFRESH_PATH]));
    items = newer();
    await poll(view);
    // the open dialog hides the list from queries by role
    await waitFor(() =>
      expect(
        screen.getByRole("list", { name: "Recent checks", hidden: true }).children,
      ).toHaveLength(2),
    );

    await act(async () => release());
    await waitFor(() => expect(view.queryClient.isMutating()).toBe(0));

    expect(screen.queryByText("Could not start the check")).not.toBeInTheDocument();
    const link = await newestLink();
    await waitFor(() => expect(link).toHaveFocus());
  });

  test("goes to the heading when the flight of a failed retry is no longer listed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let items = failed();
    const view = open(
      () => items,
      (_request, path) =>
        path === REFRESH_PATH ? jsonResponse({ code: "briefing_queue_full" }, 503) : undefined,
    );
    await retry(view);
    await focusNotice("Could not start the check");

    items = [];
    await poll(view);

    await waitFor(() => expect(screen.getByRole("heading", { name: "Activity" })).toHaveFocus());
    expect(screen.queryByText("Could not start the check")).not.toBeInTheDocument();
  });

  test.each(["a button", "an input"])("stays on %s outside a notice which ends", async (kind) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let items = failed();
    const view = open(
      () => items,
      (_request, path) =>
        path === REFRESH_PATH ? jsonResponse({ code: "briefing_queue_full" }, 503) : undefined,
    );
    await retry(view);
    await focusNotice("Could not start the check");
    const input = view.container.appendChild(document.createElement("input"));
    const outside =
      kind === "an input" ? input : screen.getAllByRole("button", { name: "Sign out" })[0];
    act(() => outside.focus());

    items = newer();
    await poll(view);
    await waitFor(() =>
      expect(screen.queryByText("Could not start the check")).not.toBeInTheDocument(),
    );

    expect(outside).toHaveFocus();
  });

  test("goes to the newest run when the other check has ended", async () => {
    let items = failed();
    const view = open(
      () => items,
      (_request, path) => {
        if (path === REFRESH_PATH) {
          items = newer();
          return accepted(greenFlight(), true, run("running", "j2"));
        }
        return undefined;
      },
    );
    await retry(view);
    await focusNotice("A check is already running");

    items = [item(run("succeeded", "j2")), ...failed()];
    await poll(view);

    const link = await newestLink();
    await waitFor(() => expect(link).toHaveFocus());
  });

  test("goes to the newest run when the cooldown has passed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(failed, (_request, path) =>
      path === REFRESH_PATH
        ? jsonResponse({ message: "cooldown", code: "refresh_cooldown" }, 429, {
            "Retry-After": "1",
          })
        : undefined,
    );
    await retry(view);
    await focusNotice("A newer check just finished");

    const link = await newestLink();
    await waitFor(() => expect(link).toHaveFocus(), { timeout: 3_000 });
  });

  test("shows no failure on the flight page when a briefing arrives while the request waits", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let release = () => {};
    const view = open(
      failed,
      (_request, path) =>
        path === REFRESH_PATH
          ? new Promise<Response>((resolve) => {
              release = () => resolve(jsonResponse({ code: "briefing_queue_full" }, 503));
            })
          : undefined,
      `/flights/${FLIGHT_ID}`,
    );
    await view.user.click(await screen.findByRole("button", { name: "Refresh" }));
    const snapshot = { ...view.flight.latest_snapshot, id: "00000000-0000-4000-8000-000000000802" };
    Object.assign(view.flight, { latest_snapshot: snapshot, briefing_sequence: 2 });
    await waitFor(() => expect(view.posts).toEqual([REFRESH_PATH]));
    await act(() => view.queryClient.refetchQueries({ queryKey: ["flights", FLIGHT_ID] }));

    await act(async () => release());
    await waitFor(() => expect(view.queryClient.isMutating()).toBe(0));

    expect(screen.queryByText("Could not refresh the briefing.")).not.toBeInTheDocument();
  });
});

describe("a run which Activity saw end", () => {
  const page = `/flights/${FLIGHT_ID}`;
  const listPath = "/api/flights";
  const flightPath = `/api/flights/${FLIGHT_ID}`;
  const NEW_SNAPSHOT_ID = "00000000-0000-4000-8000-000000000802";

  type Ending = "failed" | "expired" | "succeeded" | "canceled" | "canceled unseen";

  // the pages have seen the queued run `j2`; then only the list is shown, and reads can be held
  async function seenQueued(options?: { isFirstCheck?: boolean; isUnlisted?: boolean }) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const queued = run("queued", "j2");
    const server = { items: [item(queued)], isHeld: false, reads: 0 };
    const held: ((answerTo: (path: string) => Response) => void)[] = [];
    const view = open(
      () => server.items,
      (request, path) => {
        if (path !== listPath && path !== flightPath) {
          return undefined;
        }
        server.reads += path === flightPath ? 1 : 0;
        if (server.isHeld) {
          return new Promise<Response>((resolve, reject) => {
            held.push((answerTo) => resolve(answerTo(path)));
            request.signal.addEventListener("abort", () => reject(request.signal.reason));
          });
        }
        return options?.isUnlisted && path === listPath
          ? jsonResponse({ has_more: false, items: [] })
          : undefined;
      },
      page,
    );
    view.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 } });
    Object.assign(view.flight, { briefing_job: queued, briefing_sequence: 2 });
    if (options?.isFirstCheck) {
      Object.assign(view.flight, { latest_snapshot: undefined });
    }
    await show(view, page);
    if (!options?.isUnlisted) {
      await show(view, "/");
    }
    await view.goTo("/activity");
    await rows();
    await idle(view);

    const end = async (ending: Ending) => {
      const state = ending === "canceled unseen" ? "canceled" : ending;
      const id = ending === "canceled unseen" ? "j3" : "j2";
      const job = { ...queued, id, state };
      server.items = [item(job)];
      Object.assign(view.flight, {
        briefing_job: job,
        briefing_sequence: 3,
        refresh_failed: state === "failed" || state === "expired",
      });
      if (state === "succeeded") {
        const snapshot = { ...greenFlight().latest_snapshot, id: NEW_SNAPSHOT_ID };
        Object.assign(view.flight, { latest_snapshot: snapshot });
      }
      await act(async () => {
        void view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] });
      });
      await waitFor(() =>
        expect(view.queryClient.isFetching({ queryKey: ["briefing-jobs"] })).toBe(0),
      );
    };
    const answer = async (answerTo: (path: string) => Response) => {
      await act(async () => {
        for (const resolve of held.splice(0)) {
          resolve(answerTo);
        }
      });
      await idle(view);
    };
    return { view, server, queued, end, answer };
  }

  const idle = (view: ReturnType<typeof open>) =>
    waitFor(() => expect(view.queryClient.isFetching()).toBe(0), { timeout: 3_000 });

  async function shown(view: ReturnType<typeof open>, path: string) {
    await view.goTo(path);
    await screen.findByRole(path === "/" ? "link" : "heading", { name: /Quick check: LZA1/ });
  }

  async function show(view: ReturnType<typeof open>, path: string) {
    await shown(view, path);
    await idle(view);
  }

  // a 403 is not retried by the queries
  const boom = () => jsonResponse({ message: "boom" }, 403);

  // only a canceled run which the app followed leaves the briefing as good as it was
  const ENDINGS: [Ending, boolean][] = [
    ["failed", false],
    ["expired", false],
    ["succeeded", false],
    ["canceled", true],
    ["canceled unseen", false],
  ];

  describe.each(ENDINGS)("as %s", (ending, isGreen) => {
    const expectRating = (view: ReturnType<typeof open>) => {
      if (isGreen) {
        expect(greens(view.container)).toBeGreaterThan(0);
      } else {
        expect(greens(view.container)).toBe(0);
      }
      expect(screen.queryByText("Weather check finished")).not.toBeInTheDocument();
    };

    describe.each(["/", page])("shown on %s", (path) => {
      test("while the read is pending", async () => {
        const { view, server, end } = await seenQueued();
        server.isHeld = true;
        await end(ending);

        await shown(view, path);

        expectRating(view);
      });

      test("when the read failed", async () => {
        const { view, server, end, answer } = await seenQueued();
        server.isHeld = true;
        await end(ending);
        await answer(boom);

        // a read on opening the view is held too, so that only the failed one has answered
        await shown(view, path);

        // a confirmed cancel does not hide that the read failed
        expect(greens(view.container)).toBe(0);
      });

      test("when the device goes offline with the view shown", async () => {
        const { view, server, end } = await seenQueued();
        server.isHeld = true;
        await end(ending);
        await shown(view, path);

        act(() => setOnline(false));
        await idle(view);

        expectRating(view);
      });

      test("when the view was left during the read and the device is offline", async () => {
        const { view, server, end } = await seenQueued();
        server.isHeld = true;
        await end(ending);
        await shown(view, path);
        await view.goTo("/settings");

        act(() => setOnline(false));
        await shown(view, path);

        expectRating(view);
      });
    });
  });

  test("is taken in once, also for a flight outside the list", async () => {
    const { view, server, end, answer } = await seenQueued({ isUnlisted: true });
    const before = server.reads;
    server.isHeld = true;
    await end("failed");
    await answer(boom);

    for (let count = 0; count < 3; count += 1) {
      await act(() => view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] }));
    }

    expect(server.reads).toBe(before + 1);
    server.isHeld = false;
    await shown(view, page);
    expect(greens(view.container)).toBe(0);
  });

  // the copy keeps the sequence which was known, 2, and the server's next answer has 3
  test("gives way to the server's next answer", async () => {
    const { view, server, end, answer } = await seenQueued();
    server.isHeld = true;
    await end("succeeded");
    server.isHeld = false;

    await answer((path) =>
      jsonResponse(
        path === listPath ? { has_more: false, items: [summary(view.flight)] } : view.flight,
      ),
    );

    for (const path of [page, "/"]) {
      await shown(view, path);
      expect(greens(view.container)).toBeGreaterThan(0);
    }
    expect(screen.queryByText("Loading new briefing")).not.toBeInTheDocument();
  });

  // the second of two ended runs is taken in on top of the copy of the first
  test("keeps a failed refresh when a canceled run follows before the answer", async () => {
    const { view, server, queued, end } = await seenQueued();
    server.isHeld = true;
    await end("failed");
    server.items = [item({ ...queued, id: "j3", state: "canceled" })];
    await act(async () => {
      void view.queryClient.refetchQueries({ queryKey: ["briefing-jobs"] });
    });
    await waitFor(() =>
      expect(view.queryClient.isFetching({ queryKey: ["briefing-jobs"] })).toBe(0),
    );

    await shown(view, page);

    expect(screen.getByRole("alert")).toHaveTextContent("Could not refresh the briefing.");
  });

  test("leaves nothing to read when nothing is cached", async () => {
    const { view, server, end } = await seenQueued();
    view.queryClient.removeQueries({ queryKey: ["flights"] });
    const before = server.reads;

    await end("failed");
    await idle(view);

    expect(server.reads).toBe(before);
    await show(view, page);
    expect(greens(view.container)).toBe(0);
  });

  test("stays when a read answers with what was known before", async () => {
    const { view, server, end, answer } = await seenQueued();
    const old = { ...view.flight };
    server.isHeld = true;
    await end("failed");

    await answer((path) =>
      jsonResponse(path === listPath ? { has_more: false, items: [summary(old)] } : old),
    );
    server.isHeld = false;

    await view.goTo(page);
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    expect(greens(view.container)).toBe(0);
  });

  test.each([
    ["succeeded", "Check finished", "Loading new briefing"],
    ["failed", "Could not check", "Could not check"],
    ["canceled", "Check canceled", "Canceled"],
  ] as const)(
    "says for a first check which %s only what is known",
    async (ending, onPage, onHome) => {
      const { view, server, end } = await seenQueued({ isFirstCheck: true });
      server.isHeld = true;
      await end(ending);

      await shown(view, "/");
      expect(screen.getByRole("link", { name: /Quick check: LZA1/ })).toHaveTextContent(onHome);
      await shown(view, page);
      expect(screen.getByText(onPage)).toBeInTheDocument();
      expect(screen.queryByText("Weather check finished")).not.toBeInTheDocument();
    },
  );
});

describe("the read which follows a failed request", () => {
  const page = `/flights/${FLIGHT_ID}`;

  test.each(["a refresh which failed", "a status which is gone"])(
    "counts as failed after %s, when the view is left and the device goes offline",
    async (name) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let isHeld = false;
      const view = open(
        () => [],
        (request, path) => {
          if (path === REFRESH_PATH) {
            isHeld = true;
            return jsonResponse({}, 500);
          }
          if (path.endsWith("/briefing-status")) {
            isHeld = true;
            return jsonResponse({}, 404);
          }
          return isHeld && path === `/api/flights/${FLIGHT_ID}` ? hang(request) : undefined;
        },
        "/",
      );
      view.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 } });
      if (name === "a status which is gone") {
        Object.assign(view.flight, { briefing_job: run("queued", "j2") });
      }
      await screen.findByRole("link", { name: /Quick check: LZA1/ });
      await view.goTo(page);
      await screen.findByRole("heading", { name: "Quick check: LZA1" });
      if (name === "a refresh which failed") {
        await view.user.click(screen.getByRole("button", { name: "Refresh" }));
      }
      await waitFor(() => expect(isHeld).toBe(true), { timeout: 3_000 });
      await waitFor(() => expect(view.queryClient.isFetching()).toBeGreaterThan(0));

      await view.goTo("/settings");
      act(() => setOnline(false));
      await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));
      await view.goTo(page);

      await screen.findByRole("heading", { name: "Quick check: LZA1" });
      await waitFor(() => expect(greens(view.container)).toBe(0));
    },
  );
});

describe("a quick check which was created", () => {
  afterEach(() => {
    quickCheckSubmit.reset();
  });

  test("leaves it to the page to read the flight", async () => {
    let opened = "";
    const view = open(
      () => [],
      (request, path) =>
        path === "/api/flights" && request.method === "POST" ? accepted(greenFlight()) : undefined,
    );
    await screen.findByText("No recent checks");
    const unregister = quickCheckSubmit.registerView((flightId) => {
      opened = flightId;
    });

    act(() =>
      startQuickCheckSubmit({
        queryClient: view.queryClient,
        targetAerodrome: "LZA1",
        etdUtc: fromNow(120),
        etdBeforeMin: 15,
        etdAfterMin: 60,
        registrationId: null,
      }),
    );
    await waitFor(() => expect(opened).toBe(FLIGHT_ID));
    unregister();

    const queryKey = ["flights", FLIGHT_ID];
    expect(view.queryClient.getQueryCache().find({ queryKey, exact: true })).toBeUndefined();
  });

  test("records a refused session as one, on the list which it reads after reconnecting", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isExpired = false;
    const view = open(
      () => [],
      (request, path) => {
        if (path !== "/api/flights") {
          return undefined;
        }
        if (request.method === "POST") {
          return hang(request);
        }
        return isExpired ? jsonResponse({ message: "expired" }, 401) : undefined;
      },
    );
    await screen.findByText("No recent checks");
    act(() =>
      startQuickCheckSubmit({
        queryClient: view.queryClient,
        targetAerodrome: "LZA1",
        etdUtc: fromNow(120),
        etdBeforeMin: 15,
        etdAfterMin: 60,
        registrationId: null,
      }),
    );
    await waitFor(() => expect(view.posts).toHaveLength(1));
    act(() => setOnline(false));
    await waitFor(() => expect(quickCheckSubmit.getState().status).toBe("offline_aborted"));

    isExpired = true;
    act(() => setOnline(true));

    await waitFor(() => expect(getListFailureState()?.kind).toBe("unauthorized"));
  });
});

describe("the same user confirmed again after an expired session", () => {
  test("has the flight read again, which ends the failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isExpired = false;
    let reads = 0;
    const view = open(
      () => [],
      (_request, path) => {
        if (path !== `/api/flights/${FLIGHT_ID}`) {
          return undefined;
        }
        reads += 1;
        return isExpired ? jsonResponse({ message: "expired" }, 401) : undefined;
      },
      `/flights/${FLIGHT_ID}`,
    );
    view.queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 } });
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    const confirm = () => act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));
    // not on each read of the session
    await confirm();
    expect(reads).toBe(1);

    isExpired = true;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["flights", FLIGHT_ID] }));
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    isExpired = false;
    await confirm();

    await waitFor(() => expect(greens(view.container)).toBeGreaterThan(0));
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    expect(reads).toBe(3);
    await confirm();
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));
    expect(reads).toBe(3);
  });
});

test("tries a failed list read again after 30 s, and not sooner", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let isBroken = false;
  const view = open(
    () => [item(run("running", "j1"))],
    (_request, path) =>
      isBroken && path === "/api/briefing-jobs"
        ? jsonResponse({ message: "boom" }, 500)
        : undefined,
  );
  await rows();
  const pass = (milliseconds: number) => act(() => vi.advanceTimersByTimeAsync(milliseconds));

  isBroken = true;
  await pass(5_000);
  await pass(1_000);
  await screen.findByText("Could not load the activity.");
  isBroken = false;
  const reads = view.reads.length;
  await pass(20_000);
  expect(view.reads).toHaveLength(reads);
  await pass(11_000);

  await waitFor(() =>
    expect(screen.queryByText("Could not load the activity.")).not.toBeInTheDocument(),
  );
});

describe("a failed read and a refused refresh", () => {
  test.each([
    ["with a briefing", false],
    ["before the first briefing", true],
  ])("are two notices %s", async (_name, isFirstCheck) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = open(
      () => [],
      (_request, path) =>
        path === REFRESH_PATH
          ? jsonResponse({ code: "briefing_queue_full" }, 503, { "Retry-After": "30" })
          : undefined,
      `/flights/${FLIGHT_ID}`,
    );
    if (isFirstCheck) {
      Object.assign(view.flight, { latest_snapshot: undefined });
    }
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    act(() => recordFlightOnlineFailure(FLIGHT_ID, "error", "failed"));

    await view.user.click(
      screen.getByRole("button", { name: isFirstCheck ? "Check weather" : "Refresh" }),
    );

    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    const [read, request] = screen
      .getAllByRole("alert")
      .map((alert) => alert.closest('[data-slot="run-notice"]') ?? alert);
    const refusal =
      "The briefing queue is full, so the refresh was not started. Try again in 30 s.";
    expect(read).not.toHaveTextContent(refusal);
    expect(request).toHaveTextContent(refusal);
  });
});

describe("an answer which comes after another user signed in", () => {
  const OTHER_USER = { ...ME, user_id: "00000000-0000-4000-8000-000000000002" };

  test.each([
    ["a mark", "Briefed, going with this", () => jsonResponse(greenFlight())],
    ["a removed mark", "Unmark", () => jsonResponse(greenFlight())],
    ["a delete", "Delete flight", () => new Response(null, { status: 204 })],
    ["a failed delete", "Delete flight", () => jsonResponse({ message: "boom" }, 500)],
  ])("is dropped for %s", async (_name, action, response) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let isSwitched = false;
    let release: (() => void) | undefined;
    const view = open(
      () => [],
      (request, path) => {
        if (request.method !== "GET") {
          return new Promise<Response>((resolve) => {
            release = () => resolve(response());
          });
        }
        if (path === "/api/me") {
          return jsonResponse(isSwitched ? OTHER_USER : ME);
        }
        // the other user has no such flight
        return isSwitched && path !== "/api/flights"
          ? jsonResponse({ message: "not found" }, 404)
          : undefined;
      },
      `/flights/${FLIGHT_ID}`,
    );
    if (action === "Unmark") {
      Object.assign(view.flight, {
        briefed_snapshot_id: SNAPSHOT_ID,
        briefed_at: fromNow(-1),
      });
    }
    await screen.findByRole("heading", { name: "Quick check: LZA1" });
    if (action === "Delete flight") {
      await view.user.click(screen.getByRole("button", { name: /^Delete Quick/ }));
    }
    await view.user.click(await screen.findByRole("button", { name: action }));
    await waitFor(() => expect(release).toBeDefined());
    isSwitched = true;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));
    await screen.findByText(/You are now signed in as/);
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));
    errors.mockClear();

    await act(async () => release?.());
    await waitFor(() => expect(view.queryClient.isMutating()).toBe(0));

    expect(view.queryClient.getQueryData(["flights", FLIGHT_ID])).toBeUndefined();
    expect(screen.getByRole("heading", { name: "Flights" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not|timed out|Connection dropped/)).not.toBeInTheDocument();
    expect(errors).not.toHaveBeenCalled();
  });

  const QUICK_CHECK_READS: Record<string, unknown> = {
    "/api/quick-check/defaults": {
      etd_utc: "2026-12-26T10:00:00Z",
      etd_before_min: 15,
      etd_after_min: 60,
      recent_aerodromes: [],
      resolution_source: "none",
      preferred_inactive: false,
    },
    "/api/aircraft/registrations": {
      items: [],
      resolution_source: "none",
      preferred_inactive: false,
    },
    "/api/aircraft/types": { items: [] },
    "/api/aerodromes": { items: [] },
  };

  test.each([
    ["deleted", () => new Response(null, { status: 204 })],
    ["refused", () => jsonResponse({ message: "boom" }, 500)],
  ])("is dropped for a quick check which was %s", async (_name, response) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let isSwitched = false;
    let release: (() => void) | undefined;
    const view = open(
      () => [],
      (request, path) => {
        if (request.method === "DELETE") {
          return new Promise<Response>((resolve) => {
            release = () => resolve(response());
          });
        }
        if (path === "/api/me") {
          return jsonResponse(isSwitched ? OTHER_USER : ME);
        }
        const read = QUICK_CHECK_READS[path];
        return read ? jsonResponse(read) : undefined;
      },
      "/quick-check",
    );
    await view.user.click(await screen.findByRole("button", { name: /^Delete Quick/ }));
    await view.user.click(screen.getByRole("button", { name: "Delete flight" }));
    await waitFor(() => expect(release).toBeDefined());
    isSwitched = true;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));
    await waitFor(() => expect(view.queryClient.isFetching()).toBe(0));
    await act(async () => release?.());
    await waitFor(() => expect(view.queryClient.isMutating()).toBe(0));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await view.goTo("/quick-check");
    await view.user.click(await screen.findByRole("button", { name: /^Delete Quick/ }));
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Could not delete");
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("what a retry and the list tell", () => {
  const failed = () => [item(run("failed", "j1", { error_code: "internal_error" }))];

  test.each([
    ["a 500", 500, {}, "Could not refresh Quick check: LZA1. Open the flight to try again."],
    [
      "a cooldown",
      409,
      { code: "refresh_cooldown" },
      "Quick check: LZA1 was checked just now. Try again in 40 s.",
    ],
    [
      "no answer",
      504,
      {},
      "A check of Quick check: LZA1 may have started. Open the flight to see.",
    ],
    ["a flight which is gone", 404, {}, "Quick check: LZA1 no longer exists."],
    [
      "a full queue",
      503,
      { code: "briefing_queue_full" },
      "Could not refresh Quick check: LZA1. The briefing queue is full, so the refresh was not started. Try again in 40 s.",
    ],
  ])(
    "says of a late retry answered with %s what became of it",
    async (_name, status, body, text) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let answer: (response: Response) => void = () => {};
      const view = open(failed, (_request, path) =>
        path === REFRESH_PATH
          ? new Promise<Response>((resolve) => {
              answer = resolve;
            })
          : undefined,
      );
      await retry(view);
      await waitFor(() => expect(view.posts).toHaveLength(1));
      await view.goTo("/settings");

      await act(async () =>
        answer(
          new Response(JSON.stringify({ message: "boom", ...body }), {
            status,
            headers: { "Content-Type": "application/json", "Retry-After": "40" },
          }),
        ),
      );

      expect(await screen.findByText(text)).toBeInTheDocument();
    },
  );

  test("offers no retry when the aerodrome left the reference data", async () => {
    open(() => [item(run("failed", "j1", { error_code: "aerodrome_not_found" }))]);

    await rows();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  test("tells when older checks are not shown", async () => {
    open(failed, (_request, path) =>
      path === "/api/briefing-jobs" ? jsonResponse({ has_more: true, items: failed() }) : undefined,
    );

    await rows();
    expect(screen.getByText("Older checks are not shown.")).toBeInTheDocument();
  });
});

describe("a cancel or retry which fails after the page was left", () => {
  test.each([
    ["Retry", "failed", /Could not refresh Quick check: LZA1, as your session expired/],
    ["Cancel", "running", /was not canceled, as your session expired/],
  ] as const)("reports an expired session for %s", async (action, state, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let answer: (response: Response) => void = () => {};
    const view = open(
      () => [item(run(state, "j1"))],
      (request) =>
        request.method === "POST"
          ? new Promise<Response>((resolve) => {
              answer = resolve;
            })
          : undefined,
    );
    await rows();
    if (action === "Retry") {
      await retry(view);
    } else {
      await view.user.click(screen.getByRole("button", { name: "Cancel" }));
    }
    await waitFor(() => expect(view.posts).toHaveLength(1));
    await view.goTo("/settings");

    await act(async () => answer(jsonResponse({ message: "unauthorized" }, 401)));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});

describe("an aborted read of the activity", () => {
  test("writes nothing to the stores when its answer still comes", async () => {
    let answer = () => {};
    const view = open(
      () => [],
      (_request, path) =>
        path === "/api/briefing-jobs"
          ? new Promise<Response>((resolve) => {
              answer = () => {
                const late = item(run("succeeded", "j1"));
                late.flight.version_floor = 5;
                resolve(jsonResponse({ has_more: false, items: [late] }));
              };
            })
          : undefined,
    );
    await waitFor(() => expect(view.reads).toHaveLength(1));

    await act(() => view.queryClient.cancelQueries({ queryKey: ["briefing-jobs"] }));
    await act(async () => answer());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    const cached = { id: FLIGHT_ID, version_floor: 0 } as FlightSummary;
    expect(withoutReplaced(cached)).toBe(cached);
  });
});

describe("what the activity says about a wait", () => {
  test("says after the session expired that signing in loads the checks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    open(
      () => [],
      (_request, path) =>
        path === "/api/briefing-jobs" ? jsonResponse({ message: "expired" }, 401) : undefined,
    );

    expect(await screen.findByText("Sign in again to load the checks.")).toBeInTheDocument();
    expect(screen.getByText("Your session expired.")).toHaveAttribute("role", "status");
  });

  test("keeps the failure of the first load while it is tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isHeld = false;
    open(
      () => [],
      (request, path) => {
        if (path !== "/api/briefing-jobs") {
          return undefined;
        }
        return isHeld ? hang(request) : jsonResponse({ message: "boom" }, 400);
      },
    );
    const retry = await screen.findByRole("button", { name: "Try again" });
    isHeld = true;

    await userEvent.click(retry);

    expect(await screen.findByRole("button", { name: "Retrying..." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the activity.");
  });

  test("says that a cancel is pending", async () => {
    open(
      () => [item(run("running", "j1"))],
      (request) => (request.method === "POST" ? hang(request) : undefined),
    );

    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("button", { name: "Canceling..." })).toBeDisabled();
  });
});

describe("a check which ended without weather", () => {
  const progress = {
    stage: "evaluating" as const,
    stations: [
      { icao: "LZA1", status: "no_report" as const },
      { icao: "LZA2", status: "failed" as const },
    ],
  };

  test("is listed as finished with its stations and may be retried", async () => {
    open(() => [item(run("succeeded", "j1", { trigger: "create", progress }))]);

    const [row] = await rows();

    expect(row.querySelector('[data-slot="run-state"]')).toHaveTextContent("Finished");
    expect(within(row).getByText("LZA1: No report · LZA2: Failed")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Retry" })).toBeEnabled();
  });
});
