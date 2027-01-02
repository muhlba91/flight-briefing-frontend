import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type {
  BriefingJob,
  BriefingJobListItem,
  FlightDetail,
  FlightList,
  FlightPatch,
  FlightSummary,
  RegistrationDetail,
} from "@/api";
import { client } from "@/api/client.gen";
import { Toaster, toast } from "@/components/ui/toast";
import { AuthProvider } from "@/lib/auth";
import {
  forgetFlight,
  reloadEndedRuns,
  resetBriefingRuns,
  withoutReplaced,
} from "@/lib/briefing-runs";
import { recordFlightOnlineFailure, resetBriefingTrustStore } from "@/lib/briefing-trust";
import { FLIGHTS_QUERY_KEY, flightDetailQueryKey } from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";
import { ME, makeRoute, makeRouteFinding, makeRouteFlight, makeRouteSnapshot } from "@/test/route";
import { jsonResponse, makeRun, statusResponse } from "@/test/runs";

const ID = "00000000-0000-4000-8000-000000000701";
const AIRCRAFT = "00000000-0000-4000-8000-000000000010";
const OTHER_AIRCRAFT = "00000000-0000-4000-8000-000000000011";
const CHANGED = "The flight was changed, so the previous briefing no longer applies.";
const NO_BRIEFING = "There is no briefing for the changed flight yet.";
const NOTICE =
  "A new ETD, aircraft, alternate or cruise setting starts a new briefing. The current one and your mark no longer apply.";
const UNREAD = "The flight details shown may be from before the change.";
const AERODROME_GONE =
  "The aerodrome is no longer in the reference data, so no new briefing is possible.";
const UNANSWERED =
  "The server did not answer, so the changes may have been saved. Save again to be sure.";

function routeFlight(overrides?: Partial<FlightDetail>): FlightDetail {
  return makeRouteFlight({
    briefed_snapshot_id: "00000000-0000-4000-8000-000000000801",
    briefed_at: "2026-12-26T09:10:00Z",
    ...overrides,
  });
}

function quickCheck(overrides?: Partial<FlightDetail>): FlightDetail {
  return routeFlight({
    title: "Morning hop",
    target_aerodrome: "LZA1",
    departure: null,
    destination: null,
    route: null,
    latest_snapshot: makeRouteSnapshot({
      aerodromes: undefined,
      deciding: undefined,
      findings: [makeRouteFinding("quick_check", "LZA1")],
    }),
    ...overrides,
  });
}

const KINDS = [
  ["route", routeFlight],
  ["quick check", quickCheck],
] as const;

function registration(id: string, name: string, active = true): RegistrationDetail {
  return {
    id,
    registration: name,
    type_id: "00000000-0000-4000-8000-000000000100",
    type_code: "TST1",
    type_name: "Test Trainer",
    active,
    is_preferred: false,
    current_revision: {
      id: "00000000-0000-4000-8000-000000000201",
      rev_no: 1,
      data: {},
      data_hash: "hash",
      status: "confirmed",
      created_at: "2026-12-18T09:00:00Z",
    },
    diff_from_previous: [],
    diff_from_last_confirmed: [],
    messages: [],
  } as unknown as RegistrationDetail;
}

// what the backend answers after a real change
function changed(flight: FlightDetail, patch: FlightPatch, job?: BriefingJob): FlightDetail {
  return {
    ...flight,
    ...(patch.etd_utc ? { etd_utc: patch.etd_utc } : {}),
    latest_snapshot: undefined,
    change_since_mark: [],
    briefed_snapshot_id: null,
    briefed_at: null,
    briefing_sequence: flight.briefing_sequence + 1,
    version_floor: flight.version_floor + 1,
    briefing_job: job ?? makeRun("queued", { trigger: "edit" }),
  };
}

function summaryOf(flight: FlightDetail): FlightSummary {
  const { latest_snapshot: snapshot, route: _route, change_since_mark: _changes, ...rest } = flight;
  return {
    ...rest,
    latest_snapshot_id: snapshot?.id ?? null,
    latest_snapshot_created_at: snapshot?.created_at ?? null,
    overall: snapshot?.overall,
    auto_direction: snapshot?.auto_direction,
    oldest_input_at: snapshot?.oldest_input_at ?? null,
    earliest_stale_at: snapshot ? "2026-12-26T10:20:00Z" : null,
    has_exceeds_red: false,
    checked_in_time: false,
  };
}

type Answer = (patch: FlightPatch) => Response | Promise<Response>;

function serve(initial: FlightDetail) {
  const server = {
    flight: initial,
    registrations: [registration(AIRCRAFT, "ZZ-TST1"), registration(OTHER_AIRCRAFT, "ZZ-TST2")],
    aerodromes: [
      { icao: "LZC3", name: "Charlie" },
      { icao: "LZD4", name: "Delta" },
    ],
    patches: [] as FlightPatch[],
    answer: null as Answer | null,
    // answers of reads instead of the usual ones
    read: null as null | (() => Response | Promise<Response>),
    broken: new Set<string>(),
    // the paths whose reads get no answer
    hanging: new Set<string>(),
    isSignedOut: false,
    // the paths which were read
    reads: [] as string[],
  };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url, window.location.origin);
      if (request.method === "GET") server.reads.push(pathname);
      if (server.isSignedOut) return jsonResponse({ message: "unauthorized" }, 401);
      if (pathname === "/api/me") return jsonResponse(ME);
      if (server.hanging.has(pathname)) return new Promise<Response>(() => {});
      if (server.broken.has(pathname)) return jsonResponse({ message: "no" }, 500);
      if (pathname === "/api/aircraft/registrations") {
        return jsonResponse({ items: server.registrations });
      }
      if (pathname === "/api/aircraft/types") return jsonResponse({ items: [] });
      if (pathname === "/api/aerodromes") return jsonResponse({ items: server.aerodromes });
      if (pathname === `/api/flights/${ID}` && request.method === "PATCH") {
        const patch = (await request.json()) as FlightPatch;
        server.patches.push(patch);
        if (server.answer) return server.answer(patch);
        server.flight = changed(server.flight, patch);
        return jsonResponse(server.flight);
      }
      if (pathname === `/api/flights/${ID}`) {
        return server.read ? server.read() : jsonResponse(server.flight);
      }
      if (pathname === "/api/flights") {
        return server.read
          ? server.read()
          : jsonResponse({ has_more: false, items: [summaryOf(server.flight)] });
      }
      if (pathname === `/api/flights/${ID}/briefing-status`) {
        const { briefing_job: job, latest_snapshot: snapshot } = server.flight;
        const sequence = server.flight.briefing_sequence;
        const floor = server.flight.version_floor;
        return statusResponse(
          job,
          snapshot?.id ?? null,
          `"${sequence}"`,
          false,
          sequence,
          {},
          floor,
        );
      }
      return jsonResponse({ message: "not found" }, 404);
    }),
  });
  return server;
}

function open(path = `/flights/${ID}`) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const appRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFoundPage,
  });
  const view = render(
    <ThemeProvider defaultPreference="system">
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Toaster>
            <RouterProvider router={appRouter} />
          </Toaster>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { ...view, queryClient, appRouter };
}

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const dialog = () => screen.getByRole("dialog", { name: "Edit flight" });
const timeField = () => within(dialog()).getByLabelText("ETD (UTC)");
const dateField = () => within(dialog()).getByLabelText("Departure date (UTC)");
const picker = (name: string) => within(dialog()).getByRole("combobox", { name });
const submit = () => within(dialog()).getByRole("button", { name: /^(Save|Save and brief)$/ });
const enter = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

async function openDialog() {
  await user().click(await screen.findByRole("button", { name: /^Edit / }));
  await screen.findByRole("dialog", { name: "Edit flight" });
}

async function choose(name: string, option: string) {
  await waitFor(() => expect(picker(name)).toBeEnabled());
  await user().click(picker(name));
  await user().click(await screen.findByRole("option", { name: option }));
}

async function options(name: string) {
  await waitFor(() => expect(picker(name)).toBeEnabled());
  await user().click(picker(name));
  const found = (await screen.findAllByRole("option")).map((option) => option.textContent);
  await user().keyboard("{Escape}");
  return found;
}

