import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { MeResponse, PersonalMinimaResponse, SettingsPatch } from "@/api";
import { client } from "@/api/client.gen";
import { getSettings } from "@/api/sdk.gen";
import { ErrorPage } from "@/components/error-page";
import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { Toaster, toast } from "@/components/ui/toast";
import { setCsrfToken } from "@/lib/api-client";
import { AuthProvider, resetSessionStores } from "@/lib/auth";
import { ME_QUERY_KEY, SETTINGS_QUERY_KEY } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";

const TEST_ME: MeResponse = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "router-csrf-token",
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
  default_seed_edition: "2026-12-01-test",
  default_seed_valid_from: "2026-12-01",
  default_seed_valid_to: "2999-12-31",
  default_seed_status: "not_yet_effective",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const refused = () => jsonResponse({ message: "Forbidden", code: "account_not_allowed" }, 403);

function renderAtPath(initialPath: string, onRedirect?: (url: string) => void) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } },
  });
  const testRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    defaultNotFoundComponent: NotFoundPage,
  });

  const view = render(
    <ThemeProvider defaultPreference="system">
      <QueryClientProvider client={queryClient}>
        <AuthProvider onRedirect={onRedirect}>
          <RouterProvider router={testRouter} />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

  return { ...view, queryClient, testRouter };
}

describe("Router and AuthenticatedLayout", () => {
  beforeEach(() => {
    setCsrfToken(null);
    window.localStorage.clear();
  });

  afterEach(() => {
    setOnline(true, { notify: false });
    onlineManager.setOnline(true);
    window.dispatchEvent(new Event("online"));
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("renders not-found view with Flights link and advisory notice for unknown routes", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse(TEST_ME)),
    });

    renderAtPath("/does-not-exist");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Back to Flights" })).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });

  test("renders error view with Retry instead of LoginPage on 503 auth failure", async () => {
    const user = userEvent.setup();
    let shouldFail = true;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        if (shouldFail) {
          return jsonResponse({ message: "backend unavailable" }, 503);
        }
        return jsonResponse(TEST_ME);
      }),
    });

    renderAtPath("/");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Unable to verify session" })).toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Could not reach the briefing server.");
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Flights" })).toBeInTheDocument();
    });
  });

  test("persists sidebar ThemeToggleButton changes via PATCH /api/settings and shows seed status on Home", async () => {
    const user = userEvent.setup();
    let capturedPatch: SettingsPatch | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(TEST_ME);
        }
        if (url.pathname === "/api/settings" && req.method === "PATCH") {
          capturedPatch = JSON.parse(await req.text());
          return jsonResponse({
            ...TEST_ME.settings,
            theme: capturedPatch?.theme ?? TEST_ME.settings.theme,
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { queryClient } = renderAtPath("/");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Flights" })).toBeInTheDocument();
    });
    expect(screen.getByText("Not yet effective")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Theme: System" })[0]);

    await waitFor(() => {
      expect(capturedPatch).toEqual({ theme: "light" });
    });

    await waitFor(() => {
      expect(queryClient.getQueryData(SETTINGS_QUERY_KEY)).toMatchObject({ theme: "light" });
      expect(queryClient.getQueryData<MeResponse>(ME_QUERY_KEY)?.settings.theme).toBe("light");
    });
  });

  test("says that it signs out, not that it checks the session", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        new URL((input as Request).url).pathname === "/api/auth/logout"
          ? new Promise<Response>(() => {})
          : jsonResponse(TEST_ME),
      ),
    });
    renderAtPath("/");
    await screen.findByRole("heading", { name: "Flights" });

    await userEvent.click(screen.getAllByRole("button", { name: /sign out/i })[0]);

    expect(await screen.findByRole("status")).toHaveTextContent("Signing out...");
  });

  test("keeps the failed session check on screen while it is tried again", async () => {
    let isHeld = false;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () =>
        isHeld ? new Promise<Response>(() => {}) : jsonResponse({ message: "down" }, 503),
      ),
    });
    renderAtPath("/");
    const retry = await screen.findByRole("button", { name: "Retry" });
    isHeld = true;

    await userEvent.click(retry);

    expect(await screen.findByRole("button", { name: "Retrying..." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Could not reach the briefing server.");
  });

  test("does not say to a refused account that the session expired after a theme change", async () => {
    let isRefused = false;
    let answerSave: (response: Response) => void = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input as Request;
        if (request.method === "PATCH") {
          return new Promise<Response>((resolve) => {
            answerSave = resolve;
          });
        }
        return isRefused ? refused() : jsonResponse(TEST_ME);
      }),
    });
    const { queryClient } = renderAtPath("/");
    await screen.findByRole("heading", { name: "Flights" });
    await userEvent.click(screen.getAllByRole("button", { name: "Theme: System" })[0]);
    isRefused = true;
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));
    await screen.findByRole("heading", { name: "Unable to verify session" });

    await act(async () => answerSave(new Response(null, { status: 401 })));

    expect(document.body).not.toHaveTextContent(/session expired/i);
  });

  test("guards /map behind authenticatedRoute", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401)),
    });

    const { testRouter } = renderAtPath("/map");

    await waitFor(
      () => {
        expect(testRouter.state.location.pathname).toBe("/login");
        expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  });

  test("preserves deep-link next=/settings across /login redirect and forwards it to /api/auth/login", async () => {
    const user = userEvent.setup();
    const onRedirect = vi.fn();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401)),
    });

    const { testRouter } = renderAtPath("/settings", onRedirect);

    await waitFor(
      () => {
        expect(testRouter.state.location.pathname).toBe("/login");
      },
      { timeout: 5000 },
    );
    expect(testRouter.state.location.search).toEqual({ next: "/settings" });

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(onRedirect).toHaveBeenCalledWith("/api/auth/login?next=%2Fsettings");
  });

  test("renders offline/unreachable first-visit fallback without a briefing link, with Not checked, advisory notice, and Retry", async () => {
    setOnline(false, { notify: false });
    onlineManager.setOnline(false);
    window.dispatchEvent(new Event("offline"));

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    });

    renderAtPath("/");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Unable to verify session" })).toBeInTheDocument();
    });
    expect(screen.queryByText("Checking session...")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Official briefing" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(/live weather, aerodrome data/i)).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });
});

