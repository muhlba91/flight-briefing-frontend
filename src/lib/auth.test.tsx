import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { FlightDetail } from "@/api";
import { getSettings, type MeResponse, patchSettings } from "@/api";
import { client } from "@/api/client.gen";
import { Toaster } from "@/components/ui/toast";
import { getCsrfToken, setCsrfToken, unwrapApiResult } from "@/lib/api-client";
import { AuthProvider, buildLoginUrl, SessionExpiredBanner, useAuth } from "@/lib/auth";
import { nextReadNumber, receiveFlight } from "@/lib/briefing-runs";
import { getFlightFailureState, recordFlightOnlineFailure } from "@/lib/briefing-trust";
import { showErrorToast } from "@/lib/error-toast";
import { ThemeProvider } from "@/lib/theme";
import { ThemeToggle } from "@/test/theme-toggle";

const TEST_ME: MeResponse = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "test-csrf-token-123",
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
    theme: "dark",
    preferred_registration_id: "00000000-0000-4000-8000-000000000010",
  },
  preferred_registration_id: "00000000-0000-4000-8000-000000000010",
  has_unverified_aircraft: true,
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

function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, retryDelay: 0 },
      mutations: { retry: false },
    },
  });
}

function Recorder({ seen }: { seen: string[] }) {
  const auth = useAuth();
  seen.push(`${auth.status} ${auth.user?.id}`);
  return null;
}

function AuthProbe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="auth-status">{auth.status}</p>
      <p data-testid="auth-error">{auth.errorMessage ?? "none"}</p>
      <p data-testid="auth-email">{auth.user?.email ?? "none"}</p>
      <p data-testid="auth-seed">{auth.seed.edition ?? "none"}</p>
      <p data-testid="auth-seed-status">{auth.seed.status}</p>
      <p data-testid="auth-unverified">{String(auth.hasUnverifiedAircraft)}</p>
      {auth.status === "session-expired" ? <SessionExpiredBanner onSignIn={auth.login} /> : null}
      <button
        type="button"
        onClick={() => {
          auth.login();
        }}
      >
        Trigger login
      </button>
      <button
        type="button"
        onClick={() => {
          void auth.logout();
        }}
      >
        Trigger logout
      </button>
      <button
        type="button"
        onClick={() => {
          void auth.refresh();
        }}
      >
        Trigger refresh
      </button>
    </div>
  );
}

function FailedRead() {
  const query = useQuery({
    queryKey: ["failed-read"],
    queryFn: async () => unwrapApiResult(await getSettings()),
  });
  return <p data-testid="read">{query.status}</p>;
}

describe("buildLoginUrl", () => {
  test("includes ?next= for safe relative paths and rejects root, login, api, and unsafe paths", () => {
    expect(buildLoginUrl("/")).toBe("/api/auth/login");
    expect(buildLoginUrl("/login")).toBe("/api/auth/login");
    expect(buildLoginUrl("/login?error=logout_failed")).toBe("/api/auth/login");
    expect(buildLoginUrl("/login/foo")).toBe("/api/auth/login");
    expect(buildLoginUrl("/api")).toBe("/api/auth/login");
    expect(buildLoginUrl("/api/settings")).toBe("/api/auth/login");
    expect(buildLoginUrl("//evil.example")).toBe("/api/auth/login");
    expect(buildLoginUrl("/a/..//evil.example")).toBe("/api/auth/login");
    expect(buildLoginUrl("/.//evil.example")).toBe("/api/auth/login");
    expect(buildLoginUrl("/\\evil.example")).toBe("/api/auth/login");
    expect(buildLoginUrl("/\t/evil.example")).toBe("/api/auth/login");
    expect(buildLoginUrl("/profiles?tab=minima")).toBe(
      "/api/auth/login?next=%2Fprofiles%3Ftab%3Dminima",
    );
  });
});