// any rating of a chip or a rail, not only GREEN
const ratings = () => document.querySelectorAll("[data-rating]").length;
const greens = () => document.querySelectorAll('[data-rating="green"]').length;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  toast.close();
  vi.useRealTimers();
  setOnline(true);
  resetBriefingRuns();
  resetBriefingTrustStore();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

describe("the briefing values of the edit dialog", () => {
  test.each(KINDS)("sends a new ETD of a %s alone and says what follows", async (_name, make) => {
    const server = serve(make());
    open();
    await openDialog();
    expect(submit()).toHaveTextContent("Save");
    expect(submit()).toBeDisabled();
    expect(screen.queryByText(NOTICE)).toBeNull();

    enter(timeField(), "13:00");
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(submit()).toHaveTextContent("Save and brief");
    enter(timeField(), "10:00");
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(submit()).toBeDisabled();
    enter(within(dialog()).getByLabelText("Name"), "Evening hop");
    expect(submit()).toHaveTextContent(/^Save$/);
    enter(timeField(), "13:00");
    await user().click(submit());

    await waitFor(() => expect(server.patches).toHaveLength(1));
    expect(server.patches[0]).toEqual({
      title: "Evening hop",
      etd_utc: "2026-12-26T13:00:00.000Z",
    });
  });

  test("offers no aircraft and no alternate field to a quick check", async () => {
    const server = serve(quickCheck());
    open();
    await openDialog();
    expect(within(dialog()).queryByRole("combobox", { name: "Alternate (optional)" })).toBeNull();
    expect(await options("Aircraft")).toEqual(["No aircraft", "ZZ-TST1 · TST1", "ZZ-TST2 · TST1"]);

    await choose("Aircraft", "No aircraft");
    await user().click(submit());

    await waitFor(() => expect(server.patches).toEqual([{ registration_id: null }]));
  });

  test("changes the aircraft and the alternate of a route", async () => {
    const server = serve(routeFlight());
    open();
    await openDialog();
    expect(await options("Aircraft")).toEqual(["ZZ-TST1 · TST1", "ZZ-TST2 · TST1"]);
    expect(await options("Alternate (optional)")).toEqual(["None", "LZC3 Charlie", "LZD4 Delta"]);

    await choose("Aircraft", "ZZ-TST2 · TST1");
    await choose("Alternate (optional)", "None");
    await user().click(submit());

    await waitFor(() =>
      expect(server.patches).toEqual([{ registration_id: OTHER_AIRCRAFT, alternate_icao: null }]),
    );
  });

  test.each([
    ["deleted", []],
    ["inactive", [registration(AIRCRAFT, "ZZ-TST1", false)]],
  ])("keeps a %s aircraft selected, and sends nothing on the way back", async (state, listed) => {
    for (const [, make] of KINDS) {
      const server = serve(make());
      server.registrations = [...listed, registration(OTHER_AIRCRAFT, "ZZ-TST2")];
      const view = open();
      await openDialog();
      await waitFor(() => expect(picker("Aircraft")).toHaveTextContent(`(${state})`));
      expect(picker("Aircraft")).toHaveAccessibleDescription(
        `This aircraft is ${state}. It stays until you choose another one.`,
      );

      await choose("Aircraft", "ZZ-TST2 · TST1");
      expect(submit()).toHaveTextContent("Save and brief");
      await choose(
        "Aircraft",
        state === "deleted" ? "ZZ-TST1 (deleted)" : "ZZ-TST1 · TST1 (inactive)",
      );
      expect(submit()).toBeDisabled();
      view.unmount();
      resetBriefingRuns();
    }
  });

  test.each([
    [
      "without aerodrome data",
      { icao: "LZX9", name: "Xray", reference_data: false },
      "LZX9 Xray (no aerodrome data)",
    ],
    [
      "with coordinates only",
      { icao: null, name: null, lat: 48.5, lon: 17.5, reference_data: false },
      "48.500 N 17.500 E (no aerodrome data)",
    ],
  ])("keeps an alternate %s until another one is chosen", async (_name, alternate, label) => {
    const server = serve(routeFlight({ route: makeRoute({ alternate }) }));
    open();
    await openDialog();
    await waitFor(() => expect(picker("Alternate (optional)")).toBeEnabled());
    expect(picker("Alternate (optional)")).toHaveTextContent(label);

    await choose("Alternate (optional)", "LZD4 Delta");
    await choose("Alternate (optional)", label);
    expect(submit()).toBeDisabled();
    await choose("Alternate (optional)", "None");
    await user().click(submit());

    await waitFor(() => expect(server.patches).toEqual([{ alternate_icao: null }]));
  });

  test.each(KINDS)("keeps the texts of a %s editable without the lists", async (_name, make) => {
    const flight = make();
    const server = serve(flight);
    server.broken.add("/api/aircraft/registrations");
    server.broken.add("/api/aerodromes");
    server.answer = (patch) => jsonResponse({ ...flight, ...patch });
    open();
    await openDialog();

    expect(
      await within(dialog()).findByText(
        "Could not load the aircraft registrations. Please try again.",
      ),
    ).toBeInTheDocument();
    expect(picker("Aircraft")).toBeDisabled();
    expect(picker("Aircraft")).toHaveAccessibleDescription(
      "The aircraft cannot be changed until the list is loaded. Other fields can still be saved.",
    );
    if (flight.route) {
      expect(
        within(dialog()).getByText("Could not load the aerodromes. Please try again."),
      ).toBeInTheDocument();
      expect(picker("Alternate (optional)")).toBeDisabled();
    }
    enter(within(dialog()).getByLabelText("Name"), "Evening hop");
    await user().click(submit());

    await waitFor(() => expect(server.patches).toEqual([{ title: "Evening hop" }]));
  });

  test.each(KINDS)("refuses a departure of a %s whose window has ended", async (_name, make) => {
    // the window ended at 09:00
    serve(make({ etd_utc: "2026-12-26T08:00:00Z" }));
    open();
    await openDialog();
    const ended = "The departure window has ended. Enter a later departure date and ETD.";
    expect(within(dialog()).queryByText(ended)).toBeNull();
    enter(within(dialog()).getByLabelText("Name"), "Evening hop");
    expect(submit()).toBeEnabled();

    // the backend refuses any other change of the briefing too
    await choose("Aircraft", "ZZ-TST2 · TST1");
    expect(within(dialog()).getByText(ended)).toBeInTheDocument();
    expect(timeField()).toBeInvalid();
    expect(submit()).toBeDisabled();
    enter(timeField(), "08:30");
    expect(within(dialog()).queryByText(ended)).toBeNull();
    expect(within(dialog()).getByText(/This ETD is in the past\./)).toBeInTheDocument();
    expect(submit()).toBeEnabled();
    enter(dateField(), "2101-01-01");
    expect(
      within(dialog()).getByText(
        "The departure date is out of range. Enter a departure date near today.",
      ),
    ).toBeInTheDocument();
    enter(dateField(), "");
    expect(within(dialog()).getByText("Enter the departure date and ETD.")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  const coded = (status: number, code: string, headers?: Record<string, string>) => () =>
    jsonResponse({ message: "no", code }, status, headers);

  test.each<[string, Answer, string]>([
    [
      "a full queue with a wait",
      coded(503, "briefing_queue_full", { "Retry-After": "30" }),
      "The briefing queue is full, so the flight was not changed. Try again in 30 s.",
    ],
    [
      "a full queue without a wait",
      coded(503, "briefing_queue_full"),
      "The briefing queue is full, so the flight was not changed. Try again later.",
    ],
    [
      "missing reference data",
      coded(503, "reference_data_missing"),
      "Could not save the changes. The server has no aerodrome reference data. Contact the administrator.",
    ],
    [
      "a missing aircraft",
      coded(404, "registration_not_found"),
      "Could not save the changes. The aircraft no longer exists. Choose another one.",
    ],
    [
      "a missing aerodrome",
      coded(404, "aerodrome_not_found"),
      `Could not save the changes. ${AERODROME_GONE} Name and description can still be saved.`,
    ],
    [
      "a refusal",
      () =>
        jsonResponse(
          {
            message: "validation failed",
            messages: [{ severity: "error", code: "x", message: "the aircraft is too slow" }],
          },
          422,
        ),
      "Could not save the changes. Correct your entries and save again.",
    ],
    [
      "an expired session",
      () => jsonResponse({ message: "no" }, 401),
      "Your session expired, so nothing was saved. Sign in again, then save again.",
    ],
    [
      "a deleted flight",
      () => jsonResponse({ message: "no" }, 404),
      "This flight no longer exists, so nothing was saved.",
    ],
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch")), UNANSWERED],
  ])("stays open with the entries after %s", async (_name, answer, message) => {
    for (const [, make] of KINDS) {
      const server = serve(make());
      server.answer = answer;
      const view = open();
      await openDialog();
      enter(timeField(), "13:00");
      await user().click(submit());

      expect(await within(dialog()).findByText(message)).toBeInTheDocument();
      expect(timeField()).toHaveValue("13:00");
      view.unmount();
      resetBriefingRuns();
      resetBriefingTrustStore();
    }
  });

  test.each(KINDS)("sends nothing of a %s offline, also not later", async (_name, make) => {
    const server = serve(make());
    open();
    await openDialog();
    enter(timeField(), "13:00");

    act(() => setOnline(false));
    expect(submit()).toBeDisabled();
    expect(within(dialog()).getByText("Reconnect to save.")).toBeInTheDocument();
    fireEvent.submit(submit().closest("form") as HTMLFormElement);
    act(() => setOnline(true));
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(server.patches).toEqual([]);
  });

  test("sends the values of an unanswered save again, also when set back", async () => {
    const server = serve(routeFlight());
    server.answer = () => jsonResponse({ message: "no" }, 502);
    open();
    await openDialog();
    enter(timeField(), "13:00");
    await choose("Aircraft", "ZZ-TST2 · TST1");
    await choose("Alternate (optional)", "LZD4 Delta");
    await user().click(submit());
    await within(dialog()).findByText(UNANSWERED);

    server.answer = null;
    enter(timeField(), "10:00");
    await choose("Aircraft", "ZZ-TST1 · TST1");
    await choose("Alternate (optional)", "LZC3 Charlie");
    await user().click(submit());

    await waitFor(() => expect(server.patches).toHaveLength(2));
    expect(server.patches[1]).toEqual({
      etd_utc: "2026-12-26T10:00:00Z",
      registration_id: AIRCRAFT,
      alternate_icao: "LZC3",
      perf_options: null,
    });
  });

  test("says that an alternate without a code cannot be sent again", async () => {
    const alternate = { icao: null, lat: 48.5, lon: 17.5, reference_data: false };
    const server = serve(routeFlight({ route: makeRoute({ alternate }) }));
    server.answer = () => jsonResponse({ message: "no" }, 502);
    open();
    await openDialog();
    await choose("Alternate (optional)", "LZD4 Delta");
    await user().click(submit());
    await within(dialog()).findByText(UNANSWERED);

    await choose("Alternate (optional)", "48.500 N 17.500 E (no aerodrome data)");

    expect(picker("Alternate (optional)")).toHaveAccessibleDescription(
      /cannot be sent again.*choose another one/,
    );
    expect(submit()).toBeDisabled();
    expect(server.patches).toHaveLength(1);
  });
});

async function saveNewEtd() {
  await openDialog();
  enter(timeField(), "13:00");
  await user().click(submit());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

const stationRun = (state: BriefingJob["state"]) =>
  makeRun(state, {
    trigger: "edit",
    progress: { stage: "fetching", stations: [{ icao: "LZA1", status: "done" }] },
  });

describe("after a change which starts a briefing", () => {
  test.each(KINDS)("shows nothing of the old briefing of a %s", async (_name, make) => {
    const old = make();
    const server = serve(old);
    server.answer = (patch) => {
      server.flight = changed(old, patch, stationRun("running"));
      // nothing has to be read for the page to show the change
      server.broken.add(`/api/flights/${ID}`);
      return jsonResponse(server.flight);
    };
    const { queryClient } = open();
    await screen.findByRole("button", { name: /^Edit / });
    expect(ratings()).toBeGreaterThan(0);

    await saveNewEtd();

    expect(ratings()).toBe(0);
    expect(screen.getByText("Checking weather")).toBeInTheDocument();
    expect(screen.getByText(CHANGED)).toBeInTheDocument();
    expect(screen.getByText("ETD 1300Z")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /1 of 1 station finished/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("region", { name: "Briefing summary" })).toBeNull();
    expect(screen.queryByText("Change since your mark")).toBeNull();

    // late answers from before the change, of the flight and of the list
    server.broken.clear();
    server.read = () => jsonResponse(old);
    await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(ID) }));
    expect(ratings()).toBe(0);
    // nor does an old copy in memory, also offline
    act(() => queryClient.setQueryData(flightDetailQueryKey(ID), old));
    act(() => setOnline(false));
    expect(ratings()).toBe(0);
  });

  test("shows no old rating for a late status", async () => {
    const old = quickCheck({ briefing_job: makeRun("running"), briefing_sequence: 3 });
    const server = serve(old);
    let release: (response: Response) => void = () => {};
    server.answer = (patch) => {
      server.flight = changed(old, patch);
      return jsonResponse(server.flight);
    };
    const fetch = client.getConfig().fetch as typeof globalThis.fetch;
    client.setConfig({
      fetch: async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        return request.url.endsWith("briefing-status")
          ? new Promise<Response>((resolve) => {
              release = resolve;
            })
          : fetch(request);
      },
    });
    open();
    await screen.findByRole("button", { name: /^Edit / });
    await act(() => vi.advanceTimersByTimeAsync(1_100));
    const answerOld = release;

    await saveNewEtd();
    await act(async () =>
      answerOld(statusResponse(old.briefing_job, old.latest_snapshot?.id ?? null, '"3"', false, 3)),
    );

    expect(ratings()).toBe(0);
    expect(screen.getByText(new RegExp(CHANGED))).toBeInTheDocument();
  });

  test.each(KINDS)("keeps the old rating of a %s out of the lists", async (name, make) => {
    const old = make();
    const server = serve(old);
    const { queryClient, appRouter } = open(name === "route" ? "/" : "/quick-check");
    const row = () => screen.findByRole("link", { name: new RegExp(old.title ?? "") });
    await row();
    expect(ratings()).toBeGreaterThan(0);
    await act(() => appRouter.navigate({ to: "/flights/$flightId", params: { flightId: ID } }));
    await saveNewEtd();

    // the list cannot be read again, so the cached one is shown
    server.broken.add("/api/flights");
    await act(() => appRouter.navigate({ to: name === "route" ? "/" : "/quick-check" }));
    expect(await row()).toHaveTextContent("Checking");
    expect(ratings()).toBe(0);

    // nor does an older list bring it back
    server.broken.clear();
    server.read = () => jsonResponse({ has_more: false, items: [summaryOf(old)] });
    await act(() => queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true }));
    expect(await row()).toHaveTextContent("Checking");
    expect(ratings()).toBe(0);
  });

  test.each(KINDS)("says what a failed and a canceled run mean for a %s", async (_name, make) => {
    for (const [state, title] of [
      ["failed", "Could not check the weather"],
      ["expired", "Could not check the weather"],
      ["canceled", "Check canceled"],
    ] as const) {
      const job = makeRun(state, { trigger: "edit" });
      serve(changed(make(), {}, job));
      const view = open();

      expect(await screen.findByText(title)).toBeInTheDocument();
      expect(screen.getByText(NO_BRIEFING)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
      expect(ratings()).toBe(0);
      view.unmount();
      resetBriefingRuns();
    }
  });

  test("uses the usual texts for a later retry", async () => {
    serve(changed(quickCheck(), {}, makeRun("failed", { trigger: "refresh" })));
    open();

    expect(await screen.findByText("Could not check")).toBeInTheDocument();
    expect(screen.queryByText(NO_BRIEFING)).toBeNull();
  });

  test.each(KINDS)(
    "shows no GREEN of a %s after an unanswered save until it is read again",
    async (name, make) => {
      const flight = make();
      const server = serve(flight);
      server.answer = () => {
        server.broken.add(`/api/flights/${ID}`);
        server.broken.add("/api/flights");
        return jsonResponse({ message: "no" }, 502);
      };
      const list = name === "route" ? "/" : "/quick-check";
      const { queryClient, appRouter } = open(list);
      const row = () => screen.findByRole("link", { name: new RegExp(flight.title ?? "") });
      await row();
      await act(() => appRouter.navigate({ to: "/flights/$flightId", params: { flightId: ID } }));
      await openDialog();
      expect(greens()).toBeGreaterThan(0);
      enter(timeField(), "13:00");
      await user().click(submit());
      await within(dialog()).findByText(UNANSWERED);

      await waitFor(() => expect(greens()).toBe(0));
      await user().click(within(dialog()).getByRole("button", { name: "Cancel" }));
      expect(
        await screen.findByText(/Could not load the briefing from the server/),
      ).toBeInTheDocument();
      expect(greens()).toBe(0);
      await act(() => appRouter.navigate({ to: list }));
      await row();
      expect(greens()).toBe(0);

      // the save did not arrive
      server.broken.clear();
      await act(() => appRouter.navigate({ to: "/flights/$flightId", params: { flightId: ID } }));
      await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(ID) }));
      await act(() => queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true }));
      await waitFor(() => expect(greens()).toBeGreaterThan(0));
    },
  );

  test("keeps a GREEN stale while the read after an unanswered save is pending", async () => {
    const server = serve(quickCheck());
    let release: (response: Response) => void = () => {};
    server.answer = () => {
      server.read = () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        });
      return jsonResponse({ message: "no" }, 504);
    };
    open();
    await openDialog();
    enter(timeField(), "13:00");
    await user().click(submit());
    await within(dialog()).findByText(UNANSWERED);
    await waitFor(() => expect(greens()).toBe(0));

    await act(async () => release(jsonResponse(server.flight)));

    await waitFor(() => expect(greens()).toBeGreaterThan(0));
  });

  test("shows no old rating after a change elsewhere which failed, also without a new read", async () => {
    const before = makeRun("succeeded", { enqueued_at: "2026-12-26T09:05:00Z" });
    const old = quickCheck({ briefing_job: before });
    const server = serve(old);
    const { queryClient, appRouter } = open();
    await screen.findByRole("button", { name: /^Edit / });
    expect(ratings()).toBeGreaterThan(0);
    await act(() => appRouter.navigate({ to: "/settings" }));

    server.broken.add(`/api/flights/${ID}`);
    const job = makeRun("failed", { id: "00000000-0000-4000-8000-000000000a02", trigger: "edit" });
    const item = { flight: { ...old, version_floor: 1 }, job, attempt: 1, retain_until: null };
    await act(async () => reloadEndedRuns([item as unknown as BriefingJobListItem], queryClient));
    await act(() => appRouter.navigate({ to: "/flights/$flightId", params: { flightId: ID } }));

    expect(await screen.findByText(new RegExp(NO_BRIEFING))).toBeInTheDocument();
    expect(ratings()).toBe(0);
  });

  test.each(["Briefed, going with this", "Refresh"])(
    "shows no old rating for an answer to `%s` which was under way",
    async (action) => {
      const old = quickCheck({ briefed_snapshot_id: null, briefed_at: null });
      const server = serve(old);
      let release: (response: Response) => void = () => {};
      const fetch = client.getConfig().fetch as typeof globalThis.fetch;
      client.setConfig({
        fetch: async (input: RequestInfo | URL) => {
          const request = input instanceof Request ? input : new Request(input);
          return /\/(mark|refresh)$/.test(new URL(request.url).pathname)
            ? new Promise<Response>((resolve) => {
                release = resolve;
              })
            : fetch(request);
        },
      });
      open();
      await user().click(await screen.findByRole("button", { name: action }));

      await saveNewEtd();
      expect(server.patches).toHaveLength(1);
      await act(async () =>
        release(
          action === "Refresh"
            ? jsonResponse(
                { flight: { ...old, briefing_job: makeRun("queued") }, already_running: false },
                202,
              )
            : jsonResponse(old),
        ),
      );

      expect(ratings()).toBe(0);
      expect(await screen.findByText(new RegExp(CHANGED))).toBeInTheDocument();
    },
  );

  test("says in a message that the queue was full when the page was left", async () => {
    const server = serve(quickCheck());
    let release: (response: Response) => void = () => {};
    server.answer = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    const { appRouter } = open();
    await openDialog();
    enter(timeField(), "13:00");
    await user().click(submit());
    await waitFor(() => expect(server.patches).toHaveLength(1));

    await act(() => appRouter.navigate({ to: "/settings" }));
    await act(async () =>
      release(
        jsonResponse({ message: "no", code: "briefing_queue_full" }, 503, { "Retry-After": "30" }),
      ),
    );

    expect(
      await screen.findByText(
        "The briefing queue is full, so Morning hop was not changed. Try again in 30 s.",
      ),
    ).toBeInTheDocument();
  });
});

