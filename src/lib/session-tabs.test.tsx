import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { type FlightSummary, getSettings, patchSettings } from "@/api";
import { client } from "@/api/client.gen";
import { getCsrfToken, setCsrfToken } from "@/lib/api-client";
import { AuthProvider, useAuth } from "@/lib/auth";
import { inSession, SessionEndedError, useBriefingRun, withoutReplaced } from "@/lib/briefing-runs";
import { getListFailureState } from "@/lib/briefing-trust";
import { flightsQueryOptions } from "@/lib/queries";
import { jsonResponse, makeRun, statusResponse } from "@/test/runs";

const ME = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "first-token",
  settings: { units: {}, time_display: "utc", theme: "system" },
  has_unverified_aircraft: false,
  default_seed_status: "ok",
  default_seed_valid_to: "2999-12-31",
};

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";

// the channel of another tab of this browser
let other: BroadcastChannel;
let received: unknown[] = [];

afterEach(() => {
  other.close();
  setCsrfToken(null);
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function serve() {
  const server = {
    me: () => jsonResponse(ME),
    other: (_request: Request): Response | Promise<Response> => jsonResponse({}),
    checks: 0,
    saves: [] as (string | null)[],
  };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request;
      if (new URL(request.url).pathname === "/api/me") {
        server.checks += 1;
        return server.me();
      }
      if (request.method !== "GET") {
        server.saves.push(request.headers.get("X-CSRF-Token"));
      }
      return server.other(request);
    }),
  });
  return server;
}

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="status">{auth.status}</p>
      <p data-testid="signed-out">{String(auth.isSignedOutElsewhere)}</p>
      <button type="button" onClick={() => void auth.logout()}>
        Sign out
      </button>
    </div>
  );
}

async function openTab() {
  received = [];
  other = new BroadcastChannel("flight-briefing-session");
  other.onmessage = ({ data }) => received.push(data);
  const server = serve();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </QueryClientProvider>,
  );
  await status("authenticated");
  queryClient.setQueryData(["flights"], "of this user");
  return { server, queryClient };
}

const status = (value: string) =>
  waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent(value));
// time for a message to arrive and for what it starts
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
const focus = () => act(async () => void window.dispatchEvent(new Event("focus")));

describe("tabs", () => {
  test("tells the others once after its first session, with the kind of event only", async () => {
    await openTab();
    await settle();
    expect(received).toEqual(["session_changed"]);

    other.postMessage("session_changed");
    await settle();

    expect(received).toEqual(["session_changed"]);
  });

  test("tells the others of its sign-out", async () => {
    const { server } = await openTab();
    server.other = () => new Response(null, { status: 204 });

    act(() => screen.getByRole("button", { name: "Sign out" }).click());

    await status("unauthenticated");
    await waitFor(() => expect(received).toContain("signed_out"));
  });

  test("clears itself after a sign-out in another tab, without asking the server", async () => {
    const { server, queryClient } = await openTab();
    const pending = inSession(new Promise((resolve) => setTimeout(resolve, 100)));
    const dropped = expect(pending).rejects.toBeInstanceOf(SessionEndedError);

    other.postMessage("signed_out");

    await status("unauthenticated");
    expect(screen.getByTestId("signed-out")).toHaveTextContent("true");
    expect(queryClient.getQueryData(["flights"])).toBeUndefined();
    expect(getCsrfToken()).toBeNull();
    expect(server.checks).toBe(1);
    await dropped;
  });

  test("ignores a sign-out of another tab while it has no session", async () => {
    received = [];
    other = new BroadcastChannel("flight-briefing-session");
    const server = serve();
    server.me = () => jsonResponse({ message: "no" }, 401);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </QueryClientProvider>,
    );
    await status("unauthenticated");

    other.postMessage("signed_out");
    await settle();

    expect(screen.getByTestId("signed-out")).toHaveTextContent("false");
  });

  test.each(["expired", "refused"])("clears an %s session after it", async (state) => {
    const { server } = await openTab();
    const refused = () => jsonResponse({ message: "no", code: "account_not_allowed" }, 403);
    server.me = state === "refused" ? refused : () => jsonResponse(ME);
    server.other = state === "refused" ? refused : () => jsonResponse({ message: "no" }, 401);
    await act(() => getSettings());
    await status(state === "refused" ? "error" : "session-expired");

    other.postMessage("signed_out");

    await status("unauthenticated");
  });

  test("goes on without a channel when the browser refuses one", async () => {
    vi.resetModules();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        constructor() {
          throw new DOMException("denied", "SecurityError");
        }
      },
    );
    const { listenToOtherTabs, tellOtherTabs } = await import("@/lib/tab-messages");

    expect(() => tellOtherTabs("signed_out")).not.toThrow();
    expect(() => listenToOtherTabs(() => {})()).not.toThrow();
    // for the cleanup, which closes it
    vi.unstubAllGlobals();
    other = new BroadcastChannel("flight-briefing-session");
  });

  test("asks itself after a sign-in in another tab and keeps its data for the same user", async () => {
    const { server, queryClient } = await openTab();
    server.me = () => jsonResponse({ ...ME, csrf_token: "second-token" });

    other.postMessage("session_changed");

    await waitFor(() => expect(getCsrfToken()).toBe("second-token"));
    expect(queryClient.getQueryData(["flights"])).toBe("of this user");
  });

  test.each([
    [
      "a list",
      () =>
        jsonResponse({
          has_more: false,
          items: [{ id: FLIGHT_ID, version_floor: 5, briefing_sequence: 5, changed_profiles: [] }],
        }),
    ],
    ["a failure", () => jsonResponse({ message: "boom" }, 500)],
  ])("writes nothing of %s which answers after a switch of the user", async (_name, late) => {
    const { server, queryClient } = await openTab();
    queryClient.removeQueries({ queryKey: ["flights"] });
    let answer = () => {};
    server.other = () =>
      new Promise<Response>((resolve) => {
        answer = () => resolve(late());
      });
    const read = queryClient.fetchQuery(flightsQueryOptions(queryClient)).catch(() => {});
    server.me = () => jsonResponse({ ...ME, user_id: "another", csrf_token: "second-token" });
    other.postMessage("session_changed");
    await waitFor(() => expect(getCsrfToken()).toBe("second-token"));

    await act(async () => answer());
    await read;
    await settle();

    const cached = { id: FLIGHT_ID, version_floor: 0 } as FlightSummary;
    expect(withoutReplaced(cached)).toBe(cached);
    expect(getListFailureState()).toBeNull();
    expect(queryClient.getQueryData(["flights"])).toBeUndefined();
  });

  test("drops the data of the previous user after a sign-in of another one", async () => {
    const { server, queryClient } = await openTab();
    server.me = () => jsonResponse({ ...ME, user_id: "another", csrf_token: "second-token" });

    other.postMessage("session_changed");

    await waitFor(() => expect(queryClient.getQueryData(["flights"])).toBeUndefined());
    expect(getCsrfToken()).toBe("second-token");
  });
});

