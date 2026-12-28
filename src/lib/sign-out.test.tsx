import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { client } from "@/api/client.gen";
import { getCsrfToken, setCsrfToken } from "@/lib/api-client";
import { AuthProvider } from "@/lib/auth";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";
import { jsonResponse } from "@/test/runs";

const KEY = "flight-briefing-sign-out";
const PENDING = "You are signed out on this device.";

const ME = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "first-token",
  settings: { display_name: "Test Pilot", units: {}, time_display: "utc", theme: "system" },
  has_unverified_aircraft: false,
  default_seed_status: "ok",
  default_seed_valid_to: "2999-12-31",
};

const OTHER = { ...ME, user_id: "00000000-0000-4000-8000-000000000002", csrf_token: "other" };

const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const revoked = () => new Response(null, { status: 204 });

function serve() {
  const server = {
    me: (): Response | Promise<Response> => jsonResponse(ME),
    logout: (): Response | Promise<Response> => revoked(),
    logouts: [] as (string | null)[],
  };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request;
      const { pathname } = new URL(request.url);
      if (pathname === "/api/me") {
        return server.me();
      }
      if (pathname === "/api/auth/logout") {
        server.logouts.push(request.headers.get("X-CSRF-Token"));
        return server.logout();
      }
      return jsonResponse({ items: [], has_more: false });
    }),
  });
  return server;
}

function open(path = "/") {
  const redirect = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const testRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFoundPage,
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider onRedirect={redirect}>
        <RouterProvider router={testRouter} />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { queryClient, testRouter, redirect };
}

const flights = () => screen.queryByRole("heading", { name: "Flights" });
const signedIn = () => waitFor(() => expect(flights()).not.toBeNull());
const signInButton = () => screen.getByRole("button", { name: "Sign in" });
const signOut = () =>
  userEvent.click(screen.getAllByRole("button", { name: "Sign out" })[0] as HTMLElement);
// time for a message to arrive and for what it starts
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
// keeps a sign-out of this tab from finishing until it is released
function holdCancel(queryClient: QueryClient) {
  const cancel = queryClient.cancelQueries.bind(queryClient);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spy = vi.spyOn(queryClient, "cancelQueries").mockImplementationOnce(async () => {
    await held;
    await cancel();
  });
  return { spy, release: () => act(async () => release()) };
}
// as another tab writes it, which the browser tells every other one
const otherTabStores = (value: string | null) =>
  act(async () => {
    if (value === null) {
      window.localStorage.removeItem(KEY);
    } else {
      window.localStorage.setItem(KEY, value);
    }
    window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
  });