const OLD_RUN = makeRun("succeeded", {
  trigger: "edit",
  enqueued_at: "2026-12-26T09:05:00Z",
  id: "00000000-0000-4000-8000-000000000a02",
});

function laterRun(state: BriefingJob["state"], trigger: BriefingJob["trigger"], minute: number) {
  return makeRun(state, {
    id: `00000000-0000-4000-8000-000000000b${minute}`,
    trigger,
    enqueued_at: `2026-12-26T09:14:${minute}Z`,
  });
}

const listed = (flight: FlightDetail, job: BriefingJob) =>
  ({ flight, job, attempt: 1, retain_until: null }) as unknown as BriefingJobListItem;

// the flight with another briefing, as after a change and its run
function briefedAnew(old: FlightDetail, job: BriefingJob): FlightDetail {
  return {
    ...changed(old, {}, job),
    briefing_sequence: old.briefing_sequence + 3,
    latest_snapshot: {
      ...old.latest_snapshot,
      id: "00000000-0000-4000-8000-000000000899",
    } as never,
  };
}

const LOADING = "Loading the briefing...";
const READS = ["pends", "fails", "is offline"] as const;
type Read = (typeof READS)[number];

function cutOff(server: ReturnType<typeof serve>, read: Read) {
  if (read === "pends") {
    server.read = () => new Promise<Response>(() => {});
  } else if (read === "fails") {
    server.broken.add(`/api/flights/${ID}`).add("/api/flights");
  } else {
    server.read = () => Promise.reject(new TypeError("Failed to fetch"));
    act(() => setOnline(false));
  }
}

