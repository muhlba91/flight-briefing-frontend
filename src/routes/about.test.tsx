import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { MeResponse } from "@/api";
import { client } from "@/api/client.gen";
import { setCsrfToken } from "@/lib/api-client";
import { AuthProvider } from "@/lib/auth";
import { ME_QUERY_KEY } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";
import { ME } from "@/test/route";
import { jsonResponse } from "@/test/runs";

// with reference data whose origin and edition the page does not name
const SIGNED_IN: MeResponse = {
  ...ME,
  default_seed_edition: "261225",
  default_seed_attribution: { name: "Austrian eAIP", url: "https://eaip.austrocontrol.at/" },
};

const NEUTRAL = "Aerodromes: reference data loaded by the operator of this app, if any";

const unauthorized = () => jsonResponse({ message: "unauthorized" }, 401);

function serve({
  me = () => jsonResponse(SIGNED_IN),
  about = () => jsonResponse({ operator_text: null }),
}: {
  me?: () => Response | Promise<Response>;
  about?: () => Response;
} = {}) {
  const server = { me, about };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL((input as Request).url);
      if (pathname === "/api/me") {
        return server.me();
      }
      if (pathname === "/api/about") {
        return server.about();
      }
      return pathname === "/api/auth/logout"
        ? new Response(null, { status: 204 })
        : jsonResponse({ items: [] });
    }),
  });
  return server;
}

function renderAt(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      // reads run offline too, as in the app
      queries: { retry: false, retryDelay: 0, networkMode: "always" },
      mutations: { retry: false },
    },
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
          <RouterProvider router={testRouter} />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { ...view, queryClient, testRouter };
}

const sidebar = () => screen.queryByRole("complementary", { name: "Desktop sidebar" });
const heading = () => screen.findByRole("heading", { level: 1, name: "About" });

beforeEach(() => {
  setCsrfToken(null);
  window.localStorage.clear();
});