describe("AuthProvider", () => {
  beforeEach(() => {
    setCsrfToken(null);
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("loads authenticated session, exposes metadata, and attaches CSRF header on mutations", async () => {
    const requests: Request[] = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        requests.push(req);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(TEST_ME);
        }
        if (url.pathname === "/api/settings") {
          return jsonResponse(TEST_ME.settings);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createTestQueryClient();
    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <AuthProbe />
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    });

    expect(screen.getByTestId("auth-email")).toHaveTextContent("pilot@example.test");
    expect(screen.getByTestId("auth-seed")).toHaveTextContent("2026-12-01-test");
    expect(screen.getByTestId("auth-seed-status")).toHaveTextContent("ok");
    expect(screen.getByTestId("auth-unverified")).toHaveTextContent("true");
    expect(getCsrfToken()).toBe("test-csrf-token-123");

    await getSettings();
    await patchSettings({ body: { time_display: "local" } });

    const settingsGet = requests.find(
      (req) =>
        new URL(req.url, window.location.origin).pathname === "/api/settings" &&
        req.method === "GET",
    );
    const settingsPatch = requests.find(
      (req) =>
        new URL(req.url, window.location.origin).pathname === "/api/settings" &&
        req.method === "PATCH",
    );

    expect(settingsGet?.headers.get("X-CSRF-Token")).toBeNull();
    expect(settingsPatch?.headers.get("X-CSRF-Token")).toBe("test-csrf-token-123");
    expect(settingsPatch?.credentials).toBe("same-origin");
  });

  test("handles initial 401 as unauthenticated and passes current path via ?next= in login()", async () => {
    const user = userEvent.setup();
    const onRedirect = vi.fn();
    window.history.replaceState({}, "", "/settings");

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401)),
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider onRedirect={onRedirect}>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("unauthenticated");
    });
    expect(getCsrfToken()).toBeNull();

    await user.click(screen.getByRole("button", { name: "Trigger login" }));
    expect(onRedirect).toHaveBeenCalledWith("/api/auth/login?next=%2Fsettings");
  });

  test("distinguishes 5xx failure as error state rather than unauthenticated and recovers on retry", async () => {
    const user = userEvent.setup();
    let fail = true;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        if (fail) {
          return jsonResponse({ message: "service unavailable" }, 503);
        }
        return jsonResponse(TEST_ME);
      }),
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("error");
    });
    expect(screen.getByTestId("auth-error")).toHaveTextContent(
      "Could not reach the briefing server.",
    );

    fail = false;
    await user.click(screen.getByRole("button", { name: "Trigger refresh" }));
    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    });
  });

  test("transitions to session-expired on subsequent 401 without discarding visible screen data", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(TEST_ME);
        }
        return jsonResponse({ message: "unauthorized" }, 401);
      }),
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    });

    await getSettings();

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("session-expired");
    });

    expect(screen.getByTestId("auth-email")).toHaveTextContent("pilot@example.test");
    expect(screen.getByText(/Your session expired/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  test("notices on focus that the user signed in again in another tab", async () => {
    let signedIn = true;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        return url.pathname === "/api/me" && signedIn
          ? jsonResponse(TEST_ME)
          : jsonResponse({ message: "unauthorized" }, 401);
      }),
    });
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <AuthProvider>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );
    const status = () => screen.getByTestId("auth-status");
    await waitFor(() => expect(status()).toHaveTextContent("authenticated"));
    signedIn = false;
    await getSettings();
    await waitFor(() => expect(status()).toHaveTextContent("session-expired"));

    signedIn = true;
    // the listener is added by an effect of the expired session
    await act(async () => {});
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(status()).toHaveTextContent("authenticated"));
  });

  test("reads a failed query again once the same user has signed in again", async () => {
    let signedIn = true;
    let fails = true;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        if (!signedIn) {
          return jsonResponse({ message: "unauthorized" }, 401);
        }
        if (url.pathname === "/api/me") {
          return jsonResponse(TEST_ME);
        }
        return fails ? jsonResponse({ message: "boom" }, 500) : jsonResponse({});
      }),
    });
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <AuthProvider>
          <AuthProbe />
          <FailedRead />
        </AuthProvider>
      </QueryClientProvider>,
    );
    const status = () => screen.getByTestId("auth-status");
    await waitFor(() => expect(screen.getByTestId("read")).toHaveTextContent("error"));
    signedIn = false;
    await getSettings();
    await waitFor(() => expect(status()).toHaveTextContent("session-expired"));

    signedIn = true;
    fails = false;
    await act(async () => {});
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(screen.getByTestId("read")).toHaveTextContent("success"));
  });

  test("ends the session when a read says that the account is not allowed, with one check", async () => {
    let isAllowed = true;
    let checks = 0;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL((input as Request).url);
        if (url.pathname === "/api/me") {
          checks += 1;
        }
        return isAllowed
          ? jsonResponse(TEST_ME)
          : jsonResponse({ message: "Forbidden", code: "account_not_allowed" }, 403);
      }),
    });
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <AuthProvider>
          <AuthProbe />
          <Toaster>{null}</Toaster>
        </AuthProvider>
      </QueryClientProvider>,
    );
    const status = () => screen.getByTestId("auth-status");
    await waitFor(() => expect(status()).toHaveTextContent("authenticated"));

    showErrorToast("save:a", "Could not save OE-TST1.");
    expect(await screen.findByText("Could not save OE-TST1.")).toBeInTheDocument();

    isAllowed = false;
    await Promise.all([getSettings(), getSettings()]);

    await waitFor(() => expect(status()).toHaveTextContent("error"));
    expect(screen.getByTestId("auth-error")).toHaveTextContent(/not allowed|no longer allowed/i);
    await waitFor(() => expect(screen.queryByText("Could not save OE-TST1.")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(checks).toBe(2);
  });

  test("never shows the data of the refused user to the one who signs in next", async () => {
    let me = () => jsonResponse(TEST_ME);
    client.setConfig({ baseUrl: window.location.origin, fetch: vi.fn(async () => me()) });
    const queryClient = createTestQueryClient();
    const seen: string[] = [];
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthProbe />
          <Recorder seen={seen} />
        </AuthProvider>
      </QueryClientProvider>,
    );
    const status = () => screen.getByTestId("auth-status");
    await waitFor(() => expect(status()).toHaveTextContent("authenticated"));
    queryClient.setQueryData(["flights"], ["of the first user"]);
    me = () => jsonResponse({ message: "no", code: "account_not_allowed" }, 403);
    await userEvent.click(screen.getByRole("button", { name: "Trigger refresh" }));
    await waitFor(() => expect(status()).toHaveTextContent("error"));
    seen.length = 0;

    me = () => jsonResponse({ ...TEST_ME, user_id: "another" });
    await userEvent.click(screen.getByRole("button", { name: "Trigger refresh" }));
    await waitFor(() => expect(status()).toHaveTextContent("authenticated"));

    expect(seen).not.toContain(`authenticated ${TEST_ME.user_id}`);
    expect(queryClient.getQueryData(["flights"])).toBeUndefined();
  });

  test("logout sends POST /api/auth/logout with CSRF header, clears caches, and reports serverRevoked", async () => {
    const user = userEvent.setup();
    const onLogoutComplete = vi.fn();
    const logoutRequests: Request[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(TEST_ME);
        }
        if (url.pathname === "/api/auth/logout") {
          logoutRequests.push(req);
          return new Response(null, { status: 204 });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createTestQueryClient();
    queryClient.setQueryData(["settings"], TEST_ME.settings);

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider onLogoutComplete={onLogoutComplete}>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    });

    await user.click(screen.getByRole("button", { name: "Trigger logout" }));

    await waitFor(() => {
      expect(onLogoutComplete).toHaveBeenCalledWith({ serverRevoked: true, isPending: false });
    });

    expect(screen.getByTestId("auth-status")).toHaveTextContent("unauthenticated");
    const logoutRequest = logoutRequests[0];
    expect(logoutRequest).toBeDefined();
    expect(logoutRequest?.method).toBe("POST");
    expect(logoutRequest?.headers.get("X-CSRF-Token")).toBe("test-csrf-token-123");
    expect(getCsrfToken()).toBeNull();
    expect(queryClient.getQueryData(["settings"])).toBeUndefined();
  });

  test("logout still clears local caches and keeps the sign-out when server returns 500", async () => {
    const user = userEvent.setup();
    const onLogoutComplete = vi.fn();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(TEST_ME);
        }
        if (url.pathname === "/api/auth/logout") {
          return jsonResponse({ message: "internal error" }, 500);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createTestQueryClient();
    queryClient.setQueryData(["settings"], TEST_ME.settings);

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider onLogoutComplete={onLogoutComplete}>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    });

    await user.click(screen.getByRole("button", { name: "Trigger logout" }));

    await waitFor(() => {
      expect(onLogoutComplete).toHaveBeenCalledWith({ serverRevoked: false, isPending: true });
    });

    expect(getCsrfToken()).toBeNull();
    expect(queryClient.getQueryData(["settings"])).toBeUndefined();
  });

  test("logout guards re-entrancy and waits for the server before transitioning to unauthenticated", async () => {
    const user = userEvent.setup();
    const onLogoutComplete = vi.fn();
    let logoutCalls = 0;
    let answerLogout = () => {};

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(TEST_ME);
        }
        if (url.pathname === "/api/auth/logout") {
          logoutCalls += 1;
          await new Promise<void>((resolve) => {
            answerLogout = resolve;
          });
          return new Response(null, { status: 204 });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider onLogoutComplete={onLogoutComplete}>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    });

    const logoutButton = screen.getByRole("button", { name: "Trigger logout" });
    await user.click(logoutButton);
    await user.click(logoutButton);

    await waitFor(() => {
      expect(logoutCalls).toBe(1);
    });
    expect(screen.getByTestId("auth-status")).not.toHaveTextContent("unauthenticated");
    expect(onLogoutComplete).not.toHaveBeenCalled();

    answerLogout();

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("unauthenticated");
    });
    expect(onLogoutComplete).toHaveBeenCalledWith({ serverRevoked: true, isPending: false });
  });

  test("an aborted in-flight getMe during logout does not restore CSRF token", async () => {
    const user = userEvent.setup();
    const onLogoutComplete = vi.fn();
    let meCalls = 0;
    const inflightMeSignals: AbortSignal[] = [];
    let resolveInflightMe: (response: Response) => void = () => {};

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          meCalls += 1;
          if (meCalls === 1) {
            return jsonResponse(TEST_ME);
          }
          inflightMeSignals.push(req.signal);
          return await new Promise<Response>((resolve) => {
            resolveInflightMe = resolve;
          });
        }
        if (url.pathname === "/api/auth/logout") {
          return new Response(null, { status: 204 });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider onLogoutComplete={onLogoutComplete}>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    });

    await user.click(screen.getByRole("button", { name: "Trigger refresh" }));
    await waitFor(() => {
      expect(meCalls).toBe(2);
    });

    await user.click(screen.getByRole("button", { name: "Trigger logout" }));
    await waitFor(() => {
      expect(onLogoutComplete).toHaveBeenCalledWith({ serverRevoked: true, isPending: false });
    });

    expect(inflightMeSignals[0]?.aborted).toBe(true);
    expect(getCsrfToken()).toBeNull();

    const staleResponse = jsonResponse({ ...TEST_ME, csrf_token: "stale-csrf-token" });
    const readBody = staleResponse.arrayBuffer.bind(staleResponse);
    let resolveBodyRead = () => {};
    const bodyRead = new Promise<void>((resolve) => {
      resolveBodyRead = resolve;
    });
    staleResponse.arrayBuffer = async () => {
      const body = await readBody();
      resolveBodyRead();
      return body;
    };

    resolveInflightMe(staleResponse);
    await bodyRead;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(getCsrfToken()).toBeNull();
    expect(screen.getByTestId("auth-status")).toHaveTextContent("unauthenticated");
  });
});