const LIST = "/quick-check";
const row = () => screen.findByRole("link", { name: /Morning hop/ });

// a device which has the flight and the list in its cache, and shows neither
async function visited(old: FlightDetail) {
  const server = serve(old);
  const listPath = old.route ? "/" : LIST;
  const view = open(listPath);
  await row();
  const go = async (to: "page" | "list" | "away") => {
    await act(() =>
      to === "page"
        ? view.appRouter.navigate({ to: "/flights/$flightId", params: { flightId: ID } })
        : view.appRouter.navigate({ to: to === "list" ? listPath : "/settings" }),
    );
  };
  await go("page");
  await screen.findByRole("button", { name: /^Edit / });
  expect(ratings()).toBeGreaterThan(0);
  await go("away");
  return { ...view, server, go };
}

interface Elsewhere {
  name: string;
  runs: BriefingJob[];
  title: string | Record<Read, string>;
  label: string | Record<Read, string>;
}

const ENDED = {
  title: {
    pends: "Check finished",
    fails: "Could not load the briefing",
    "is offline": "Could not load the briefing",
  },
  label: {
    pends: "Loading new briefing",
    fails: "Could not update",
    "is offline": "Changes not checked",
  },
};

const ELSEWHERE: Elsewhere[] = [
  {
    name: "a change run is active",
    runs: [laterRun("running", "edit", 12)],
    title: "Checking weather",
    label: "Checking",
  },
  {
    name: "a retry runs after a failed change run",
    runs: [laterRun("running", "refresh", 14), laterRun("failed", "edit", 12)],
    title: "Checking weather",
    label: "Checking",
  },
  {
    name: "a retry failed after a failed change run",
    runs: [laterRun("failed", "refresh", 14), laterRun("failed", "edit", 12)],
    title: "Could not check the weather",
    label: "Could not check",
  },
  { name: "the new briefing is there", runs: [laterRun("succeeded", "edit", 12)], ...ENDED },
  {
    name: "a refresh of the new briefing ran",
    runs: [laterRun("succeeded", "refresh", 14)],
    ...ENDED,
  },
];

