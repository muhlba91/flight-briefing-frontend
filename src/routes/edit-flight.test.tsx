import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { FlightDetail, FlightList, FlightPatch } from "@/api";
import { client } from "@/api/client.gen";
import { Toaster, toast } from "@/components/ui/toast";
import { AuthProvider } from "@/lib/auth";
import {
  ACTIVITY_QUERY_KEY,
  FLIGHTS_QUERY_KEY,
  flightDetailQueryKey,
  ME_QUERY_KEY,
} from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { serveServerTime } from "@/test/clock";
import { setOnline } from "@/test/online";
import { jsonResponse, makeRun, statusResponse } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const USER_ID = "00000000-0000-4000-8000-000000000001";
const LONG_NAME = "A".repeat(90);
const UNANSWERED_MESSAGE =
  "The server did not answer, so the changes may have been saved. Save again to be sure.";

function makeFlight(overrides?: Partial<FlightDetail>): FlightDetail {
  return {
    id: FLIGHT_ID,
    title: "Morning hop",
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
    latest_snapshot: {
      id: "00000000-0000-4000-8000-000000000801",
      created_at: "2026-12-26T09:05:00Z",
      trigger: "create",
      checked_in_time: false,
      overall: { rating: "amber" },
      auto_direction: { rating: "amber" },
      inputs_status: { degraded_checks: 0, missing_inputs: [], later_phase_count: 0, summary: "" },
      oldest_input_at: "2026-12-26T09:00:00Z",
      inputs: [],
      findings: [],
      not_checked: [],
      references: [],
      sources: [],
    },
    ...overrides,
  };
}

type Answer = (patch: FlightPatch) => Response | Promise<Response>;

function serve(initial = makeFlight()) {
  const server = {
    flight: initial,
    userId: USER_ID,
    isSignedOut: false,
    isGone: false,
    patches: [] as FlightPatch[],
    requests: [] as string[],
    answer: null as Answer | null,
  };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(req.url, window.location.origin);
      server.requests.push(`${req.method} ${pathname}`);
      if (server.isSignedOut) {
        return jsonResponse({ message: "unauthorized" }, 401);
      }
      if (pathname === "/api/me") {
        return jsonResponse({
          user_id: server.userId,
          email: "pilot@example.test",
          csrf_token: "token",
          settings: { units: {}, time_display: "utc", theme: "system" },
          has_unverified_aircraft: false,
          default_seed_status: "ok",
          default_seed_valid_to: "2999-12-31",
        });
      }
      if (pathname === `/api/flights/${FLIGHT_ID}` && req.method === "PATCH") {
        const patch = (await req.json()) as FlightPatch;
        server.patches.push(patch);
        if (server.answer) {
          return server.answer(patch);
        }
        server.flight = { ...server.flight, ...patch };
        return jsonResponse(server.flight);
      }
      if (pathname === "/api/flights") {
        return jsonResponse({ has_more: false, items: [] });
      }
      // the dialog offers the aircraft
      if (pathname === "/api/aircraft/registrations") {
        return jsonResponse({ items: [] });
      }
      if (pathname === `/api/flights/${FLIGHT_ID}` && !server.isGone) {
        return jsonResponse(server.flight);
      }
      if (pathname === `/api/flights/${FLIGHT_ID}/briefing-status`) {
        const { briefing_job: job, latest_snapshot: snapshot } = server.flight;
        return statusResponse(job, snapshot?.id ?? null, '"1"', false, 1);
      }
      return jsonResponse({ message: "not found" }, 404);
    }),
  });
  return server;
}

function open() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const testRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [`/flights/${FLIGHT_ID}`] }),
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
  return { queryClient, testRouter };
}

const editButton = () => screen.findByRole("button", { name: /^Edit / });
const dialog = () => screen.queryByRole("dialog", { name: "Edit flight" });
const nameField = () => screen.getByRole("textbox", { name: "Name" });
const descriptionField = () => screen.getByRole("textbox", { name: "Description (optional)" });
const saveButton = () => screen.getByRole("button", { name: "Save" });
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