describe("theme saves", () => {
  afterEach(() => {
    setOnline(true, { notify: false });
    window.dispatchEvent(new Event("online"));
    toast.close();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  function stubApi() {
    const state = {
      patches: 0,
      respond: (_response: Response) => {},
      reject: (_error: Error) => {},
    };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        if (req.method === "PATCH") {
          state.patches += 1;
          return new Promise<Response>((resolve, reject) => {
            state.respond = resolve;
            state.reject = reject;
          });
        }
        return new URL(req.url).pathname === "/api/me"
          ? jsonResponse(TEST_ME)
          : jsonResponse({ has_more: false, items: [] });
      }),
    });
    return state;
  }

  const toggleTheme = async () => {
    const user = userEvent.setup();
    const [button] = await screen.findAllByRole("button", { name: /^Theme:/ });
    await user.click(button);
  };

  const NOT_SAVED =
    "The theme was not saved to your account, so a reload brings back the previous one.";
  const UNANSWERED =
    "The server did not answer, so the theme changed on this device and may not be saved to your account. Reload the page to check.";

  test.each([
    [
      "the server rejects was not saved",
      NOT_SAVED,
      (state: ReturnType<typeof stubApi>) =>
        state.respond(jsonResponse({ message: "unavailable" }, 500)),
    ],
    [
      "a gateway gives up may not be saved",
      UNANSWERED,
      (state: ReturnType<typeof stubApi>) =>
        state.respond(jsonResponse({ message: "unavailable" }, 503)),
    ],
    [
      "the network drops may not be saved",
      UNANSWERED,
      (state: ReturnType<typeof stubApi>) => state.reject(new TypeError("Failed to fetch")),
    ],
  ])("says that a theme which %s", async (_name, title, fail) => {
    const state = stubApi();
    render(<Toaster />);
    renderAtPath("/");
    await toggleTheme();
    await waitFor(() => expect(state.patches).toBe(1));

    fail(state);

    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  test("says that a theme saved offline was not saved", async () => {
    const state = stubApi();
    render(<Toaster />);
    renderAtPath("/");
    await screen.findAllByRole("button", { name: /^Theme:/ });

    setOnline(false, { notify: false });
    await toggleTheme();

    expect(
      await screen.findByText(
        "The app is offline, so the theme changed on this device only. Change it again once you are online to save it.",
      ),
    ).toBeInTheDocument();
    expect(state.patches).toBe(0);
  });

  const themeButton = () => screen.getAllByRole("button", { name: /^Theme:/ })[0];

  test("saves the last of several quick changes, which the account does not undo", async () => {
    const bodies: unknown[] = [];
    const answers: ((response: Response) => void)[] = [];
    let accountTheme = "system";
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input as Request;
        if (req.method === "PATCH") {
          bodies.push(await req.json());
          return new Promise<Response>((resolve) => answers.push(resolve));
        }
        return new URL(req.url).pathname === "/api/me"
          ? jsonResponse({ ...TEST_ME, settings: { ...TEST_ME.settings, theme: accountTheme } })
          : jsonResponse({ has_more: false, items: [] });
      }),
    });
    const { queryClient } = renderAtPath("/");
    await toggleTheme();
    await toggleTheme();
    expect(themeButton()).toHaveAccessibleName("Theme: Dark");
    await waitFor(() => expect(answers).toHaveLength(1));

    // the first answer, and a read which brings it, do not bring the earlier choice back
    accountTheme = "light";
    answers[0](jsonResponse({ ...TEST_ME.settings, theme: "light" }));
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));
    await waitFor(() => expect(answers).toHaveLength(2));
    answers[1](jsonResponse({ ...TEST_ME.settings, theme: "dark" }));

    await waitFor(() =>
      expect(queryClient.getQueryData(SETTINGS_QUERY_KEY)).toMatchObject({ theme: "dark" }),
    );
    expect(bodies).toEqual([{ theme: "light" }, { theme: "dark" }]);
    expect(themeButton()).toHaveAccessibleName("Theme: Dark");
  });

  test("says that a theme chosen with an expired session changed on this device only", async () => {
    let signedIn = true;
    let patches = 0;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input as Request;
        patches += req.method === "PATCH" ? 1 : 0;
        if (!signedIn) return jsonResponse({ message: "unauthorized" }, 401);
        return new URL(req.url).pathname === "/api/me"
          ? jsonResponse(TEST_ME)
          : jsonResponse({ has_more: false, items: [] });
      }),
    });
    render(<Toaster />);
    const { queryClient } = renderAtPath("/");
    await screen.findAllByRole("button", { name: /^Theme:/ });
    signedIn = false;
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));
    await screen.findByText(/Your session expired\. Current screen data/);

    await toggleTheme();

    expect(
      await screen.findByText(
        "Your session expired, so the theme changed on this device only. Sign in again, then change it again to save it.",
      ),
    ).toBeInTheDocument();
    expect(patches).toBe(0);
    expect(themeButton()).toHaveAccessibleName("Theme: Light");
  });

  test.each(["succeeds", "fails"])(
    "shows and stores nothing when it %s after the session ended",
    async (outcome) => {
      const state = stubApi();
      render(<Toaster />);
      const { queryClient } = renderAtPath("/");
      await toggleTheme();
      await waitFor(() => expect(state.patches).toBe(1));

      act(() => resetSessionStores());
      if (outcome === "fails") {
        const offline = new Error("The app is offline, so nothing was changed.");
        offline.name = "OfflineError";
        state.reject(offline);
      } else {
        state.respond(jsonResponse({ ...TEST_ME.settings, theme: "dark" }));
      }
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

      expect(document.querySelector('[data-slot="toast"]')).toBeNull();
      expect(queryClient.getQueryData(SETTINGS_QUERY_KEY)).toBeUndefined();
      expect(queryClient.getQueryData<MeResponse>(ME_QUERY_KEY)?.settings.theme).toBe("system");
    },
  );
});