// an earlier failed read of the list stays said while the next one pends
const afterFailure = (read: Read) => (read === "pends" ? "Could not update" : ENDED.label[read]);

const textOf = (text: string | Record<Read, string>, read: Read) =>
  typeof text === "string" ? text : text[read];

describe("after a change made on another device", () => {
  describe.each(KINDS)("of a %s", (_kind, make) => {
    describe.each(ELSEWHERE)("when $name", ({ runs, title, label }) => {
      test.each(READS)("shows no old rating while the read %s", async (read) => {
        const old = make({ briefing_job: OLD_RUN, title: "Morning hop" });
        const { server, queryClient, go } = await visited(old);
        cutOff(server, read);
        server.reads = [];

        const [newest] = runs as [BriefingJob];
        // the values may be the old ones again, only the floor tells of the change
        const flight = { ...old, version_floor: 1 };
        await act(async () =>
          reloadEndedRuns(
            runs.map((job) => listed(flight, job)),
            queryClient,
          ),
        );
        if (read !== "is offline") {
          await waitFor(() =>
            expect(server.reads).toEqual(
              expect.arrayContaining([`/api/flights/${ID}`, "/api/flights"]),
            ),
          );
        }
        await go("page");

        // a failed read is tried once more
        await act(() => vi.advanceTimersByTimeAsync(2_000));
        expect(await screen.findByText(textOf(title, read))).toBeInTheDocument();
        expect(screen.getByText(new RegExp(CHANGED))).toBeInTheDocument();
        expect(screen.getByText(new RegExp(UNREAD))).toBeInTheDocument();
        const loadName = read === "pends" ? "Loading..." : "Load again";
        // offline nothing is offered which asks the server
        expect(screen.queryByRole("button", { name: loadName }) === null).toBe(
          read === "is offline",
        );
        expect(ratings()).toBe(0);
        expect(screen.queryByText("Change since your mark")).toBeNull();
        // one notice tells of the failed read, also next to a change run, and only online as an error
        expect(screen.queryByText("Could not load the flight.")).toBeNull();
        const heading = screen.getByText(textOf(title, read));
        const notice = heading.closest('[data-slot="run-notice"]');
        if (read === "fails") {
          expect(heading).toHaveAttribute("role", "alert");
          if (newest.state !== "succeeded") {
            expect(notice).toHaveTextContent("The flight could not be loaded.");
          }
        } else if (newest.state !== "failed") {
          expect(heading).toHaveAttribute("role", "status");
        }
        // a failed run of an unread flight is an error whatever started it, as is a failed read
        expect(notice?.classList.contains("border-destructive/40")).toBe(
          newest.state === "failed" || read === "fails",
        );
        if (newest.state === "succeeded") {
          expect(notice?.querySelector(".animate-spin") !== null).toBe(read === "pends");
        }
        if (newest.state === "running") {
          expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
        } else if (newest.state === "failed") {
          expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
        } else {
          const load = screen.queryByRole("button", { name: "Load again" });
          if (read === "fails") {
            expect(load).toBeEnabled();
            expect(screen.getByText(/Load it again\./)).toBeInTheDocument();
          } else if (read === "is offline") {
            expect(load).toBeNull();
            expect(screen.getByText(/Reconnect, then load it again\./)).toBeInTheDocument();
          } else {
            expect(screen.getByText(new RegExp(LOADING))).toBeInTheDocument();
          }
        }

        await go("list");
        expect(await row()).toHaveTextContent(textOf(label, read));
        expect(ratings()).toBe(0);
      });
    });
  });

  test.each(KINDS)(
    "says that the details of a %s may be old and reads them again on request",
    async (_name, make) => {
      const old = make({ briefing_job: OLD_RUN, title: "Morning hop" });
      const { server, queryClient, go } = await visited(old);
      cutOff(server, "fails");
      const job = laterRun("running", "edit", 12);
      await act(async () =>
        reloadEndedRuns([listed({ ...old, version_floor: 1 }, job)], queryClient),
      );
      await go("page");
      await act(() => vi.advanceTimersByTimeAsync(2_000));

      expect(screen.getByText(new RegExp(UNREAD))).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
      const card = screen.queryByRole("region", { name: "Route" });
      expect(card === null).toBe(!old.route);
      if (card) {
        expect(card).toHaveTextContent("No times until the changed flight is loaded.");
        expect(card).not.toHaveTextContent(/\d{4}Z/);
        expect(card).toHaveTextContent("Time–Arrival–");
      }

      server.broken.clear();
      server.flight = { ...briefedAnew(old, laterRun("succeeded", "edit", 12)) };
      await user().click(screen.getByRole("button", { name: "Load again" }));

      await waitFor(() => expect(ratings()).toBeGreaterThan(0));
      expect(screen.queryByText(new RegExp(UNREAD))).toBeNull();
    },
  );

  test.each(KINDS)(
    "does not call the changes of a %s loading after the session expired",
    async (_name, make) => {
      const old = make({ briefing_job: OLD_RUN, title: "Morning hop" });
      const { server, queryClient, go } = await visited(old);
      server.isSignedOut = true;
      const job = laterRun("succeeded", "edit", 12);
      await act(async () =>
        reloadEndedRuns([listed({ ...old, version_floor: 1 }, job)], queryClient),
      );
      await go("page");
      await act(() => vi.advanceTimersByTimeAsync(2_000));

      expect(screen.getByText(/Sign in again, then load it\./)).toBeInTheDocument();
      // the banner of the session explains it, so it is no error here
      expect(screen.getByText("Could not load the briefing")).toHaveAttribute("role", "status");
      await go("list");
      expect(await row()).toHaveTextContent("Changes not checked");
    },
  );

  test("says that loading failed when only the recorded failure tells of it", async () => {
    const old = quickCheck({ briefing_job: OLD_RUN });
    const { server, queryClient, go } = await visited(old);
    // every read succeeds, with the flight from before the change
    server.read = () =>
      jsonResponse(
        server.reads.at(-1) === "/api/flights" ? { has_more: false, items: [summaryOf(old)] } : old,
      );
    const job = laterRun("succeeded", "edit", 12);
    await act(async () =>
      reloadEndedRuns([listed({ ...old, version_floor: 1 }, job)], queryClient),
    );
    await go("page");
    await act(() => vi.advanceTimersByTimeAsync(2_000));

    act(() => recordFlightOnlineFailure(ID, "error", "Could not load the briefing."));

    expect(screen.getByText("Could not load the briefing")).toHaveAttribute("role", "alert");
  });

  test("offers to load a briefing which a later run may have brought", async () => {
    const old = changed(quickCheck(), {}, laterRun("failed", "edit", 12));
    const server = serve(old);
    const { queryClient } = open();
    await screen.findByRole("button", { name: "Try again" });
    cutOff(server, "fails");

    await act(async () =>
      reloadEndedRuns([listed(old, laterRun("succeeded", "refresh", 14))], queryClient),
    );
    await act(() => vi.advanceTimersByTimeAsync(2_000));

    expect(screen.getByText("Could not load the briefing")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load again" })).toBeEnabled();
  });

  test("keeps it out against a later answer from before the change", async () => {
    const old = quickCheck({ briefing_job: OLD_RUN });
    const { server, queryClient, go } = await visited(old);
    server.broken.add(`/api/flights/${ID}`).add("/api/flights");
    await act(async () =>
      reloadEndedRuns(
        [listed({ ...old, version_floor: 1 }, laterRun("failed", "edit", 12))],
        queryClient,
      ),
    );

    // a higher sequence than the app holds, and still from before the change
    server.broken.clear();
    server.read = () => jsonResponse({ ...old, briefing_sequence: old.briefing_sequence + 1 });
    await go("page");
    await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(ID) }));

    expect(ratings()).toBe(0);
    // the run of that answer does not count either
    expect(screen.getByText("Could not check the weather")).toBeInTheDocument();
  });

  test("shows the new briefing once it is read", async () => {
    const old = quickCheck({ briefing_job: OLD_RUN });
    const { server, queryClient, go } = await visited(old);
    const job = laterRun("succeeded", "edit", 12);
    server.flight = briefedAnew(old, job);

    await act(async () => reloadEndedRuns([listed(server.flight, job)], queryClient));
    await go("page");

    await waitFor(() => expect(ratings()).toBeGreaterThan(0));
  });

  test("starts the limits of a listed run anew", async () => {
    const old = quickCheck({ briefing_job: OLD_RUN });
    const { server, queryClient, go } = await visited(old);
    await act(() => vi.advanceTimersByTimeAsync(200_000));
    cutOff(server, "pends");
    const job = makeRun("running", { id: "00000000-0000-4000-8000-000000000b20", trigger: "edit" });

    await act(async () =>
      reloadEndedRuns([listed({ ...old, version_floor: 1 }, job)], queryClient),
    );
    await go("page");

    expect(await screen.findByText("Checking weather")).toBeInTheDocument();
    expect(screen.queryByText("Result unknown")).toBeNull();
  });

  test.each(READS)(
    "keeps the old rating out of the list when only the flight was read and the next read %s",
    async (read) => {
      const old = quickCheck({ briefing_job: OLD_RUN });
      const { server, queryClient, go } = await visited(old);
      server.flight = briefedAnew(old, laterRun("succeeded", "edit", 12));
      server.broken.add("/api/flights");
      await go("page");
      await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(ID) }));
      server.broken.clear();
      cutOff(server, read);

      await go("list");

      expect(await row()).toHaveTextContent(afterFailure(read));
      expect(ratings()).toBe(0);
    },
  );

  test.each(READS)(
    "keeps the old rating out when a save is answered after the new briefing and the next read %s",
    async (read) => {
      const old = quickCheck({ briefing_job: OLD_RUN });
      const { server, queryClient, go } = await visited(old);
      let release: () => void = () => {};
      server.answer = (patch) => {
        const answer = changed(old, patch);
        return new Promise<Response>((resolve) => {
          release = () => resolve(jsonResponse(answer));
        });
      };
      await go("page");
      await openDialog();
      enter(timeField(), "13:00");
      await user().click(submit());
      await waitFor(() => expect(server.patches).toHaveLength(1));
      server.flight = briefedAnew(old, laterRun("succeeded", "edit", 12));
      // so that the cached list stays the old one
      server.broken.add("/api/flights");
      await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(ID) }));
      await act(async () => release());
      await act(() => vi.advanceTimersByTimeAsync(2_000));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // the newer briefing stays on the page
      expect(ratings()).toBeGreaterThan(0);
      server.broken.clear();
      cutOff(server, read);
      await go("list");

      expect(await row()).toHaveTextContent(afterFailure(read));
      expect(ratings()).toBe(0);
    },
  );

  test("drops the briefing again after a second change", async () => {
    const old = quickCheck({ briefing_job: OLD_RUN, version_floor: 1 });
    const { server, queryClient, go } = await visited(old);
    cutOff(server, "pends");

    await act(async () =>
      reloadEndedRuns(
        [listed({ ...old, version_floor: 2 }, laterRun("running", "edit", 12))],
        queryClient,
      ),
    );
    await go("page");

    expect(await screen.findByText("Checking weather")).toBeInTheDocument();
    expect(ratings()).toBe(0);
  });

  test("forgets the floor with the flight and the session", async () => {
    const old = quickCheck({ briefing_job: OLD_RUN });
    const { queryClient } = await visited(old);
    const raise = () =>
      act(async () =>
        reloadEndedRuns([listed({ ...old, version_floor: 1 }, OLD_RUN)], queryClient),
      );

    await raise();
    expect(withoutReplaced(old).latest_snapshot).toBeUndefined();
    act(() => forgetFlight(ID, queryClient));
    expect(withoutReplaced(old)).toBe(old);

    await raise();
    act(() => resetBriefingRuns());
    expect(withoutReplaced(old)).toBe(old);
  });
});