async function openDialog() {
  const user = userEvent.setup();
  await user.click(await editButton());
  await screen.findByRole("dialog", { name: "Edit flight" });
  return user;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  toast.close();
  vi.useRealTimers();
  setOnline(true);
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

describe("the edit dialog of a flight", () => {
  test.each<[string, string, string, FlightPatch]>([
    ["a new name", " Evening hop ", "Old note", { title: "Evening hop" }],
    [
      "a new description",
      "Morning hop",
      "Fuel first\nthen go",
      { description: "Fuel first\nthen go" },
    ],
    ["emptied fields", "  ", "", { title: null, description: null }],
  ])("sends only what changed: %s", async (_name, title, description, patch) => {
    const server = serve(makeFlight({ description: "Old note" }));
    open();
    const user = await openDialog();

    type(nameField(), title);
    type(descriptionField(), description);
    await user.click(saveButton());

    await waitFor(() => expect(dialog()).toBeNull());
    expect(server.patches).toEqual([patch]);
  });

  test.each([
    { device: "behind", deviceTime: "2026-12-26T01:15:00Z", etd: "07:00", isEnded: true },
    { device: "ahead", deviceTime: "2026-12-26T20:15:00Z", etd: "10:00", isEnded: false },
  ])(
    "goes by the server's clock with a device which is $device",
    async ({ deviceTime, etd, isEnded }) => {
      vi.setSystemTime(new Date(deviceTime));
      const server = serve();
      serveServerTime("2026-12-26T09:15:00Z");
      open();
      // the age of data from 09:00 on the server's clock
      expect((await screen.findAllByText(/15 min ago/)).length).toBeGreaterThan(0);
      const user = await openDialog();

      type(screen.getByLabelText("ETD (UTC)"), etd);
      await user.click(screen.getByRole("button", { name: "Save and brief" }));

      if (isEnded) {
        expect(screen.getByText(/window .*(ended|passed)/i)).toBeInTheDocument();
        expect(server.patches).toEqual([]);
      } else {
        await waitFor(() => expect(dialog()).toBeNull());
        expect(server.patches).toEqual([{ etd_utc: `2026-12-26T${etd}:00.000Z` }]);
      }
    },
  );

  test("offers no save without a change and names the automatic name", async () => {
    serve();
    open();
    await openDialog();

    expect(nameField()).toHaveValue("Morning hop");
    expect(saveButton()).toBeDisabled();
    type(nameField(), "  Morning hop  ");
    expect(saveButton()).toBeDisabled();
    expect(nameField()).toHaveAccessibleDescription(
      "Up to 80 characters. Empty: Quick check: LZA1",
    );
    expect(descriptionField()).toHaveAccessibleDescription("Up to 500 characters.");
  });

  test.each([
    ["name", 80, nameField],
    ["description", 500, descriptionField],
  ])("counts the %s in code points up to %i", async (_name, limit, field) => {
    serve();
    open();
    await openDialog();

    // two UTF-16 units and one code point each
    type(field(), "𝔸".repeat(limit));
    expect(saveButton()).toBeEnabled();
    type(field(), "𝔸".repeat(limit + 1));
    expect(saveButton()).toBeDisabled();
    expect(field()).toBeInvalid();
    expect(field()).toHaveAccessibleDescription(`${limit + 1} of ${limit} characters. Shorten it.`);
  });

  test("keeps a stored name beyond the limit valid while it is unchanged", async () => {
    const server = serve(makeFlight({ title: LONG_NAME }));
    open();
    const user = await openDialog();

    type(descriptionField(), "Note");
    await user.click(saveButton());

    await waitFor(() => expect(dialog()).toBeNull());
    expect(server.patches).toEqual([{ description: "Note" }]);
  });

  test("gives the focus back to the field after a failed save", async () => {
    const server = serve();
    let release: (response: Response) => void = () => {};
    server.answer = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    open();
    const user = await openDialog();
    await user.clear(nameField());
    await user.type(nameField(), "Evening hop{Enter}");
    await waitFor(() => expect(server.patches).toHaveLength(1));
    await waitFor(() => expect(nameField()).toBeDisabled());

    await act(async () => release(jsonResponse({ message: "no" }, 500)));

    await waitFor(() => expect(nameField()).toBeEnabled());
    await waitFor(() => expect(nameField()).toHaveFocus());
  });

  test("says in the dialog that the session expired", async () => {
    const server = serve();
    server.answer = () => jsonResponse({ message: "unauthorized" }, 401);
    open();
    const user = await openDialog();
    type(nameField(), "Evening hop");

    await user.click(saveButton());

    expect(
      await screen.findByText(
        "Your session expired, so nothing was saved. Sign in again, then save again.",
      ),
    ).toBeInTheDocument();
  });

  test.each<[string, Answer, string]>([
    [
      "422",
      () =>
        jsonResponse(
          {
            message: "validation failed",
            messages: [{ severity: "error", code: "invalid", message: "name has a tab" }],
          },
          422,
        ),
      "Could not save the changes. Correct the text and save again.errorinvalidname has a tab",
    ],
    [
      "404",
      () => jsonResponse({ message: "no" }, 404),
      "This flight no longer exists, so nothing was saved.",
    ],
    [
      "500",
      () => jsonResponse({ message: "no" }, 500),
      "Could not save the changes. Please try again.",
    ],
    ["502", () => jsonResponse({ message: "no" }, 502), UNANSWERED_MESSAGE],
    ["503 of a gateway", () => jsonResponse({ message: "no" }, 503), UNANSWERED_MESSAGE],
    [
      "a dropped connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      UNANSWERED_MESSAGE,
    ],
  ])("stays open with the text after %s", async (_name, answer, message) => {
    const server = serve();
    server.answer = answer;
    open();
    const user = await openDialog();

    type(nameField(), "Evening hop");
    await user.click(saveButton());

    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(nameField()).toHaveValue("Evening hop");
    expect(saveButton()).toBeEnabled();
  });

  test("sends the fields of an unknown save again, also when set back", async () => {
    const server = serve(makeFlight({ description: "Old note" }));
    server.answer = () => jsonResponse({ message: "no" }, 502);
    open();
    const user = await openDialog();
    type(nameField(), "Evening hop");
    await user.click(saveButton());
    await screen.findByRole("alert");
    // a refusal afterwards says nothing about the save before it
    server.answer = () => jsonResponse({ message: "no" }, 422);
    await user.click(saveButton());
    await screen.findByText(/Correct the text/);

    server.answer = null;
    type(nameField(), "Morning hop");
    expect(saveButton()).toBeEnabled();
    await user.click(saveButton());

    await waitFor(() => expect(dialog()).toBeNull());
    expect(server.patches.at(-1)).toEqual({ title: "Morning hop" });
    await openDialog();
    expect(saveButton()).toBeDisabled();
  });

  test("leaves a stored name beyond the limit out once it is set back", async () => {
    const server = serve(makeFlight({ title: LONG_NAME }));
    server.answer = () => jsonResponse({ message: "no" }, 502);
    open();
    const user = await openDialog();
    type(nameField(), "Evening hop");
    await user.click(saveButton());
    await screen.findByRole("alert");

    server.answer = null;
    type(nameField(), LONG_NAME);
    expect(saveButton()).toBeDisabled();
    expect(nameField()).toBeValid();
    type(descriptionField(), "Note");
    await user.click(saveButton());

    await waitFor(() => expect(dialog()).toBeNull());
    expect(server.patches.at(-1)).toEqual({ description: "Note" });
  });

  test.each([
    [502, "The changes to Morning hop may have been saved. Open the flight to check."],
    [404, "Morning hop no longer exists, so nothing was saved."],
    [500, "Could not save the changes to Morning hop. Open the flight to try again."],
    [422, "The changes to Morning hop were not saved. no. Correct them and save again."],
  ])("tells of a %i which comes after the page was left", async (status, message) => {
    const server = serve();
    let release: (response: Response) => void = () => {};
    server.answer = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    const { testRouter } = open();
    const user = await openDialog();
    type(nameField(), "Evening hop");
    await user.click(saveButton());
    await waitFor(() => expect(server.patches).toHaveLength(1));

    await act(() => testRouter.navigate({ to: "/" }));
    await waitFor(() => expect(dialog()).toBeNull());
    await act(async () => release(jsonResponse({ message: "no" }, status)));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  test("closes off a name from right to left in a late message", async () => {
    const server = serve(makeFlight({ title: "\u05D0\u05D1" }));
    let release: (response: Response) => void = () => {};
    server.answer = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    const { testRouter } = open();
    const user = await openDialog();
    type(nameField(), "Evening hop");
    await user.click(saveButton());
    await waitFor(() => expect(server.patches).toHaveLength(1));

    await act(() => testRouter.navigate({ to: "/" }));
    await waitFor(() => expect(dialog()).toBeNull());
    await act(async () => release(jsonResponse({ message: "no" }, 404)));

    expect(
      await screen.findByText("\u2068\u05D0\u05D1\u2069 no longer exists, so nothing was saved."),
    ).toBeInTheDocument();
  });

  test("has no X while a save is pending and says after the page was left what a 401 lost", async () => {
    const server = serve();
    let release: (response: Response) => void = () => {};
    server.answer = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    const { testRouter } = open();
    const user = await openDialog();
    type(nameField(), "Evening hop");
    await user.click(saveButton());
    await waitFor(() => expect(server.patches).toHaveLength(1));

    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    await waitFor(() => expect(dialog()).toContainElement(document.activeElement as HTMLElement));

    await act(() => testRouter.navigate({ to: "/" }));
    await act(async () => release(jsonResponse({ message: "unauthorized" }, 401)));

    expect(
      await screen.findByText(
        "The changes to Morning hop were not saved, as your session expired. Sign in again and save them again.",
      ),
    ).toBeInTheDocument();
  });

  test("shows no toast for a failure while the dialog is open", async () => {
    const server = serve();
    server.answer = () => jsonResponse({ message: "no" }, 500);
    open();
    const user = await openDialog();
    type(nameField(), "Evening hop");

    await user.click(saveButton());

    await screen.findByRole("alert");
    expect(document.querySelector('[data-slot="toast"]')).toBeNull();
  });

  test("keeps the text of a flight deleted elsewhere until the dialog is closed", async () => {
    const server = serve();
    open();
    const user = await openDialog();
    const fetch = client.getConfig().fetch as typeof globalThis.fetch;
    // every request about the flight finds nothing from now on
    client.setConfig({
      fetch: async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        return req.url.endsWith(FLIGHT_ID) ? jsonResponse({ message: "no" }, 404) : fetch(req);
      },
    });

    type(nameField(), "Evening hop");
    await user.click(saveButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("This flight no longer exists");
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(nameField()).toHaveValue("Evening hop");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("heading", { name: "Flight not found" })).toBeInTheDocument();
    expect(server.patches).toEqual([]);
  });

  test("takes a flight which is gone at its save out of all lists at once", async () => {
    const server = serve();
    const { queryClient } = open();
    const user = await openDialog();
    // a list which no view shows now, and whose next read brings nothing new
    let reads = 0;
    await queryClient.prefetchQuery({
      queryKey: FLIGHTS_QUERY_KEY,
      queryFn: () => {
        reads += 1;
        return reads === 1
          ? { has_more: false, items: [makeFlight()] }
          : new Promise<never>(() => {});
      },
    });
    server.answer = () => jsonResponse({ message: "no" }, 404);

    type(nameField(), "Evening hop");
    await user.click(saveButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("This flight no longer exists");
    expect(queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items).toEqual([]);
    expect(reads).toBe(2);
  });

  test("keeps the draft when a read finds the flight gone", async () => {
    const server = serve();
    const { queryClient } = open();
    const user = await openDialog();
    type(nameField(), "Evening hop");

    server.isGone = true;
    await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(FLIGHT_ID) }));

    expect(nameField()).toHaveValue("Evening hop");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("heading", { name: "Flight not found" })).toBeInTheDocument();
  });

  test.each([
    [404, /This flight no longer exists/],
    [504, UNANSWERED_MESSAGE],
  ])("reads again after a %i and keeps the message", async (status, message) => {
    const server = serve();
    server.answer = () => {
      server.isGone = true;
      return jsonResponse({ message: "no" }, status);
    };
    const { queryClient, testRouter } = open();
    queryClient.setQueryData(FLIGHTS_QUERY_KEY, { has_more: false, items: [server.flight] });
    queryClient.setQueryData(ACTIVITY_QUERY_KEY, { has_more: false, items: [] });
    const user = await openDialog();
    type(nameField(), "Evening hop");
    await user.click(saveButton());

    await waitFor(() =>
      expect(queryClient.getQueryState(flightDetailQueryKey(FLIGHT_ID))?.status).toBe("error"),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(nameField()).toHaveValue("Evening hop");
    // Back leaves the page without closing the dialog
    await act(() => testRouter.navigate({ to: "/settings" }));
    expect(queryClient.getQueryState(FLIGHTS_QUERY_KEY)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(ACTIVITY_QUERY_KEY)?.isInvalidated).toBe(true);
  });

  test("says that nothing was changed when the save was never sent", async () => {
    const server = serve();
    open();
    const user = await openDialog();
    type(nameField(), "Evening hop");

    // offline before the browser has said so
    setOnline(false, { notify: false });
    await user.click(saveButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The app is offline, so nothing was changed.",
    );
    expect(server.patches).toEqual([]);
  });

  test("stays open while saving and says that a save cut off offline may have arrived", async () => {
    const server = serve();
    server.answer = () => new Promise<Response>(() => {});
    open();
    const user = await openDialog();
    type(nameField(), "Evening hop");
    await user.click(saveButton());

    expect(await screen.findByRole("button", { name: "Saving..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(dialog()).not.toBeNull();

    act(() => setOnline(false));

    expect(await screen.findByRole("alert")).toHaveTextContent(UNANSWERED_MESSAGE);
    expect(saveButton()).toBeDisabled();
    expect(screen.getByText("Reconnect to save.")).toBeInTheDocument();
  });

  test("cannot save offline, and sends nothing later", async () => {
    const server = serve();
    open();
    await openDialog();
    type(nameField(), "Evening hop");

    act(() => setOnline(false));
    expect(saveButton()).toBeDisabled();
    expect(screen.getByText("Reconnect to save.")).toBeInTheDocument();
    fireEvent.submit(saveButton().closest("form") as HTMLFormElement);
    act(() => setOnline(true));
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(server.patches).toEqual([]);
    expect(saveButton()).toBeEnabled();
  });

  test("cannot be opened offline", async () => {
    serve();
    open();
    await editButton();

    act(() => setOnline(false));

    expect(await editButton()).toBeDisabled();
  });

  test("cannot save or be opened once the session has expired", async () => {
    const server = serve();
    const { queryClient } = open();
    const user = await openDialog();
    type(nameField(), "Evening hop");

    server.isSignedOut = true;
    await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(FLIGHT_ID) }));

    expect(await screen.findByText("Sign in again to save.")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(await editButton()).toBeDisabled();
    expect(server.patches).toEqual([]);
  });

  test("starts no briefing and changes no rating", async () => {
    const server = serve();
    open();
    const user = await openDialog();
    const summary = screen.getByRole("region", { name: "Briefing summary", hidden: true });
    const before = summary.textContent;

    type(nameField(), "Evening hop");
    await user.click(saveButton());

    expect(await screen.findByRole("heading", { name: "Evening hop" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Briefing summary" }).textContent).toBe(before);
    expect(server.requests.filter((request) => request.startsWith("POST"))).toEqual([]);
  });

  test("keeps a draft when the first briefing arrives", async () => {
    const server = serve(
      makeFlight({ latest_snapshot: undefined, briefing_job: makeRun("running") }),
    );
    const { queryClient } = open();
    await openDialog();
    expect(screen.queryByRole("region", { name: "Briefing summary", hidden: true })).toBeNull();
    type(nameField(), "Evening hop");

    server.flight = makeFlight({ briefing_job: makeRun("succeeded"), briefing_sequence: 2 });
    await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(FLIGHT_ID) }));

    expect(
      await screen.findByRole("region", { name: "Briefing summary", hidden: true }),
    ).toBeInTheDocument();
    expect(nameField()).toHaveValue("Evening hop");
  });

  test("is dropped with its late answer when another user signs in", async () => {
    const server = serve();
    let release: (response: Response) => void = () => {};
    server.answer = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    const { queryClient } = open();
    const user = await openDialog();
    type(nameField(), "Evening hop");
    await user.click(saveButton());
    await waitFor(() => expect(server.patches).toHaveLength(1));

    server.userId = "00000000-0000-4000-8000-000000000002";
    await act(() => queryClient.refetchQueries({ queryKey: ME_QUERY_KEY }));
    await waitFor(() => expect(dialog()).toBeNull());
    await screen.findByText(/You are now signed in as/);
    await act(async () => {
      release(jsonResponse(makeFlight({ title: "Evening hop" })));
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(screen.getByRole("heading", { name: "Flights" })).toBeInTheDocument();
    expect(screen.queryByText("Evening hop")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector('[data-slot="toast"]')).toBeNull();
  });
});

describe("the description card", () => {
  test("shows the full name and the description with its line breaks as plain text", async () => {
    serve(makeFlight({ title: LONG_NAME, description: "<b>Fuel</b>\nthen go" }));
    open();

    const card = await screen.findByRole("region", { name: "Your description" });

    expect(within(card).getByText(LONG_NAME)).toBeInTheDocument();
    const text = within(card).getByText(/then go/);
    expect(text.textContent).toBe("<b>Fuel</b>\nthen go");
    expect(text).toHaveClass("whitespace-pre-wrap");
    expect(card.querySelector("b")).toBeNull();
  });

  const HINT = "Your personal minima changed after this briefing.";
  test("follows the summary of a briefing", async () => {
    serve(makeFlight({ description: "Note", changed_profiles: ["personal_minima"] }));
    open();

    await screen.findByText(HINT);
    const summary = screen.getByRole("region", { name: "Briefing summary" });
    const card = screen.getByRole("region", { name: "Your description" });

    expect(summary.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test.each<[string, Partial<FlightDetail>, () => Promise<HTMLElement>, () => HTMLElement]>([
    [
      "no briefing",
      { latest_snapshot: undefined, briefing_job: makeRun("failed") },
      () => screen.findByText(/^ETD .*Window|^ETD 26/, { selector: "p" }),
      () => screen.getByRole("region", { name: /not checked/i }),
    ],
  ])(
    "follows the notices and leads the content with %s",
    async (_name, flight, notice, content) => {
      serve(makeFlight({ description: "Note", ...flight }));
      open();

      const above = await notice();
      const card = screen.getByRole("region", { name: "Your description" });

      expect(within(card).getByRole("heading", { name: "Your description" })).toBeInTheDocument();
      expect(above.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(card.compareDocumentPosition(content())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    },
  );

  test("is absent without a description", async () => {
    serve();
    open();
    await editButton();

    expect(screen.queryByRole("region", { name: "Your description" })).toBeNull();
  });
});
