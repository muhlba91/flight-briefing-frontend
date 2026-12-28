import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { FlightDetail } from "@/api";
import { client } from "@/api/client.gen";
import { Toaster, toast } from "@/components/ui/toast";
import { AuthProvider } from "@/lib/auth";
import { ACTIVITY_QUERY_KEY, FLIGHTS_QUERY_KEY, flightDetailQueryKey } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { jsonResponse, statusResponse } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const NAME = "Quick check: LZA1";

const FLIGHT: FlightDetail = {
  id: FLIGHT_ID,
  title: null,
  description: null,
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
};

function serve() {
  const server = {
    deletes: 0,
    isListHeld: false,
    isGone: false,
    answer: (): Response | Promise<Response> => new Response(null, { status: 204 }),
  };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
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
      if (req.method === "DELETE") {
        server.deletes += 1;
        return server.answer();
      }
      if (pathname === "/api/flights") {
        return server.isListHeld
          ? new Promise<Response>(() => {})
          : jsonResponse({ has_more: false, items: [FLIGHT] });
      }
      if (pathname === `/api/flights/${FLIGHT_ID}`) {
        return server.isGone ? jsonResponse({ message: "not found" }, 404) : jsonResponse(FLIGHT);
      }
      if (pathname === `/api/flights/${FLIGHT_ID}/briefing-status`) {
        return statusResponse(null, null, '"1"', false, 1);
      }
      return jsonResponse({ message: "not found" }, 404);
    }),
  });
  return server;
}

function open(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(FLIGHTS_QUERY_KEY, { has_more: false, items: [FLIGHT] });
  queryClient.setQueryData(ACTIVITY_QUERY_KEY, {
    has_more: false,
    items: [{ id: "job-1", flight: FLIGHT }],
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
  const listed = (key: readonly unknown[]) =>
    queryClient.getQueryData<{ items: unknown[] }>(key)?.items.length;
  return { queryClient, testRouter, listed };
}

async function confirmDelete() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: `Delete ${NAME}` }));
  await user.click(await screen.findByRole("button", { name: "Delete flight" }));
  return user;
}

const dialog = () => screen.queryByRole("dialog");
const leave = (testRouter: ReturnType<typeof open>["testRouter"]) =>
  act(() => testRouter.navigate({ to: "/settings" }));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  toast.close();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

test("does not show a flight which is gone again after Back", async () => {
  const server = serve();
  server.answer = () => {
    server.isGone = true;
    return jsonResponse({ message: "not found" }, 404);
  };
  const { queryClient, testRouter } = open(`/flights/${FLIGHT_ID}`);
  // as in the app, where a read this young is not repeated
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 60_000 } });
  await confirmDelete();
  await screen.findByText("This flight was already deleted.");

  await leave(testRouter);
  await act(() => testRouter.navigate({ to: `/flights/${FLIGHT_ID}` }));

  expect(await screen.findByText("Flight not found")).toBeInTheDocument();
});

