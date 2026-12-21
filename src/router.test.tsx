import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { MeResponse, SettingsPatch } from "@/api";
import { client } from "@/api/client.gen";
import { OFFICIAL_BRIEFING_URL } from "@/components/aviation";
import { ADVISORY_NOTICE } from "@/components/layout/app-shell";
import { setCsrfToken } from "@/lib/api-client";
import { AuthProvider } from "@/lib/auth";
import { ME_QUERY_KEY, SETTINGS_QUERY_KEY } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";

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
  default_seed_valid_to: "2026-12-28",
  default_seed_status: "not_yet_effective",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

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
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });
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
    expect(screen.getByRole("alert")).toHaveTextContent("backend unavailable");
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

  test("guards /form and /map behind authenticatedRoute", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "unauthorized" }, 401)),
    });

    const { testRouter } = renderAtPath("/form");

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

  test("renders offline/unreachable first-visit fallback with Austro Control link, Not checked, advisory notice, and Retry", async () => {
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: false,
    });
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
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Austro Control Flugwetter" })).toHaveAttribute(
      "href",
      OFFICIAL_BRIEFING_URL,
    );
    expect(screen.getByLabelText("Not checked")).toBeInTheDocument();
    expect(screen.getByText(/live weather, aerodrome data/i)).toBeInTheDocument();
    expect(screen.getByText(ADVISORY_NOTICE)).toBeInTheDocument();
  });
});