afterEach(() => {
  setOnline(true);
  onlineManager.setOnline(true);
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

describe("the About page", () => {
  test("is readable signed out, without the eAIP or an edition", async () => {
    serve({ me: unauthorized });

    const { testRouter, container } = renderAt("/about");

    expect(await screen.findByRole("link", { name: "Back to sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(testRouter.state.location.pathname).toBe("/about");
    expect(sidebar()).not.toBeInTheDocument();
    expect(container).toHaveTextContent(NEUTRAL);
    expect(container).not.toHaveTextContent(/eAIP|edition/);
    expect(screen.queryByText("Operator")).not.toBeInTheDocument();
  });

  test("does not wait for the session check", async () => {
    serve({ me: () => new Promise<Response>(() => {}) });

    renderAt("/about");

    expect(await heading()).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Back to sign in" })).not.toBeInTheDocument();
    expect(sidebar()).not.toBeInTheDocument();
  });

  test("renders in the app when signed in, with the same aerodrome line", async () => {
    serve();

    const { container } = renderAt("/about");

    await waitFor(() => expect(sidebar()).toBeInTheDocument());
    expect(container).toHaveTextContent(NEUTRAL);
    expect(container).not.toHaveTextContent(/eAIP|edition|261225/);
    expect(screen.queryByRole("link", { name: "Back to sign in" })).not.toBeInTheDocument();
    expect(within(sidebar() as HTMLElement).getByRole("link", { name: "About" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("stays in the app with an expired session", async () => {
    const server = serve();
    const { queryClient } = renderAt("/about");
    await waitFor(() => expect(sidebar()).toBeInTheDocument());

    server.me = unauthorized;
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));

    expect(await screen.findByRole("button", { name: /sign in/i })).toBeInTheDocument();
    expect(sidebar()).toBeInTheDocument();
    expect(await heading()).toBeInTheDocument();
  });

  test.each([
    [
      "a refused account",
      () => jsonResponse({ message: "Forbidden", code: "account_not_allowed" }, 403),
    ],
    ["an unreachable server", () => jsonResponse({ message: "down" }, 503)],
  ])("shows the public frame with %s", async (_, me) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serve({ me });

    const { container } = renderAt("/about");

    expect(await screen.findByRole("link", { name: "Back to sign in" })).toBeInTheDocument();
    expect(sidebar()).not.toBeInTheDocument();
    expect(container).toHaveTextContent(NEUTRAL);
    expect(container).not.toHaveTextContent("pilot@example.test");
  });

  test("is complete offline, and says that the operator details are missing, without Retry", async () => {
    setOnline(false);
    onlineManager.setOnline(false);
    serve({
      me: unauthorized,
      about: () => {
        throw new TypeError("Failed to fetch");
      },
    });

    renderAt("/about");

    expect(await screen.findByText("Operator details could not be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "What Is Stored on the Server" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  test("says that the operator details could not be loaded, and loads them on Retry", async () => {
    const server = serve({ me: unauthorized, about: () => jsonResponse({ message: "no" }, 503) });
    renderAt("/about");
    expect(await screen.findByText("Operator details could not be loaded.")).toBeInTheDocument();

    server.about = () => jsonResponse({ operator_text: "Run by <b>nobody</b>\nat LZA1" });
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    const text = await screen.findByText(/Run by <b>nobody<\/b>/);
    expect(text).toHaveClass("whitespace-pre-line");
    expect(text).toHaveAttribute("dir", "auto");
    expect(text.querySelector("b")).toBeNull();
    expect(screen.getByRole("heading", { name: "Operator" })).toBeInTheDocument();
  });

  test("goes to the sign-in page after a sign-out in another tab", async () => {
    serve();
    const { testRouter } = renderAt("/about");
    await waitFor(() => expect(sidebar()).toBeInTheDocument());

    const other = new BroadcastChannel("flight-briefing-session");
    act(() => other.postMessage("signed_out"));

    await waitFor(() => expect(testRouter.state.location.pathname).toBe("/login"));
    expect(await screen.findByRole("alert")).toHaveTextContent("You signed out in another tab.");
    other.close();
  });

  test("goes to the sign-in page after a sign-out on it", async () => {
    serve();
    const { testRouter } = renderAt("/about");
    await waitFor(() => expect(sidebar()).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Sign out" })[0]);

    await waitFor(() => expect(testRouter.state.location.pathname).toBe("/login"));
  });

  test("says that it signs out", async () => {
    let isHeld = false;
    serve();
    const base = client.getConfig().fetch as typeof fetch;
    client.setConfig({
      fetch: vi.fn(async (input: RequestInfo | URL) =>
        isHeld && new URL((input as Request).url).pathname === "/api/auth/logout"
          ? new Promise<Response>(() => {})
          : base(input),
      ),
    });
    renderAt("/about");
    await waitFor(() => expect(sidebar()).toBeInTheDocument());
    isHeld = true;

    await userEvent.click(screen.getAllByRole("button", { name: "Sign out" })[0]);

    expect(await screen.findByRole("status")).toHaveTextContent("Signing out...");
    expect(screen.queryByRole("heading", { name: "About" })).not.toBeInTheDocument();
  });

  test.each([
    ["finished", 204],
    ["failed", 500],
  ])("ends an unfinished sign-out which %s on the sign-in page", async (_, status) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    window.localStorage.setItem("flight-briefing-sign-out", SIGNED_IN.user_id);
    let answer = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        if (pathname === "/api/me") {
          return jsonResponse(SIGNED_IN);
        }
        if (pathname !== "/api/auth/logout") {
          return jsonResponse({ operator_text: null });
        }
        return new Promise<Response>((resolve) => {
          const reply = () =>
            status === 204
              ? new Response(null, { status })
              : jsonResponse({ message: "boom" }, status);
          answer = () => resolve(reply());
          // a second try is answered at once
          answer = ((first) => () => {
            answer = () => {};
            first();
          })(answer);
        });
      }),
    });
    const { testRouter } = renderAt("/about");
    expect(await screen.findByRole("status")).toHaveTextContent("Signing out...");

    await waitFor(() => {
      answer();
      expect(testRouter.state.location.pathname).toBe("/login");
    });
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  test("is reached from the notice of another user, which it dismisses", async () => {
    const server = serve();
    const { queryClient, testRouter } = renderAt("/");
    await screen.findByRole("heading", { name: "Flights" });
    server.me = () =>
      jsonResponse({ ...SIGNED_IN, user_id: "00000000-0000-4000-8000-000000000002" });
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));
    await screen.findByText(/You are now signed in as/);

    await userEvent.click(within(sidebar() as HTMLElement).getByRole("link", { name: "About" }));

    expect(await heading()).toBeInTheDocument();
    expect(testRouter.state.location.pathname).toBe("/about");
    expect(screen.queryByText(/You are now signed in as/)).not.toBeInTheDocument();
  });

  test("goes to the flights when another user is found signed in", async () => {
    const server = serve();
    const { queryClient, testRouter } = renderAt("/about");
    await waitFor(() => expect(sidebar()).toBeInTheDocument());

    server.me = () =>
      jsonResponse({ ...SIGNED_IN, user_id: "00000000-0000-4000-8000-000000000002" });
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));

    await waitFor(() => expect(testRouter.state.location.pathname).toBe("/"));
    expect(await screen.findByText(/You are now signed in as/)).toBeInTheDocument();
  });

  test("says what the privacy texts have to say", async () => {
    serve({ me: unauthorized });

    const { container } = renderAt("/about");
    await heading();

    for (const text of [
      "To limit sign-in attempts, the server keeps your IP address in memory until a later sign-in request clears it or the server restarts.",
      "Session storage tanstack_router_reload:…: that the app reloaded after a page file was missing, until the tab is closed",
      "It is used only for sign-in, your theme, offline use and reloading after an update.",
      "Your profile and minima, with their earlier versions, and the import records cannot be deleted in the app.",
      "With detailed logging turned on by the operator, the address of every request and completed weather checks are logged.",
      "cruise settings, altitudes you typed, briefings with their earlier versions",
    ]) {
      expect(container).toHaveTextContent(text);
    }
    expect(container).not.toHaveTextContent(/some minutes|needed for the app/);
  });

  test("leads back to sign in for the page which was asked for", async () => {
    serve({ me: unauthorized });

    const { testRouter } = renderAt("/login?next=%2Fsettings");
    await userEvent.click(await screen.findByRole("link", { name: "Privacy" }));

    expect(await screen.findByRole("link", { name: "Back to sign in" })).toHaveAttribute(
      "href",
      "/login?next=%2Fsettings",
    );
    expect(testRouter.state.location.hash).toBe("privacy");
  });

  test("opens external links apart, and reaches its privacy section", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    serve({ me: unauthorized });

    const { container } = renderAt("/about#privacy");

    await screen.findByRole("link", { name: "Back to sign in" });
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "#privacy");
    const section = container.querySelector("#privacy");
    expect(section).not.toBeNull();
    await waitFor(() => expect(scroll.mock.contexts).toContain(section));
    const external = [...container.querySelectorAll('a[href^="https:"]')];
    expect(external.map((link) => link.getAttribute("href"))).toEqual([
      "https://aviationweather.gov/",
      "https://github.com/rickar/cal",
      "https://www.skydemon.aero/",
      "https://www.gnu.org/licenses/agpl-3.0.html",
      "https://github.com/muhlba91/flight-briefing-backend",
      "https://github.com/muhlba91/flight-briefing-frontend",
    ]);
    for (const link of external) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });
});

describe("the ways to the About page", () => {
  test("is linked from the sign-in card, after the notice", async () => {
    serve({ me: unauthorized });

    renderAt("/login");

    expect(await screen.findByRole("link", { name: "About" })).toHaveAttribute("href", "/about");
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/about#privacy");
  });

  test("is in the sidebar, also collapsed, and at the end of Settings on the phone", async () => {
    serve();
    renderAt("/settings");
    const entry = await screen.findByRole("link", { name: "About and Privacy" });
    expect(entry).toHaveAttribute("href", "/about");
    expect(entry).toHaveClass("md:hidden");
    const footer = screen.getByRole("contentinfo");
    expect(within(footer).queryByRole("link")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));

    expect(within(sidebar() as HTMLElement).getByRole("link", { name: "About" })).toHaveAttribute(
      "href",
      "/about",
    );
  });
});

test("credits the library of the public holidays", async () => {
  serve();
  renderAt("/about");

  const link = await screen.findByRole("link", { name: /rickar\/cal/ });

  expect(link).toHaveAttribute("href", "https://github.com/rickar/cal");
  expect(link.closest("li")).toHaveTextContent("Public holidays: rickar/cal");
  expect(link.closest("li")).toHaveTextContent("(BSD-3-Clause)");
});