describe("screen state of the previous user", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    resetSessionStores();
    vi.restoreAllMocks();
  });

  const MINIMA: PersonalMinimaResponse = {
    current: {
      id: "minima-rev-1",
      rev_no: 1,
      data: {
        personal_minima: {
          ceiling_aal_green_min_ft: 2500,
          visibility_green_min_km: 8,
          crosswind_green_max_kt: 10,
          tailwind_green_max_kt: 5,
          surface_wind_green_max_kt: 15,
          gust_spread_green_max_kt: 10,
          temp_dewpoint_spread_green_min_c: 3,
        },
        fuel_margins: { contingency_pct: 5, extra_margin_min: 0, final_reserve_min: 30 },
      },
      data_hash: "minima-hash-1",
      created_at: "2026-12-18T10:00:00Z",
    },
    diff_from_previous: [],
    messages: [],
  };

  // a minima draft and an open import dialog
  async function openProfiles() {
    const state = { me: jsonResponse.bind(null, TEST_ME) as () => Response };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        if (pathname === "/api/me") return state.me();
        if (pathname === "/api/profiles/minima") return jsonResponse(MINIMA);
        if (pathname === "/api/profiles/pilot") return jsonResponse({ message: "none" }, 404);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    const view = renderAtPath("/profiles");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "Personal Minima" }));
    const field = await screen.findByLabelText("Crosswind max (kt)");
    await user.clear(field);
    await user.type(field, "7");
    await user.click(screen.getByRole("button", { name: "Import YAML / JSON" }));
    await user.type(await screen.findByLabelText("Document text"), "kind: pilot");
    const confirmSession = () =>
      act(() => view.queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));
    return { ...view, user, state, confirmSession };
  }

  test("shows the saved briefing link without a reload, and only to its user", async () => {
    let me: MeResponse = TEST_ME;
    const patches: SettingsPatch[] = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input as Request;
        const { pathname } = new URL(req.url);
        if (pathname === "/api/me") return jsonResponse(me);
        if (pathname === "/api/settings") {
          if (req.method === "PATCH") {
            const patch: SettingsPatch = JSON.parse(await req.text());
            patches.push(patch);
            const settings = { ...me.settings, official_briefing_url: patch.official_briefing_url };
            me = { ...me, settings };
          }
          return jsonResponse(me.settings);
        }
        // so that the flight list shows "Before you go"
        if (pathname === "/api/flights") return jsonResponse({ message: "unavailable" }, 503);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
    const { testRouter, queryClient } = renderAtPath("/settings");
    const user = userEvent.setup();
    const openFlights = async () => {
      await act(() => testRouter.navigate({ to: "/" }));
      await screen.findByRole("region", { name: "Before you go" }, { timeout: 10_000 });
    };
    const save = async (value: string) => {
      await act(() => testRouter.navigate({ to: "/settings" }));
      const field = await screen.findByLabelText("Official briefing link");
      await user.clear(field);
      if (value) await user.type(field, value);
      await user.click(screen.getByRole("button", { name: "Save settings" }));
      await screen.findByText("Saved");
    };
    const link = () => screen.queryByRole("link", { name: "Official briefing" });

    await save("https://briefing.example.org");
    await openFlights();
    expect(link()).toHaveAttribute("href", "https://briefing.example.org");
    expect(link()).toHaveAttribute("rel", "noopener noreferrer");

    await save("");
    await openFlights();
    expect(link()).not.toBeInTheDocument();

    await save("https://briefing.example.org");
    await openFlights();
    expect(link()).toBeInTheDocument();
    me = { ...TEST_ME, user_id: "00000000-0000-4000-8000-000000000002" };
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));
    await screen.findByText(/You are now signed in as/);
    await screen.findByRole("region", { name: "Before you go" }, { timeout: 10_000 });
    expect(link()).not.toBeInTheDocument();
    expect(patches.map((patch) => patch.official_briefing_url)).toEqual([
      "https://briefing.example.org",
      null,
      "https://briefing.example.org",
    ]);
  }, 30_000);

  test("goes with a switch of the user", async () => {
    const { user, state, confirmSession, testRouter } = await openProfiles();

    state.me = () => jsonResponse({ ...TEST_ME, user_id: "00000000-0000-4000-8000-000000000002" });
    await confirmSession();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/You are now signed in as/)).toBeInTheDocument();
    expect(testRouter.state.location.pathname).toBe("/");
    await act(() => testRouter.navigate({ to: "/profiles" }));
    await waitFor(() => expect(screen.queryByText(/You are now signed in as/)).toBeNull());
    await user.click(await screen.findByRole("tab", { name: "Personal Minima" }));
    expect(await screen.findByLabelText("Crosswind max (kt)")).toHaveValue(10);
  });

  test("names the new user by the email when there is no display name", async () => {
    const { state, confirmSession } = await openProfiles();

    state.me = () =>
      jsonResponse({
        ...TEST_ME,
        user_id: "another",
        email: "other@example.test",
        settings: { ...TEST_ME.settings, display_name: null },
      });
    await confirmSession();

    const notice = await screen.findByText(/You are now signed in as/);
    expect(notice).toHaveTextContent("You are now signed in as other@example.test.");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss sign-in notice" }));
    expect(screen.queryByText(/You are now signed in as/)).toBeNull();
  });

  test("says on the sign-in page that another tab signed out, and keeps no page to go back to", async () => {
    const { testRouter } = await openProfiles();
    const other = new BroadcastChannel("flight-briefing-session");

    other.postMessage("signed_out");

    await waitFor(() => expect(testRouter.state.location.pathname).toBe("/login"));
    expect(await screen.findByRole("alert")).toHaveTextContent("You signed out in another tab.");
    expect(testRouter.state.location.search).toEqual({});
    expect(screen.queryByRole("dialog")).toBeNull();
    other.close();
  });

  test("stays through an expired session and the same user again", async () => {
    const { state, confirmSession } = await openProfiles();
    const expectKept = () => {
      expect(screen.getByLabelText("Document text")).toHaveValue("kind: pilot");
      expect(screen.getByLabelText("Crosswind max (kt)")).toHaveValue(7);
    };

    state.me = () => jsonResponse({ message: "unauthorized" }, 401);
    await confirmSession();
    await screen.findByText(/Your session expired/);
    expectKept();

    state.me = () => jsonResponse(TEST_ME);
    await confirmSession();
    await waitFor(() => expect(screen.queryByText(/Your session expired/)).toBeNull());
    expectKept();
  });

  test("shows an error page with reload and home when a page fails", () => {
    expect(router.options.defaultErrorComponent).toBe(ErrorPage);
    render(<ErrorPage />);

    expect(screen.getByRole("alert")).toHaveTextContent("This page could not be shown");
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("link", { name: "Official briefing" })).not.toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });

  test("says on the login page that the server is not reachable, with Retry", async () => {
    let shouldFail = true;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        if (shouldFail) {
          throw new TypeError("Failed to fetch");
        }
        return jsonResponse(TEST_ME);
      }),
    });
    const user = userEvent.setup();
    const { testRouter } = renderAtPath("/login?next=%2Fprofiles");

    expect(
      await screen.findByText("Could not reach the briefing server.", {}, { timeout: 3_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Official briefing" })).not.toBeInTheDocument();

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    // signed in already, so the page asked for
    await waitFor(() => expect(testRouter.state.location.pathname).toBe("/profiles"));
  });

  test("disables signing in while offline", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401)),
    });
    renderAtPath("/login");
    const button = await screen.findByRole("button", { name: /sign in/i });

    act(() => setOnline(false));

    expect(button).toBeDisabled();
    expect(screen.getByText("Reconnect to sign in.")).toBeInTheDocument();
  });

  test.each(["/login", "/"])(
    "does not call a server which answered unreachable on %s",
    async (path) => {
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async () => jsonResponse({ message: "Internal Server Error" }, 500)),
      });
      renderAtPath(path);

      expect(
        await screen.findByText(
          "The briefing server could not verify your session.",
          {},
          { timeout: 3_000 },
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/unreachable|not reachable|could not reach/i)).toBeNull();
      if (path === "/") {
        expect(screen.getByText(/did not confirm your session/)).toBeInTheDocument();
      }
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    },
  );

  test("offers an account which is not allowed to check again and to sign in as another", async () => {
    let isAllowed = false;
    const onRedirect = vi.fn();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () =>
        isAllowed
          ? jsonResponse(TEST_ME)
          : jsonResponse({ message: "Forbidden", code: "account_not_allowed" }, 403),
      ),
    });
    const user = userEvent.setup();
    renderAtPath("/profiles", onRedirect);
    expect(await screen.findByText(/account is no longer allowed/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    expect(onRedirect).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/auth\/login/));

    isAllowed = true;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Unable to verify session" })).toBeNull(),
    );
  });

  test.each(["/login", "/"])(
    "says on %s that a server behind a gateway is not reachable",
    async (path) => {
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async () => jsonResponse({ message: "Bad Gateway" }, 502)),
      });
      renderAtPath(path);

      expect(
        await screen.findByText("Could not reach the briefing server.", {}, { timeout: 3_000 }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/did not confirm your session/)).toBeNull();
    },
  );

  test("offers no Retry on /login to an account which is not allowed", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () =>
        jsonResponse({ message: "Forbidden", code: "account_not_allowed" }, 403),
      ),
    });
    renderAtPath("/login");

    expect(await screen.findByText(/account is no longer allowed/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  test.each([
    ["a 500", () => jsonResponse({ message: "Internal Server Error" }, 500), /could not verify/],
    ["a 502", () => jsonResponse({}, 502), /Could not reach the briefing server/],
    ["a network error", () => Promise.reject(new TypeError("Failed to fetch")), /Could not reach/],
    ["another refusal", () => refused(), /still not allowed/],
  ])("keeps a refused account out, with what was cached, after %s", async (_name, retry, note) => {
    // a check may end in the same millisecond, and the clock may step back
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-26T09:15:00Z"));
    let me: () => Response | Promise<Response> = () => jsonResponse(TEST_ME);
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        new URL((input as Request).url).pathname === "/api/me" ? me() : refused(),
      ),
    });
    const user = userEvent.setup();
    renderAtPath("/profiles");
    const heading = () => screen.queryByRole("heading", { name: "Unable to verify session" });
    await screen.findByRole("navigation", { name: "Mobile navigation" });
    me = refused;
    await act(() => getSettings());
    await waitFor(() => expect(heading()).toBeInTheDocument(), { timeout: 3_000 });

    me = retry;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText(/^Checked again\./)).toHaveTextContent(note), {
      timeout: 3_000,
    });
    expect(heading()).toBeInTheDocument();
    expect(screen.getByText(/account is no longer allowed/i)).toBeInTheDocument();

    me = () => jsonResponse(TEST_ME);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(heading()).toBeNull());

    // a later refusal has not been checked again
    me = refused;
    await act(() => getSettings());
    await waitFor(() => expect(heading()).toBeInTheDocument(), { timeout: 3_000 });
    expect(screen.queryByText(/^Checked again\./)).toBeNull();
  });

  test("shows one alert on /login to a refused account which was sent back there", async () => {
    window.history.replaceState(null, "", "/login?error=account_not_allowed");
    client.setConfig({ baseUrl: window.location.origin, fetch: vi.fn(async () => refused()) });
    renderAtPath("/login?error=account_not_allowed");

    expect(await screen.findByText(/account is no longer allowed/i)).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    window.history.replaceState(null, "", "/");
  });
});