describe.each([
  ["the flight page", `/flights/${FLIGHT_ID}`],
  ["Quick Check", "/quick-check"],
])("deleting a flight on %s", (page, path) => {
  test("keeps the dialog open while pending, with the focus in it", async () => {
    const server = serve();
    let answer = (_response: Response) => {};
    server.answer = () => new Promise<Response>((resolve) => (answer = resolve));
    open(path);
    const user = await confirmDelete();

    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await waitFor(() => expect(dialog()).toContainElement(document.activeElement as HTMLElement));
    expect(document.activeElement).not.toBeDisabled();
    await user.keyboard("{Escape}");
    const overlay = document.querySelector('[data-slot="dialog-overlay"]');
    await user.click(overlay as HTMLElement);
    expect(dialog()).not.toBeNull();

    await act(async () => answer(jsonResponse({ message: "broken" }, 500)));
    expect(await screen.findByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(
      screen.queryByText(`Could not delete ${NAME}. Open the flight to try again.`),
    ).toBeNull();
  });

  test("reads both lists again after an unanswered delete and keeps the message", async () => {
    const server = serve();
    server.answer = () => new Response(null, { status: 504 });
    const { queryClient } = open(path);
    server.isListHeld = true;
    await confirmDelete();

    expect(await screen.findByText(/may have been deleted/)).toBeInTheDocument();
    expect(dialog()).not.toBeNull();
    expect(queryClient.getQueryState(ACTIVITY_QUERY_KEY)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(FLIGHTS_QUERY_KEY)?.isInvalidated).toBe(true);
  });

  test("says that the flight is already gone until the dialog is closed", async () => {
    const server = serve();
    server.answer = () => jsonResponse({ message: "not found" }, 404);
    const { queryClient, testRouter, listed } = open(path);
    server.isListHeld = true;
    const user = await confirmDelete();

    expect(await screen.findByText("This flight was already deleted.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete flight" })).toBeNull();
    expect(listed(ACTIVITY_QUERY_KEY)).toBe(0);
    expect(listed(FLIGHTS_QUERY_KEY)).toBe(0);
    if (page === "the flight page") {
      server.isGone = true;
      await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(FLIGHT_ID) }));
      expect(screen.getByText("This flight was already deleted.")).toBeInTheDocument();
      expect(screen.queryByText("Flight not found")).toBeNull();
    }

    const footer = within(dialog() as HTMLElement).getAllByRole("button", { name: "Close" });
    await user.click(footer[0]);

    await waitFor(() => expect(testRouter.state.location.pathname).toBe("/quick-check"));
    expect(dialog()).toBeNull();
    expect(listed(ACTIVITY_QUERY_KEY)).toBe(0);
    expect(listed(FLIGHTS_QUERY_KEY)).toBe(0);
  });

  test.each([
    ["a failure", 500, `Could not delete ${NAME}. Open the flight to try again.`],
    [
      "an unanswered delete",
      504,
      `${NAME} may have been deleted. Check your flights before you try again.`,
    ],
    ["a 404", 404, `${NAME} was already deleted, so it was removed from your lists.`],
  ])("reports %s after the page was left", async (_name, status, message) => {
    const server = serve();
    let answer = (_response: Response) => {};
    server.answer = () => new Promise<Response>((resolve) => (answer = resolve));
    const { testRouter, listed } = open(path);
    server.isListHeld = true;
    await confirmDelete();
    await waitFor(() => expect(server.deletes).toBe(1));
    await leave(testRouter);

    await act(async () => answer(jsonResponse({ message: "no" }, status)));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(listed(ACTIVITY_QUERY_KEY)).toBe(status === 404 ? 0 : 1);
  });

  test("does not take the user back once the page was left", async () => {
    const server = serve();
    let answer = (_response: Response) => {};
    server.answer = () => new Promise<Response>((resolve) => (answer = resolve));
    const { testRouter, listed } = open(path);
    server.isListHeld = true;
    await confirmDelete();
    await waitFor(() => expect(server.deletes).toBe(1));
    await leave(testRouter);

    await act(async () => answer(new Response(null, { status: 204 })));
    await waitFor(() => expect(listed(FLIGHTS_QUERY_KEY)).toBe(0));

    expect(testRouter.state.location.pathname).toBe("/settings");
  });

  test("says after the page was left that the expired session kept the flight", async () => {
    const server = serve();
    let answer = (_response: Response) => {};
    server.answer = () => new Promise<Response>((resolve) => (answer = resolve));
    const { testRouter } = open(path);
    await confirmDelete();
    await waitFor(() => expect(server.deletes).toBe(1));
    await leave(testRouter);

    await act(async () => answer(jsonResponse({ message: "unauthorized" }, 401)));

    expect(
      await screen.findByText(
        `${NAME} was not deleted, as your session expired. Sign in again and delete it again.`,
      ),
    ).toBeInTheDocument();
  });
});

test("answers a delete with an expired session without try again", async () => {
  const server = serve();
  server.answer = () => jsonResponse({ message: "unauthorized" }, 401);
  open(`/flights/${FLIGHT_ID}`);

  await confirmDelete();

  await waitFor(() => expect(screen.getByRole("button", { name: "Delete flight" })).toBeDisabled());
  expect(screen.getByRole("dialog")).toHaveTextContent("Sign in again to delete it.");
  expect(screen.getByRole("dialog")).not.toHaveTextContent("Sign in again to delete this flight.");
  expect(screen.getByRole("dialog")).not.toHaveTextContent(/try again/i);
  expect(server.deletes).toBe(1);
});