describe("the notices of a change run", () => {
  const NOTICES = [
    ["slow", "Taking longer than expected", "2026-12-26T09:13:00Z", 0],
    ["without an answer", "Result unknown", "2026-12-26T09:15:00Z", 125_000],
    ["overdue", "Result unknown", "2026-12-26T09:00:00Z", 2_000],
  ] as const;

  describe.each(KINDS)("of a %s", (_name, make) => {
    test.each(NOTICES)("say that it was changed when it is %s", async (state, title, at, wait) => {
      const job = makeRun("running", { trigger: "edit", enqueued_at: at });
      const server = serve(changed(make(), {}, job));
      if (state === "without an answer") {
        server.broken.add(`/api/flights/${ID}/briefing-status`);
      }
      open();
      await screen.findByRole("button", { name: /^Edit / });
      await act(() => vi.advanceTimersByTimeAsync(wait));

      expect(await screen.findByText(title)).toBeInTheDocument();
      expect(screen.getByText(new RegExp(CHANGED))).toBeInTheDocument();
    });
  });
});

describe("a flight which was not changed", () => {
  const refreshed = laterRun("succeeded", "refresh", 12);

  test.each([
    ["an activity answer from before a refresh", { briefing_job: refreshed }, OLD_RUN, {}],
    ["an activity answer from after a refresh", { briefing_job: OLD_RUN }, refreshed, {}],
    ["a cleanup of old runs", { briefing_job: null }, OLD_RUN, {}],
    [
      "a retry",
      { briefing_job: laterRun("failed", "edit", 12), refresh_failed: true },
      laterRun("running", "refresh", 14),
      {},
    ],
    ["a new name", { briefing_job: OLD_RUN }, laterRun("running", "edit", 12), { title: "Hop" }],
  ])("keeps its briefing over %s", async (_name, held, job, change) => {
    for (const [, make] of KINDS) {
      const old = make({ version_floor: 1, title: "Morning hop", ...held });
      const server = serve(old);
      const view = open();
      await screen.findByRole("button", { name: /^Edit / });
      cutOff(server, "pends");

      await act(async () =>
        reloadEndedRuns([listed({ ...old, ...change }, job)], view.queryClient),
      );
      await act(() => vi.advanceTimersByTimeAsync(2_000));

      expect(ratings()).toBeGreaterThan(0);
      expect(screen.queryByText(new RegExp(CHANGED))).toBeNull();
      view.unmount();
      resetBriefingRuns();
      resetBriefingTrustStore();
    }
  });
});