describe("page state", () => {
  beforeEach(() => {
    setCsrfToken(null);
  });

  afterEach(() => {
    setOnline(true);
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  function serve() {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        return pathname === "/api/me"
          ? jsonResponse(TEST_ME)
          : jsonResponse({ message: "not found" }, 404);
      }),
    });
  }

  test.each([
    ["/", "Flights"],
    ["/quick-check", "Quick Check"],
    ["/new-route", "New Route"],
    ["/activity", "Activity"],
    ["/profiles", "Aircraft & Profiles"],
    ["/settings", "Settings"],
    ["/map", "Map"],
    ["/about", "About"],
    ["/flights/00000000-0000-4000-8000-000000000999", "Flight not found"],
    ["/does-not-exist", "Page not found"],
  ])("names the tab of %s", async (path, title) => {
    serve();

    const { unmount } = renderAtPath(path);

    await waitFor(() => expect(document.title).toBe(`${title} · Flight Briefing`), {
      timeout: 5000,
    });
    unmount();
    expect(document.title).toBe("Flight Briefing");
  });

  test("names the tab of the sign-in", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401)),
    });

    renderAtPath("/login");

    await waitFor(() => expect(document.title).toBe("Sign in · Flight Briefing"));
  });

  test("keeps a link to review an aircraft until the lists are read, then drops it", async () => {
    serve();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        if (pathname === "/api/me") return jsonResponse(TEST_ME);
        return pathname.startsWith("/api/aircraft/")
          ? jsonResponse({ items: [] })
          : jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { testRouter } = renderAtPath("/profiles?review=no-such-id");

    await waitFor(() => expect(testRouter.state.location.search).toEqual({}), { timeout: 5000 });
    expect(testRouter.state.location.pathname).toBe("/profiles");
  });
});