describe("a sign-out which the server was not told of", () => {
  beforeEach(() => {
    setCsrfToken(null);
    window.localStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("is noted before the request, and forgotten once the server answers", async () => {
    const server = serve();
    let noted: string | null = null;
    server.logout = () => {
      noted = window.localStorage.getItem(KEY);
      return revoked();
    };
    open();
    await signedIn();

    await signOut();

    await waitFor(() => expect(signInButton()).toBeEnabled());
    expect(noted).toBe(ME.user_id);
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(screen.queryByText(PENDING)).toBeNull();
  });

  test("stays in force after a reload, and nothing of the session is shown", async () => {
    const server = serve();
    server.logout = offline;
    open();
    await signedIn();
    await signOut();
    expect(await screen.findByText(PENDING)).toBeInTheDocument();
    expect(screen.getByText("The server could not be told yet.")).toBeInTheDocument();
    expect(screen.getByText("Clear browser cookies on a shared device.")).toBeInTheDocument();
    expect(screen.queryByText(/could not be revoked/)).toBeNull();

    cleanup();
    const { testRouter } = open("/settings");

    await waitFor(() => expect(testRouter.state.location.pathname).toBe("/login"));
    expect(await screen.findByText(PENDING)).toBeInTheDocument();
    expect(testRouter.state.location.search).toEqual({});
    expect(flights()).toBeNull();
    expect(screen.queryByText("Test Pilot")).toBeNull();
    // the logout, the attempt after it and the one of the start
    expect(server.logouts).toHaveLength(3);
    expect(getCsrfToken()).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBe(ME.user_id);
  });

  test.each(["/", "/login"])("is finished at the next start on %s", async (path) => {
    window.localStorage.setItem(KEY, ME.user_id);
    const server = serve();
    let answer = () => {};
    server.logout = () =>
      new Promise<Response>((resolve) => {
        answer = () => resolve(revoked());
      });
    open(path);

    expect(await screen.findByText("Signing out...")).toBeInTheDocument();
    await waitFor(() => expect(server.logouts).toEqual(["first-token"]));
    expect(flights()).toBeNull();
    server.me = () => jsonResponse({ message: "unauthorized" }, 401);
    await act(async () => answer());

    await waitFor(() => expect(signInButton()).toBeEnabled());
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(screen.queryByText(PENDING)).toBeNull();
    expect(getCsrfToken()).toBeNull();
  });

  test.each([
    ["the session is over", 401, undefined],
    ["the account is refused", 403, "account_not_allowed"],
  ])("is dropped when %s", async (_case, status, code) => {
    window.localStorage.setItem(KEY, ME.user_id);
    const server = serve();
    server.me = () => jsonResponse({ message: "no", code }, status);
    open();

    await waitFor(() => expect(window.localStorage.getItem(KEY)).toBeNull());
    await waitFor(() => expect(screen.queryByText("Signing out...")).toBeNull());
    expect(screen.queryByText(PENDING)).toBeNull();
    expect(server.logouts).toEqual([]);
  });

  test("is dropped for another user, who keeps the session", async () => {
    window.localStorage.setItem(KEY, ME.user_id);
    const server = serve();
    server.me = () => jsonResponse(OTHER);
    open();

    await signedIn();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(server.logouts).toEqual([]);
  });

  test("is retried by Try again and by a reconnect", async () => {
    window.localStorage.setItem(KEY, ME.user_id);
    const server = serve();
    server.me = offline;
    open();
    await screen.findByText(PENDING);

    server.me = () => jsonResponse(ME);
    server.logout = () => jsonResponse({ message: "boom" }, 500);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(server.logouts).toHaveLength(1));

    act(() => setOnline(false));
    expect(screen.getByRole("button", { name: "Try again" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(signInButton()).toBeDisabled();

    server.logout = revoked;
    act(() => setOnline(true));

    await waitFor(() => expect(screen.queryByText(PENDING)).toBeNull());
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(signInButton()).toBeEnabled();
  });

  test("is finished before Sign in, which stays while that fails", async () => {
    window.localStorage.setItem(KEY, ME.user_id);
    const server = serve();
    server.me = offline;
    const { redirect } = open();
    await screen.findByText(PENDING);
    expect(screen.queryByText("The server could not be reached.")).toBeNull();

    await userEvent.click(signInButton());

    expect(await screen.findByText("The server could not be reached.")).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();

    server.me = () => jsonResponse(ME);
    await userEvent.click(signInButton());

    await waitFor(() => expect(redirect).toHaveBeenCalledWith("/api/auth/login"));
    expect(server.logouts).toEqual(["first-token"]);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  test("clears the other tabs, which say so only once the server could not be told", async () => {
    const server = serve();
    const me = vi.spyOn(server, "me");
    const other = new BroadcastChannel("flight-briefing-session");
    const { testRouter } = open("/settings");
    await waitFor(() => expect(me).toHaveBeenCalled());
    await screen.findByRole("button", { name: "Save settings" });
    me.mockClear();

    await otherTabStores(ME.user_id);
    other.postMessage("signed_out");
    await settle();

    expect(screen.getByText("You signed out in another tab.")).toBeInTheDocument();
    expect(screen.queryByText(PENDING)).toBeNull();
    expect(testRouter.state.location.search).toEqual({});
    expect(me).not.toHaveBeenCalled();

    other.postMessage("sign_out_failed");

    expect(await screen.findByText(PENDING)).toBeInTheDocument();
    expect(screen.queryByText("You signed out in another tab.")).toBeNull();

    await otherTabStores(null);

    await waitFor(() => expect(screen.queryByText(PENDING)).toBeNull());
    expect(screen.getByText("You signed out in another tab.")).toBeInTheDocument();
    expect(signInButton()).toBeEnabled();
    expect(me).not.toHaveBeenCalled();
    other.close();
  });

  test("hears of the failed attempt while it still clears the tab", async () => {
    const server = serve();
    const other = new BroadcastChannel("flight-briefing-session");
    const { queryClient } = open();
    await signedIn();
    const { spy, release } = holdCancel(queryClient);
    await otherTabStores(ME.user_id);

    other.postMessage("sign_out_failed");
    await settle();
    await release();

    expect(await screen.findByText(PENDING)).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(server.logouts).toEqual([]);
    other.close();
  });

  test("takes a new session which it hears of while it still clears the tab", async () => {
    serve();
    const other = new BroadcastChannel("flight-briefing-session");
    const { queryClient } = open();
    await signedIn();
    const { release } = holdCancel(queryClient);
    await otherTabStores(ME.user_id);

    await otherTabStores(null);
    other.postMessage("session_changed");
    await settle();
    await release();

    await signedIn();
    other.close();
  });

  test("redirects nowhere for an attempt which a new session has overtaken", async () => {
    window.localStorage.setItem(KEY, ME.user_id);
    const server = serve();
    server.me = offline;
    const other = new BroadcastChannel("flight-briefing-session");
    const { redirect } = open();
    await screen.findByText(PENDING);
    let answer = () => {};
    server.me = () =>
      new Promise<Response>((resolve) => {
        answer = () => resolve(jsonResponse(ME));
      });
    await userEvent.click(signInButton());

    server.me = () => jsonResponse(ME);
    await otherTabStores(null);
    other.postMessage("session_changed");
    await signedIn();
    await act(async () => answer());
    await settle();

    expect(redirect).not.toHaveBeenCalled();
    other.close();
  });

  test("is finished before Sign in in another tab, too", async () => {
    const server = serve();
    const { redirect } = open();
    await signedIn();
    await otherTabStores(ME.user_id);
    await waitFor(() => expect(signInButton()).toBeEnabled());

    await userEvent.click(signInButton());

    await waitFor(() => expect(redirect).toHaveBeenCalled());
    expect(server.logouts).toEqual(["first-token"]);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  test("tells the other tabs that the server could not be told", async () => {
    const server = serve();
    server.logout = offline;
    const other = new BroadcastChannel("flight-briefing-session");
    const received: unknown[] = [];
    other.onmessage = ({ data }) => received.push(data);
    open();
    await signedIn();

    await signOut();

    await waitFor(() => expect(received).toContain("sign_out_failed"));
    other.close();
  });

  test("claims nothing when the session is of another user by now", async () => {
    const server = serve();
    const other = new BroadcastChannel("flight-briefing-session");
    const received: unknown[] = [];
    other.onmessage = ({ data }) => received.push(data);
    open("/settings");
    await screen.findByRole("button", { name: "Save settings" });
    server.me = () => jsonResponse(OTHER);
    server.logout = () => jsonResponse({ message: "no", code: "csrf_rejected" }, 403);
    received.length = 0;

    await signOut();

    expect(await screen.findByText(/You are now signed in as/)).toBeInTheDocument();
    expect(screen.queryByText(PENDING)).toBeNull();
    expect(screen.queryByText(/could not be revoked/)).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(server.logouts).toEqual(["first-token"]);
    await waitFor(() => expect(received).toContain("session_changed"));
    expect(received).not.toContain("sign_out_failed");
    other.close();
  });

  test("keeps a session which arrived while an attempt was under way", async () => {
    window.localStorage.setItem(KEY, ME.user_id);
    const server = serve();
    server.me = offline;
    const other = new BroadcastChannel("flight-briefing-session");
    open();
    await screen.findByText(PENDING);
    let answer = () => {};
    server.me = () =>
      new Promise<Response>((resolve) => {
        answer = () => resolve(jsonResponse(ME));
      });
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    // the same user has signed in again in another tab
    server.me = () => jsonResponse(ME);
    await otherTabStores(null);
    other.postMessage("session_changed");
    await signedIn();
    await act(async () => answer());
    await settle();

    expect(flights()).not.toBeNull();
    expect(getCsrfToken()).toBe("first-token");
    other.close();
  });

  // as a tab which was in the background while another one signed out offline
  async function findFlagByCheck(server: ReturnType<typeof serve>) {
    open();
    await signedIn();
    window.localStorage.setItem(KEY, ME.user_id);
    act(() => void window.dispatchEvent(new Event("blur")));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(server.logouts).toEqual(["first-token"]));
  }

  test("ends and revokes a session whose check finds it, when the tab heard nothing", async () => {
    const server = serve();

    await findFlagByCheck(server);

    await waitFor(() => expect(window.localStorage.getItem(KEY)).toBeNull());
    await waitFor(() => expect(signInButton()).toBeEnabled());
    expect(screen.queryByText(PENDING)).toBeNull();
    expect(flights()).toBeNull();
    expect(getCsrfToken()).toBeNull();
    expect(server.logouts).toHaveLength(1);
  });

  test("keeps the sign-out which its check finds while the logout fails, without a loop", async () => {
    const server = serve();
    server.logout = () => jsonResponse({ message: "boom" }, 500);
    const me = vi.spyOn(server, "me");
    const other = new BroadcastChannel("flight-briefing-session");
    const received: unknown[] = [];
    other.onmessage = ({ data }) => received.push(data);

    await findFlagByCheck(server);

    expect(await screen.findByText(PENDING)).toBeInTheDocument();
    await waitFor(() => expect(received).toContain("sign_out_failed"));
    me.mockClear();
    act(() => void window.dispatchEvent(new Event("blur")));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await settle();

    expect(me).not.toHaveBeenCalled();
    expect(server.logouts).toHaveLength(1);
    expect(window.localStorage.getItem(KEY)).toBe(ME.user_id);
    expect(flights()).toBeNull();
    other.close();
  });

  test("is as before without storage", async () => {
    for (const method of ["getItem", "setItem", "removeItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException("blocked", "SecurityError");
      });
    }
    const server = serve();
    server.logout = offline;
    const { testRouter } = open();
    await signedIn();

    await signOut();

    expect(await screen.findByText(/could not be revoked/)).toBeInTheDocument();
    expect(testRouter.state.location.search).toEqual({ error: "logout_failed" });
    expect(screen.queryByText(PENDING)).toBeNull();
  });
});