describe("the further messages of the dialog", () => {
  test("shows a refused save above the buttons and moves to the field to correct", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const server = serve(routeFlight());
    server.answer = () =>
      jsonResponse(
        {
          message: "validation failed",
          messages: [{ severity: "error", code: "x", field: "etd_utc", message: "of the backend" }],
        },
        422,
      );
    open();
    await openDialog();
    enter(within(dialog()).getByLabelText("Name"), "Evening hop");
    await user().click(submit());

    const alert = await within(dialog()).findByRole("alert");
    expect(alert.closest('[data-slot="dialog-body"]')).toBeNull();
    await waitFor(() => expect(dateField()).toHaveFocus());
    expect(dateField()).toHaveAttribute("aria-invalid", "true");
  });

  test("asks for another aircraft after an inactive one and reads them again", async () => {
    const server = serve(quickCheck());
    server.answer = () => {
      server.registrations = [
        registration(AIRCRAFT, "ZZ-TST1"),
        registration(OTHER_AIRCRAFT, "ZZ-TST2", false),
      ];
      return jsonResponse(
        {
          message: "validation failed",
          messages: [
            {
              severity: "error",
              code: "inactive_registration",
              field: "registration_id",
              message: "aircraft registration is inactive",
            },
          ],
        },
        422,
      );
    };
    open();
    await openDialog();
    await choose("Aircraft", "ZZ-TST2 · TST1");
    await user().click(submit());

    expect(
      await within(dialog()).findByText(
        "Could not save the changes. This aircraft is inactive. Choose another one and save again.",
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(picker("Aircraft")).toHaveAccessibleDescription(
        "This aircraft is inactive. Choose another one.",
      ),
    );
    expect(picker("Aircraft")).toHaveTextContent("ZZ-TST2 · TST1 (inactive)");
    expect(submit()).toBeDisabled();
  });

  test.each([
    [
      "a missing aerodrome",
      () => jsonResponse({ message: "no", code: "aerodrome_not_found" }, 404),
      `The changes to Morning hop were not saved. ${AERODROME_GONE} Open the flight to save the name or description.`,
    ],
    [
      "an inactive aircraft",
      () =>
        jsonResponse(
          {
            message: "validation failed",
            messages: [{ severity: "error", code: "inactive_registration", message: "inactive" }],
          },
          422,
        ),
      "The changes to Morning hop were not saved, as the aircraft is inactive. Open the flight and choose another one.",
    ],
  ])("says %s in a message when the page was left", async (_name, answer, message) => {
    const server = serve(quickCheck());
    let release: () => void = () => {};
    server.answer = () =>
      new Promise<Response>((resolve) => {
        release = () => resolve(answer());
      });
    const { appRouter } = open();
    await openDialog();
    enter(timeField(), "13:00");
    await user().click(submit());
    await waitFor(() => expect(server.patches).toHaveLength(1));

    await act(() => appRouter.navigate({ to: "/settings" }));
    await act(async () => release());

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  test("keeps the region of the notice mounted", async () => {
    serve(quickCheck());
    open();
    await openDialog();
    const region = within(dialog())
      .getAllByRole("status")
      .find((element) => element.textContent === "");
    expect(region).toBeDefined();

    enter(timeField(), "13:00");

    expect(region).toHaveTextContent(NOTICE);
  });

  test.each(KINDS)("moves the focus to the run notice of a %s", async (_name, make) => {
    serve(make());
    open();
    await saveNewEtd();

    await waitFor(() => expect(document.activeElement).toHaveTextContent("Checking weather"));
  });

  test("leaves the focus on `Edit` after a new name", async () => {
    const server = serve(quickCheck());
    server.answer = (patch) => {
      server.flight = { ...server.flight, title: patch.title };
      return jsonResponse(server.flight);
    };
    open();
    await openDialog();
    enter(within(dialog()).getByLabelText("Name"), "Evening hop");
    await user().click(submit());

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Edit / })),
    );
  });
});

// a flight which never had a briefing, after a change run which failed
function withoutBriefing(make: (typeof KINDS)[number][1]) {
  return make({
    latest_snapshot: undefined,
    briefed_snapshot_id: null,
    briefed_at: null,
    briefing_sequence: 3,
    briefing_job: laterRun("failed", "edit", 12),
    title: "Morning hop",
  });
}

async function openCached(flight: FlightDetail) {
  const server = serve(flight);
  const view = open();
  await screen.findByRole("button", { name: /^Edit / });
  const listPath = flight.route ? "/" : LIST;
  const go = async (to: "page" | "list" | "away") => {
    await act(() =>
      to === "page"
        ? view.appRouter.navigate({ to: "/flights/$flightId", params: { flightId: ID } })
        : view.appRouter.navigate({ to: to === "list" ? listPath : "/settings" }),
    );
  };
  const readsOfFlight = () => server.reads.filter((path) => path === `/api/flights/${ID}`).length;
  const readList = () =>
    act(() => view.queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true }));
  return { ...view, server, go, readsOfFlight, readList };
}

describe.each(KINDS)("the data of a %s from before a change", (_name, make) => {
  test("takes no run from an answer which the activity list has overtaken", async () => {
    const old = make({ briefing_job: laterRun("failed", "edit", 12) });
    serve(old);
    const { appRouter, queryClient } = open("/settings");
    await act(async () =>
      reloadEndedRuns(
        [listed({ ...old, version_floor: 1 }, laterRun("running", "edit", 14))],
        queryClient,
      ),
    );

    await act(() => appRouter.navigate({ to: "/flights/$flightId", params: { flightId: ID } }));
    await screen.findByRole("button", { name: /^Edit / });

    expect(screen.getByText(new RegExp(CHANGED))).toBeInTheDocument();
    expect(screen.queryByText("Could not check the weather")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(ratings()).toBe(0);
  });

  test("is read once more for another run of a flight without a briefing", async () => {
    const old = withoutBriefing(make);
    const { server, go, readsOfFlight, readList } = await openCached(old);
    await go("list");
    await row();
    const before = readsOfFlight();
    // the floor does not rise without a briefing
    server.flight = { ...old, briefing_sequence: 6, briefing_job: laterRun("running", "edit", 14) };

    await readList();

    await waitFor(() => expect(readsOfFlight()).toBe(before + 1));
  });

  test.each([
    ["for another run", {}],
    ["for a raised floor", { version_floor: 1 }],
  ])("is not read again and again while it stays old %s", async (_case, raised) => {
    const old = withoutBriefing(make);
    const { server, go, readsOfFlight, readList } = await openCached(old);
    await go("list");
    await row();
    const newer = {
      ...old,
      ...raised,
      briefing_sequence: 6,
      briefing_job: laterRun("running", "edit", 14),
    };
    server.read = () =>
      jsonResponse(
        server.reads.at(-1) === "/api/flights"
          ? { has_more: false, items: [summaryOf(newer)] }
          : old,
      );
    const before = readsOfFlight();

    await readList();
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    await readList();
    await act(() => vi.advanceTimersByTimeAsync(2_000));

    expect(readsOfFlight()).toBe(before + 1);
  });

  test("is not read for a run which the cleanup removed", async () => {
    const old = withoutBriefing(make);
    const { server, go, readList, queryClient } = await openCached(old);
    await go("list");
    await row();
    const before = server.reads.length;
    server.flight = { ...old, briefing_job: null };

    await readList();
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    // an answer of the flight, after which the cached list without the run is looked at
    await act(() => queryClient.refetchQueries({ queryKey: flightDetailQueryKey(ID) }));
    await act(() => vi.advanceTimersByTimeAsync(2_000));

    // only the reads which were asked for
    expect(server.reads.slice(before)).toEqual(["/api/flights", `/api/flights/${ID}`]);
  });

  test("is replaced by the whole answer to a new name, on the page and in the list", async () => {
    const old = make({ title: "Morning hop" });
    const { server, go, queryClient } = await openCached(old);
    await go("list");
    await row();
    await go("page");
    const elsewhere = {
      ...changed(old, { etd_utc: "2026-12-26T14:00:00Z" }),
      latest_snapshot: undefined,
    };
    server.answer = (patch) => {
      // only the answer to the save tells of the change made elsewhere
      server.broken.add(`/api/flights/${ID}`).add("/api/flights");
      return jsonResponse({ ...elsewhere, title: patch.title });
    };
    await openDialog();
    enter(within(dialog()).getByLabelText("Name"), "Morning hop two");
    await user().click(submit());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const detail = queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(ID));
    expect(detail?.etd_utc).toBe("2026-12-26T14:00:00Z");
    expect(detail?.latest_snapshot).toBeUndefined();
    const [item] = queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items ?? [];
    expect(item?.etd_utc).toBe("2026-12-26T14:00:00Z");
    expect(item?.latest_snapshot_id).toBeNull();
  });

  test("leaves the list entry current after an own change", async () => {
    const old = make({ title: "Morning hop" });
    const { server, go, queryClient } = await openCached(old);
    await go("list");
    await row();
    await go("page");
    server.answer = (patch) => {
      server.broken.add("/api/flights");
      server.flight = changed(server.flight, patch);
      return jsonResponse(server.flight);
    };

    await saveNewEtd();

    const [item] = queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items ?? [];
    expect(item?.version_floor).toBe(1);
    expect(withoutReplaced(item as FlightSummary)).toBe(item);
  });
});