describe("two pages", () => {
  // a page has its own modules, and so its own channel
  async function loadPage() {
    vi.resetModules();
    return {
      auth: await import("@/lib/auth"),
      client: (await import("@/api/client.gen")).client,
    };
  }

  test("announce a user once each, also a page which is told while it loads", async () => {
    received = [];
    other = new BroadcastChannel("flight-briefing-session");
    other.onmessage = ({ data }) => received.push(data);
    const answers: Array<() => void> = [];
    const fetch = () =>
      new Promise<Response>((resolve) => {
        answers.push(() => resolve(jsonResponse(ME)));
      });
    for (const page of [await loadPage(), await loadPage()]) {
      page.client.setConfig({ baseUrl: window.location.origin, fetch });
      render(
        <QueryClientProvider client={new QueryClient()}>
          <page.auth.AuthProvider>{null}</page.auth.AuthProvider>
        </QueryClientProvider>,
      );
    }
    await waitFor(() => expect(answers).toHaveLength(2));

    // the first page has its session, the second one is told while its own check is pending
    await act(async () => answers[0]());
    await settle();
    // the second one has its session, the first one is told and asks again
    await act(async () => answers[1]());
    await waitFor(() => expect(answers).toHaveLength(3));
    await act(async () => answers[2]());
    await settle();

    expect(received).toEqual(["session_changed", "session_changed"]);
    expect(answers).toHaveLength(3);
  });
});

describe("the check of the session", () => {
  test("runs on focus at most every 30 s, and at once while the session is expired", async () => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const { server } = await openTab();

    await focus();
    await waitFor(() => expect(server.checks).toBe(2));
    now += 29_000;
    await focus();
    await settle();
    expect(server.checks).toBe(2);
    now += 1_000;
    await focus();
    await waitFor(() => expect(server.checks).toBe(3));

    server.other = () => jsonResponse({ message: "unauthorized" }, 401);
    await act(() => getSettings());
    await status("session-expired");
    await focus();

    await waitFor(() => expect(server.checks).toBe(4));
  });

  test("changes nothing when it fails without a 401 or a refusal", async () => {
    const { server, queryClient } = await openTab();
    server.me = () => jsonResponse({ message: "boom" }, 500);

    await focus();
    // one retry follows the failed check
    await waitFor(() => expect(queryClient.getQueryState(["me"])?.status).toBe("error"), {
      timeout: 3_000,
    });

    expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    expect(queryClient.getQueryData(["flights"])).toBe("of this user");
  });

  test("follows a refused security token, and sends nothing again", async () => {
    const { server } = await openTab();
    server.me = () => jsonResponse({ ...ME, csrf_token: "second-token" });
    server.other = () => jsonResponse({ message: "no", code: "csrf_rejected" }, 403);

    await act(() => patchSettings({ body: { time_display: "local" } }));

    await waitFor(() => expect(getCsrfToken()).toBe("second-token"));
    expect(server.saves).toEqual(["first-token"]);
  });

  test("polls no run of an account which is no longer allowed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { server, queryClient } = await openTab();
    queryClient.removeQueries({ queryKey: ["flights"] });
    const job = makeRun("running");
    let polls = 0;
    server.other = () => {
      polls += 1;
      return statusResponse(job, null);
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const shown = {
      id: FLIGHT_ID,
      briefing_sequence: 1,
      briefing_job: job,
      version_floor: 0,
    } as FlightSummary;
    renderHook(() => useBriefingRun(FLIGHT_ID, shown), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(1_100));
    expect(polls).toBe(1);

    server.me = () => jsonResponse({ message: "no", code: "account_not_allowed" }, 403);
    await focus();
    await status("error");
    const before = polls;
    await act(() => vi.advanceTimersByTimeAsync(30_000));

    expect(polls).toBe(before);
    vi.useRealTimers();
  });

  test("drops the late answers of an account which is no longer allowed", async () => {
    const { server } = await openTab();
    let answer = () => {};
    const late = inSession(
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
    );
    const dropped = expect(late).rejects.toBeInstanceOf(SessionEndedError);
    const refused = () => jsonResponse({ message: "no", code: "account_not_allowed" }, 403);
    server.me = refused;
    server.other = refused;

    await act(() => getSettings());
    await status("error");
    answer();

    await dropped;
  });
});