describe("the end of a session", () => {
  test("forgets what the server reported about the runs", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        return request.url.endsWith("/api/me")
          ? jsonResponse(TEST_ME)
          : new Response(null, { status: 204 });
      }),
    });
    const take = (sequence: number) =>
      receiveFlight(
        new QueryClient(),
        {
          id: "session-flight",
          briefing_sequence: sequence,
          briefing_job: null,
          refresh_failed: false,
          refresh_failure: null,
        } as FlightDetail,
        nextReadNumber(),
      ).isCurrent;
    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={createTestQueryClient()}>
          <AuthProvider>
            <AuthProbe />
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated"),
    );
    expect(take(5)).toBe(true);
    expect(take(1)).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Trigger logout" }));
    await waitFor(() =>
      expect(screen.getByTestId("auth-status")).toHaveTextContent("unauthenticated"),
    );

    expect(take(1)).toBe(true);
  });

  test("shows the next user their theme, also when it is the one of the previous account", async () => {
    const account = { ...TEST_ME, settings: { ...TEST_ME.settings, theme: "light" as const } };
    let me = account;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        return request.method === "GET"
          ? jsonResponse(me)
          : jsonResponse({ ...account.settings, theme: "dark" });
      }),
    });
    const queryClient = createTestQueryClient();
    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <AuthProbe />
            <ThemeToggle queryClient={new QueryClient()} />
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );
    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "light"));
    await userEvent.click(screen.getByRole("button", { name: "Toggle dark" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    me = { ...account, user_id: "00000000-0000-4000-8000-000000000002", email: "b@example.test" };

    await userEvent.click(screen.getByRole("button", { name: "Trigger refresh" }));
    await waitFor(() =>
      expect(screen.getByTestId("auth-email")).toHaveTextContent("b@example.test"),
    );

    await waitFor(() => expect(document.documentElement).toHaveAttribute("data-theme", "light"));
  });

  test("forgets runs and trust when another user signs in without a reload", async () => {
    let me = TEST_ME;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse(me)),
    });
    const take = (sequence: number) =>
      receiveFlight(
        new QueryClient(),
        {
          id: "switch-flight",
          briefing_sequence: sequence,
          briefing_job: null,
          refresh_failed: false,
          refresh_failure: null,
        } as FlightDetail,
        nextReadNumber(),
      ).isCurrent;
    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={createTestQueryClient()}>
          <AuthProvider>
            <AuthProbe />
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated"),
    );
    take(5);
    recordFlightOnlineFailure("switch-flight", "error", "failed");
    me = { ...TEST_ME, user_id: "00000000-0000-4000-8000-000000000002", email: "b@example.test" };

    await userEvent.click(screen.getByRole("button", { name: "Trigger refresh" }));
    await waitFor(() =>
      expect(screen.getByTestId("auth-email")).toHaveTextContent("b@example.test"),
    );

    expect(getFlightFailureState("switch-flight")).toBeNull();
    expect(take(1)).toBe(true);
  });

  test("has no token of another user while the switch is under way, also when aborted", async () => {
    let me = TEST_ME;
    const saves: (string | null)[] = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input as Request;
        if (request.method !== "GET") {
          saves.push(request.headers.get("X-CSRF-Token"));
        }
        return jsonResponse(request.method === "GET" ? me : me.settings);
      }),
    });
    const queryClient = createTestQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated"),
    );
    const cancel = queryClient.cancelQueries.bind(queryClient);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let isSwitching = false;
    vi.spyOn(queryClient, "cancelQueries").mockImplementation(async (filters, options) => {
      if (filters?.predicate) {
        isSwitching = true;
        await gate;
      }
      return cancel(filters, options);
    });
    me = { ...TEST_ME, user_id: "another", csrf_token: "second-token" };

    await userEvent.click(screen.getByRole("button", { name: "Trigger refresh" }));
    await waitFor(() => expect(isSwitching).toBe(true));
    await patchSettings({ body: { time_display: "local" } });
    await act(async () => {
      await cancel({ queryKey: ["me"] });
      release();
    });

    expect(saves).toEqual([null]);
    expect(getCsrfToken()).toBeNull();
  });
});