describe.each(KINDS)("the aircraft of a %s in the dialog", (_name, make) => {
  test("keeps the name of a chosen one which was deleted, and blocks saving", async () => {
    const server = serve(make());
    server.answer = () => {
      server.registrations = [registration(AIRCRAFT, "ZZ-TST1")];
      return jsonResponse({ message: "no", code: "registration_not_found" }, 404);
    };
    open();
    await openDialog();
    await choose("Aircraft", "ZZ-TST2 · TST1");
    await user().click(submit());

    await waitFor(() => expect(picker("Aircraft")).toHaveTextContent("ZZ-TST2 · TST1 (deleted)"));
    expect(picker("Aircraft")).toHaveAccessibleDescription(
      "This aircraft was deleted. Choose another one.",
    );
    expect(picker("Aircraft")).toHaveAttribute("aria-invalid", "true");
    expect(submit()).toBeDisabled();
  });

  test.each([
    ["inactive", [registration(AIRCRAFT, "ZZ-TST1", false)], "ZZ-TST1 · TST1 (inactive)"],
    ["deleted", [], "ZZ-TST1 (deleted)"],
  ])("does not send an %s one again after an unanswered save", async (state, listedOnes, label) => {
    const server = serve(make());
    server.registrations = [...listedOnes, registration(OTHER_AIRCRAFT, "ZZ-TST2")];
    server.answer = () => jsonResponse({ message: "no" }, 502);
    open();
    await openDialog();
    enter(timeField(), "13:00");
    await choose("Aircraft", "ZZ-TST2 · TST1");
    await user().click(submit());
    await within(dialog()).findByText(UNANSWERED);

    server.answer = null;
    await choose("Aircraft", label);
    expect(picker("Aircraft")).toHaveAccessibleDescription(
      `This aircraft is ${state}, so it cannot be sent again. If the earlier save arrived, choose another one.`,
    );
    await user().click(submit());

    await waitFor(() => expect(server.patches).toHaveLength(2));
    expect(server.patches[1]).not.toHaveProperty("registration_id");
    expect(server.patches[1]).toHaveProperty("etd_utc");
  });

  test("sends a new name alone once the window of the unanswered save has ended", async () => {
    const server = serve(make());
    server.answer = () => jsonResponse({ message: "no" }, 502);
    open();
    await openDialog();
    await choose("Aircraft", "ZZ-TST2 · TST1");
    await user().click(submit());
    await within(dialog()).findByText(UNANSWERED);
    vi.setSystemTime(new Date("2026-12-26T20:00:00Z"));
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    server.answer = null;
    await choose("Aircraft", "ZZ-TST1 · TST1");
    enter(within(dialog()).getByLabelText("Name"), "Evening hop");
    await user().click(submit());

    await waitFor(() => expect(server.patches).toHaveLength(2));
    expect(server.patches[1]).toEqual({ title: "Evening hop" });
  });

  test("sends the unanswered one again with an ETD which is still possible", async () => {
    const server = serve(make());
    server.answer = () => jsonResponse({ message: "no" }, 502);
    open();
    await openDialog();
    await choose("Aircraft", "ZZ-TST2 · TST1");
    await user().click(submit());
    await within(dialog()).findByText(UNANSWERED);
    // the window of the ETD of the flight has ended
    vi.setSystemTime(new Date("2026-12-26T20:00:00Z"));
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    server.answer = null;
    await choose("Aircraft", "ZZ-TST1 · TST1");
    enter(timeField(), "21:00");
    await user().click(submit());

    await waitFor(() => expect(server.patches).toHaveLength(2));
    expect(server.patches[1]).toEqual({
      etd_utc: "2026-12-26T21:00:00.000Z",
      registration_id: AIRCRAFT,
      // a route sends its cruise settings with a re-sent aircraft, here the stored none
      ...(server.flight.route ? { perf_options: null } : {}),
    });
  });
});

describe("a route without an aircraft", () => {
  const bare = () => routeFlight({ registration_id: null, registration: null });

  test("shows a placeholder and saves a new name", async () => {
    const server = serve(bare());
    open();
    await openDialog();
    await waitFor(() => expect(picker("Aircraft")).toBeEnabled());
    expect(picker("Aircraft")).toHaveTextContent("Choose an aircraft");
    expect(picker("Aircraft")).not.toHaveAttribute("aria-invalid", "true");

    enter(within(dialog()).getByLabelText("Name"), "Evening hop");
    await user().click(submit());

    await waitFor(() => expect(server.patches).toEqual([{ title: "Evening hop" }]));
  });

  test.each(["pends", "fails"])("asks for none while the list %s", async (read) => {
    const server = serve(bare());
    (read === "fails" ? server.broken : server.hanging).add("/api/aircraft/registrations");
    open();
    await openDialog();

    enter(timeField(), "13:00");

    await waitFor(() =>
      expect(picker("Aircraft")).toHaveAccessibleDescription(
        read === "fails"
          ? "The aircraft cannot be changed until the list is loaded. Other fields can still be saved."
          : "Loading the list...",
      ),
    );
    expect(picker("Aircraft")).not.toHaveAttribute("aria-invalid", "true");
    expect(submit()).toBeDisabled();
  });

  test("asks for an aircraft before it starts a briefing", async () => {
    serve(bare());
    open();
    await openDialog();
    await waitFor(() => expect(picker("Aircraft")).toBeEnabled());

    enter(timeField(), "13:00");

    expect(picker("Aircraft")).toHaveAccessibleDescription(
      "A route needs an aircraft. Choose one.",
    );
    expect(submit()).toBeDisabled();
  });
});

describe("an alternate without data or without a code", () => {
  const coded = { icao: "LZE5", lat: 48.5, lon: 17.5, reference_data: false };
  const uncoded = { ...coded, icao: null };

  test.each(["pends", "fails"])("says that it stays while the aerodrome list %s", async (read) => {
    const server = serve(routeFlight({ route: makeRoute({ alternate: coded }) }));
    (read === "fails" ? server.broken : server.hanging).add("/api/aerodromes");
    open();
    await openDialog();

    await waitFor(() =>
      expect(picker("Alternate (optional)")).toHaveAccessibleDescription(
        read === "fails"
          ? "The alternate cannot be changed until the list is loaded. Other fields can still be saved."
          : "Loading the list...",
      ),
    );
    expect(picker("Alternate (optional)")).not.toHaveAccessibleDescription(/no aerodrome data for/);
  });

  test.each([
    ["no data", coded],
    ["no code", uncoded],
  ])("is left out of a new ETD or name with %s", async (_case, alternate) => {
    for (const edit of [
      () => enter(timeField(), "13:00"),
      () => enter(within(dialog()).getByLabelText("Name"), "Evening hop"),
    ]) {
      const server = serve(routeFlight({ route: makeRoute({ alternate }) }));
      const view = open();
      await openDialog();
      await waitFor(() => expect(picker("Alternate (optional)")).toBeEnabled());
      edit();
      await user().click(submit());

      await waitFor(() => expect(server.patches).toHaveLength(1));
      expect(server.patches[0]).not.toHaveProperty("alternate_icao");
      view.unmount();
      resetBriefingRuns();
      resetBriefingTrustStore();
    }
  });
});

describe("a list of the edit dialog which a new session reads again", () => {
  test.each([
    ["/api/aircraft/registrations", "aircraft registrations"],
    ["/api/aerodromes", "aerodromes"],
  ])("does not say that %s could not be loaded", async (path, subject) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const server = serve(routeFlight());
    server.broken.add(path);
    open();
    await openDialog();
    const message = new RegExp(`Could not load the ${subject}`);
    await within(dialog()).findByText(message);
    server.isSignedOut = true;
    await user().click(within(dialog()).getByRole("button", { name: "Retry" }));
    await within(dialog()).findByText(`Could not load the ${subject}, as your session expired.`);
    expect(within(dialog()).queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();

    // signed in again in another tab, which this one notices on focus
    server.broken.clear();
    server.hanging.add(path);
    server.isSignedOut = false;
    await act(async () => {});
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(within(dialog()).queryByText(message)).not.toBeInTheDocument());
  });
});
