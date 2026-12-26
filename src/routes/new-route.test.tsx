import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { MeResponse, RoutePreview } from "@/api";
import { client } from "@/api/client.gen";
import { Toaster, toast } from "@/components/ui/toast";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "@/lib/api-client";
import { AuthProvider } from "@/lib/auth";
import * as flightPage from "@/lib/flight-page";
import { routeSubmit, startQuickCheckSubmit } from "@/lib/flight-submit";
import { MAX_ROUTE_FILE_BYTES } from "@/lib/route-import";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { serveServerTime } from "@/test/clock";
import { setOnline } from "@/test/online";
import { ME, makePreview, makeRouteFlight, ROUTE_FLIGHT_ID } from "@/test/route";
import { accepted, jsonResponse } from "@/test/runs";

const NOW = new Date("2026-12-26T09:15:00Z");
const PREFERRED = "00000000-0000-4000-8000-000000000010";
const OTHER_AIRCRAFT = "00000000-0000-4000-8000-000000000011";
const SECRET = "content-of-the-flightplan";

const registration = (id: string, name: string) => ({
  id,
  registration: name,
  type_code: "TST1",
  active: true,
});

function withoutEtd(overrides?: Partial<RoutePreview>): RoutePreview {
  const preview = makePreview();
  return {
    ...preview,
    etd_utc: null,
    totals: { ...preview.totals, eta_utc: null, alternate_eta_utc: null },
    ...overrides,
  };
}

const refused = (code: string, field = "flightplan_xml") =>
  jsonResponse(
    { message: "no", messages: [{ severity: "error", code, field, message: "of the backend" }] },
    422,
  );

type Answer = (body: Record<string, unknown>) => Response | Promise<Response>;

interface Server {
  preview: Answer;
  create: Answer;
  me: MeResponse;
  isRefused?: boolean;
  isSignedOut?: boolean;
  isListBroken?: boolean;
  // answers a broken list instead of the server error
  brokenList?: () => Response | Promise<Response>;
  aircraft: ReturnType<typeof registration>[];
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  toast.close();
  vi.useRealTimers();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
});

async function open(overrides?: Partial<Server>, path = "/new-route") {
  const server: Server = {
    preview: () => jsonResponse(makePreview()),
    create: () => accepted(makeRouteFlight()),
    me: ME,
    aircraft: [registration(PREFERRED, "ZZ-TST1"), registration(OTHER_AIRCRAFT, "ZZ-TST2")],
    ...overrides,
  };
  const previews: Record<string, unknown>[] = [];
  const creations: Record<string, unknown>[] = [];
  const signals: AbortSignal[] = [];
  const reads: string[] = [];
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url, window.location.origin);
      reads.push(pathname);
      if (pathname === "/api/me") {
        if (server.isSignedOut) return jsonResponse({ message: "no" }, 401);
        return server.isRefused
          ? jsonResponse({ message: "no", code: "account_not_allowed" }, 403)
          : jsonResponse(server.me);
      }
      const isList = ["/api/aircraft/registrations", "/api/aerodromes"].includes(pathname);
      if (isList && server.isListBroken) {
        return server.brokenList?.() ?? jsonResponse({ message: "x" }, 500);
      }
      if (pathname === "/api/routes/preview") {
        const body = await request.json();
        previews.push(body);
        signals.push(request.signal);
        return server.preview(body);
      }
      if (pathname === "/api/flights" && request.method === "POST") {
        const body = await request.json();
        creations.push(body);
        return server.create(body);
      }
      if (pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
      if (pathname === `/api/flights/${ROUTE_FLIGHT_ID}`) return jsonResponse(makeRouteFlight());
      if (pathname === "/api/aircraft/registrations") {
        return jsonResponse({
          items: server.aircraft,
          resolution_source: "none",
          preferred_inactive: false,
        });
      }
      if (pathname === "/api/aerodromes") {
        return jsonResponse({
          items: [
            { icao: "LZC3", name: "Charlie" },
            { icao: "LZD4", name: "Delta" },
          ],
        });
      }
      return jsonResponse({ message: "not found" }, 404);
    }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  return { ...view, server, previews, creations, signals, reads, queryClient, appRouter, user };
}

type View = Awaited<ReturnType<typeof open>>;

const picker = () => screen.findByLabelText<HTMLInputElement>("SkyDemon files");

const plan = (content = SECRET) => new File([content], "route.flightplan");

async function choose(view: View, files: File[] = [plan()]) {
  await view.user.upload(await picker(), files);
}

async function imported(overrides?: Partial<Server>) {
  const view = await open(overrides);
  await choose(view);
  await screen.findByRole("region", { name: "Route" });
  return view;
}

const createButton = () => screen.getByRole("button", { name: "Create briefing" });
const route = () => screen.getByRole("region", { name: "Route" });
// distance, time and arrival
const routeTotals = () => within(route()).getByText("Distance").closest("dl");
const etd = () => screen.getByLabelText<HTMLInputElement>("ETD (UTC)");
const departureDate = () => screen.getByLabelText<HTMLInputElement>("Departure date (UTC)");

async function pick(view: View, label: string, option: string | RegExp) {
  await view.user.click(screen.getByRole("combobox", { name: label }));
  await view.user.click(await screen.findByRole("option", { name: option }));
}

describe("the entries to the import", () => {
  test("are a button on Flights and an entry of the sidebar, not of the phone bar", async () => {
    await open(undefined, "/");

    expect(await screen.findByRole("link", { name: "New route" })).toHaveAttribute(
      "href",
      "/new-route",
    );
    const quickCheck = screen.getByRole("link", { name: "New quick check" });
    const newRoute = screen.getByRole("link", { name: "New route" });
    expect(quickCheck.nextElementSibling).toBe(newRoute);
    expect(newRoute).toHaveClass("bg-primary");
    expect(quickCheck).not.toHaveClass("bg-primary");
    const [sidebar, phone] = [
      screen.getByRole("navigation", { name: "Primary navigation" }),
      screen.getByRole("navigation", { name: "Mobile navigation" }),
    ];
    expect(within(sidebar).getByRole("link", { name: "New Route" })).toBeInTheDocument();
    expect(within(phone).queryByRole("link", { name: "New Route" })).not.toBeInTheDocument();
  });
});

describe("the preview", () => {
  test("sends the files only and shows the route, its times and the entries of the file", async () => {
    const view = await open();
    await choose(view, [plan(), new File(["track"], "route.gpx")]);
    await screen.findByRole("region", { name: "Route" });

    expect(view.previews).toEqual([{ flightplan_xml: SECRET, gpx_xml: "track" }]);
    expect(route()).toHaveTextContent("LZA1 to LZB2 · 2 legs");
    expect(route()).toHaveTextContent("Arrival1054Z");
    expect(route()).toHaveTextContent("Alternate LZC3 · 6.8 NM · +4 min · 1058Z");
    expect(route()).toHaveTextContent("Still air: wind is not included.");
    await view.user.click(screen.getByRole("button", { name: "Legs" }));
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("Alpha");
    expect(screen.getByLabelText("Name")).toHaveValue("Alpha - Bravo");
    expect(screen.getByText("From the .gpx file.")).toBeInTheDocument();
    expect(departureDate()).toHaveValue("2026-12-26");
    expect(etd()).toHaveValue("10:00");
    expect(screen.getByRole("combobox", { name: "Aircraft" })).toHaveTextContent("ZZ-TST1 · TST1");
    expect(screen.getByRole("combobox", { name: "Alternate (optional)" })).toHaveTextContent(
      "LZC3 Charlie",
    );
    expect(screen.getAllByText("From the file.")).toHaveLength(2);
    expect(createButton()).toBeEnabled();
  });

  test("keeps the files out of the storage, the query cache and the log", async () => {
    const logs = (["log", "warn", "error", "info", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    const view = await imported({ create: () => jsonResponse({ message: "boom" }, 500) });
    await view.user.click(createButton());
    await screen.findByRole("alert");

    const cached = view.queryClient
      .getQueryCache()
      .findAll()
      .map(({ state }) => state.data);
    expect(JSON.stringify(cached)).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(SECRET);
    const logged = logs.flatMap((spy) => spy.mock.calls.flat());
    expect(logged.map((item) => `${item} ${JSON.stringify(item)}`).join()).not.toContain(SECRET);
    expect(document.body.textContent).not.toContain(SECRET);
  });

  test("sends nothing of a file over 2 MiB or of two routes", async () => {
    const view = await open();

    await choose(view, [plan("x".repeat(MAX_ROUTE_FILE_BYTES + 1))]);
    expect(await screen.findByRole("alert")).toHaveTextContent("The limit is 2 MiB per file.");

    await choose(view, [plan(), new File(["x"], "other.flightplan")]);
    expect(await screen.findByRole("alert")).toHaveTextContent("More than one .flightplan file");
    expect(view.previews).toEqual([]);
    expect(screen.getByRole("button", { name: "Choose files" })).toBeEnabled();
  });

  test("shows the text of a refused file without a retry, and takes another one", async () => {
    let answer = refused("gpx_flightplan_mismatch", "gpx_xml");
    const view = await open({ preview: () => answer });
    await choose(view);

    expect(await screen.findByRole("alert")).toHaveTextContent("The files do not match");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();

    answer = jsonResponse(makePreview());
    await choose(view);
    await screen.findByRole("region", { name: "Route" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("offers another try when the first preview failed for another reason", async () => {
    let answer = jsonResponse({ message: "x", code: "request_timeout" }, 408);
    const view = await open({ preview: () => answer });
    await choose(view);
    expect(await screen.findByRole("alert")).toHaveTextContent("Sending the request took too long");

    answer = jsonResponse(makePreview());
    await view.user.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByRole("region", { name: "Route" });
  });

  test("keeps only the failure card while the first preview is tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isHeld = false;
    const view = await open({
      preview: () =>
        isHeld
          ? new Promise<Response>(() => {})
          : jsonResponse({ message: "x", code: "request_timeout" }, 408),
    });
    await choose(view);
    await screen.findByRole("alert");
    isHeld = true;

    await view.user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: "Retrying..." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Sending the request took too long");
    expect(screen.queryByText("Reading the route...")).not.toBeInTheDocument();
  });

  test("shows a past ETD of the file without taking it over", async () => {
    await imported({
      preview: () =>
        jsonResponse(
          withoutEtd({
            file_etd_utc: "2026-12-25T08:00:00Z",
            warnings: [{ code: "etd_in_past", message: "the departure time is in the past" }],
          }),
        ),
    });

    expect(
      screen.getByText("The ETD in the file, 25 Dec 0800Z, has passed. Enter a new one."),
    ).toBeInTheDocument();
    expect(departureDate()).toHaveValue("");
    expect(etd()).toHaveValue("");
    expect(route()).toHaveTextContent("Arrivalset the ETD");
    expect(createButton()).toBeDisabled();
    expect(screen.getByText("Still missing: the departure date, the ETD.")).toBeInTheDocument();
  });

  test("says that the file has no ETD and sends the entered one once it is complete", async () => {
    const view = await imported({
      preview: (body) =>
        jsonResponse(body.etd_utc ? makePreview() : withoutEtd({ file_etd_utc: null })),
    });
    expect(screen.getByText("The file has no ETD.")).toBeInTheDocument();

    await view.user.click(screen.getByRole("button", { name: "Tomorrow" }));
    expect(view.previews).toHaveLength(1);
    await view.user.type(etd(), "11:30");

    await waitFor(() => expect(createButton()).toBeEnabled());
    expect(view.previews.at(-1)).toMatchObject({ etd_utc: "2026-12-27T11:30:00.000Z" });
  });

  test("sends the aircraft once picked and the alternate only when changed", async () => {
    const view = await imported();

    await pick(view, "Aircraft", "ZZ-TST2 · TST1");
    expect(view.previews.at(-1)).toEqual({
      flightplan_xml: SECRET,
      registration_id: OTHER_AIRCRAFT,
    });

    await pick(view, "Alternate (optional)", "None");
    expect(view.previews.at(-1)).toMatchObject({ alternate_icao: null });
    await pick(view, "Alternate (optional)", "LZD4 Delta");
    expect(view.previews.at(-1)).toMatchObject({ alternate_icao: "LZD4" });
    await pick(view, "Alternate (optional)", "LZC3 Charlie");
    expect(view.previews.at(-1)).not.toHaveProperty("alternate_icao");

    await waitFor(() => expect(createButton()).toBeEnabled());
    await view.user.click(createButton());
    await waitFor(() => expect(view.creations).toHaveLength(1));
    expect(view.creations[0]).not.toHaveProperty("alternate_icao");
  });

  test("never overwrites a typed name", async () => {
    const view = await imported();
    await view.user.clear(screen.getByLabelText("Name"));
    await view.user.type(screen.getByLabelText("Name"), "My trip");

    await pick(view, "Aircraft", "ZZ-TST2 · TST1");
    await waitFor(() => expect(createButton()).toBeEnabled());

    expect(screen.getByLabelText("Name")).toHaveValue("My trip");
    await view.user.click(createButton());
    await waitFor(() => expect(view.creations[0]).toMatchObject({ title: "My trip" }));
  });

  test("counts only the answer of the last request and aborts the earlier one", async () => {
    const releases: ((preview: RoutePreview) => void)[] = [];
    let isHeld = false;
    const view = await imported({
      preview: () =>
        isHeld
          ? new Promise<Response>((resolve) => {
              releases.push((preview) => resolve(jsonResponse(preview)));
            })
          : jsonResponse(makePreview()),
    });
    isHeld = true;

    await pick(view, "Aircraft", "ZZ-TST2 · TST1");
    expect(screen.getByRole("button", { name: "Updating times" })).toBeDisabled();
    expect(screen.getByText("The times are being updated.")).toBeInTheDocument();
    expect(route()).toHaveAttribute("aria-busy", "true");
    expect(routeTotals()).toHaveClass("opacity-50");
    expect(within(route()).getByText("Still air: wind is not included.")).not.toHaveClass(
      "opacity-50",
    );
    await pick(view, "Alternate (optional)", "None");
    await waitFor(() => expect(releases).toHaveLength(2));
    expect(view.signals[1].aborted).toBe(true);

    const distance = (value: number) =>
      makePreview({ totals: { ...makePreview().totals, distance_nm: value } });
    await act(async () => releases[1](distance(222)));
    await act(async () => releases[0](distance(111)));

    expect(route()).toHaveTextContent("222.0 NM");
    expect(route()).not.toHaveTextContent("111.0 NM");
    expect(createButton()).toBeEnabled();
  });

  test("keeps the route after a failed update, says why and tries again", async () => {
    let isFailing = false;
    const view = await imported({
      preview: () =>
        isFailing ? jsonResponse({ message: "boom" }, 502) : jsonResponse(makePreview()),
    });
    isFailing = true;

    await pick(view, "Aircraft", "ZZ-TST2 · TST1");

    expect(await screen.findByRole("alert")).toHaveTextContent("The route could not be read");
    expect(createButton()).toBeDisabled();
    expect(screen.getByText("The route could not be read. Please try again.")).toBeInTheDocument();
    expect(routeTotals()).toHaveClass("opacity-50");

    isFailing = false;
    await view.user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(createButton()).toBeEnabled());
    expect(view.previews.at(-1)).toMatchObject({ registration_id: OTHER_AIRCRAFT });
  });

  test("names missing data and keeps an alternate without data selected", async () => {
    const preview = makePreview();
    await imported({
      preview: () =>
        jsonResponse({
          ...preview,
          destination: { ...preview.destination, icao: "LZE5", reference_data: false },
          alternate: { icao: "LZF6", reference_data: false },
          warnings: [
            { code: "unknown_aerodrome", message: "destination LZE5: no aerodrome data" },
            { code: "unknown_aerodrome", message: "alternate LZF6: no aerodrome data" },
          ],
        }),
    });

    expect(screen.getAllByText(/^No data for the/)).toHaveLength(2);
    expect(
      screen.getByText(
        "LZE5 is not in the aerodrome data. Its runways, weather and daylight cannot be checked.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("LZF6 is not in the aerodrome data and cannot be checked."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Alternate (optional)" })).toHaveTextContent(
      "LZF6 (no aerodrome data)",
    );
    expect(createButton()).toBeEnabled();
  });

  test("shows every warning, with its own words for the alternate and the fallbacks", async () => {
    const preview = makePreview();
    await imported({
      preview: () =>
        jsonResponse({
          ...preview,
          legs: preview.legs.map((leg) => ({ ...leg, tas_kt: 111 })),
          alternate: { icao: "LZB2", reference_data: true },
          file_registration: "ZZ-UNK",
          file_cruise_setting: "Custom 60 %",
          aircraft: { ...preview.aircraft, source: "preferred" },
          warnings: [
            { code: "alternate_equals_destination", message: "same" },
            { code: "unmatched_registration", message: "none" },
            { code: "cruise_profile_fallback", message: "no table" },
            { code: "reference_data_not_current", message: "the aerodrome data is not current" },
          ],
        }),
    });

    for (const text of [
      "LZB2 is set for both. Choose another alternate or none.",
      "ZZ-UNK from the file is not one of your active aircraft. ZZ-TST1, your preferred one, is selected.",
      "The file says Custom 60 %. The times use the default cruise speed of the aircraft, 111 kt.",
      "The aerodrome data is not current.",
      "Your preferred aircraft.",
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(route()).not.toHaveTextContent("Alternate");
  });

  test("is not asked for offline, and says what to do", async () => {
    const view = await open();
    await picker();

    act(() => setOnline(false));

    expect(
      screen.getByText("Offline. A route can be imported once you are online again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose files" })).toBeDisabled();
    expect(view.previews).toEqual([]);
  });
});

describe("the creation", () => {
  test("sends the route once, locks the entries and opens the flight", async () => {
    let release: (() => void) | undefined;
    const view = await imported({
      create: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(accepted(makeRouteFlight()));
        }),
    });
    await view.user.type(screen.getByLabelText("Description (optional)"), " Lunch ");

    await view.user.dblClick(createButton());

    const status = await screen.findByText("Creating the briefing...");
    expect(status.closest('[role="status"]')).toHaveFocus();
    expect(createButton()).toBeDisabled();
    expect(etd()).toBeDisabled();
    await waitFor(() => expect(release).toBeDefined());
    await act(async () => release?.());

    await screen.findByRole("heading", { level: 1, name: "Alpha - Bravo" });
    expect(view.creations).toEqual([
      {
        flightplan_xml: SECRET,
        registration_id: PREFERRED,
        etd_utc: "2026-12-26T10:00:00.000Z",
        description: "Lunch",
      },
    ]);
  });

  test.each<[string, Response | null, string]>([
    [
      "full queue with a wait",
      jsonResponse({ message: "x", code: "briefing_queue_full" }, 503, { "Retry-After": "30" }),
      "The briefing queue is full, so no flight was created. Try again in 30 s.",
    ],
    [
      "full queue without a wait",
      jsonResponse({ message: "x", code: "briefing_queue_full" }, 503),
      "The briefing queue is full, so no flight was created. Try again later.",
    ],
    [
      "refused aircraft",
      refused("no_cruise_speed", "registration_id"),
      "No flight was created. No cruise speed. The route has no arrival time.",
    ],
    [
      "server without reference data",
      jsonResponse({ message: "x", code: "reference_data_missing" }, 503),
      "No flight was created. No aerodrome data. The server has no aerodrome reference data.",
    ],
    ["failed server", jsonResponse({ message: "x" }, 500), "Could not create the flight."],
    [
      "gateway",
      jsonResponse({ message: "x" }, 504),
      "The server did not answer, so the flight may have been created. Check your flights",
    ],
    [
      "lost answer",
      null,
      "The server did not answer, so the flight may have been created. Check your flights",
    ],
  ])("says what a %s means, keeps the entries and repeats nothing", async (_name, answer, text) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({
      create: () => answer ?? Promise.reject(new TypeError("Failed to fetch")),
    });

    await view.user.click(createButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(text);
    await waitFor(() => expect(alert).toHaveFocus());
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(view.creations).toHaveLength(1);
    expect(etd()).toHaveValue("10:00");
    expect(route()).toBeInTheDocument();
  });

  test("sends nothing later when pressed offline", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported();
    // the app has not heard of it yet
    setOnline(false, { notify: false });

    await view.user.click(createButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The app is offline, so no flight was created.",
    );
    act(() => setOnline(true));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(view.creations).toEqual([]);
  });

  test("says a late failure as a toast", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let release: (() => void) | undefined;
    const view = await imported({
      create: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(jsonResponse({ message: "x" }, 502));
        }),
    });
    await view.user.click(createButton());
    await waitFor(() => expect(release).toBeDefined());
    await act(() => view.appRouter.navigate({ to: "/" }));
    await screen.findByRole("heading", { level: 1, name: "Flights" });

    await act(async () => release?.());

    expect(
      await screen.findByText(/the flight may have been created. Check your flights/),
    ).toBeInTheDocument();
  });

  test("says so elsewhere once a flight left behind has started", async () => {
    let release: (() => void) | undefined;
    const view = await imported({
      create: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(accepted(makeRouteFlight()));
        }),
    });
    await view.user.click(createButton());
    await waitFor(() => expect(release).toBeDefined());
    await act(() => view.appRouter.navigate({ to: "/" }));

    await act(async () => release?.());

    expect(await screen.findByText("Weather check started for Alpha - Bravo.")).toBeInTheDocument();
  });

  test("closes off a title from right to left in the notice of the start", async () => {
    let release: (() => void) | undefined;
    const view = await imported({
      create: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(accepted(makeRouteFlight({ title: "\u05D0\u05D1" })));
        }),
    });
    await view.user.click(createButton());
    await waitFor(() => expect(release).toBeDefined());
    await act(() => view.appRouter.navigate({ to: "/" }));

    await act(async () => release?.());

    expect(
      await screen.findByText("Weather check started for \u2068\u05D0\u05D1\u2069."),
    ).toBeInTheDocument();
  });

  test("leaves nothing of the route for another user", async () => {
    let release: (() => void) | undefined;
    const view = await imported({
      create: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(jsonResponse({ message: "x" }, 502));
        }),
    });
    await view.user.click(createButton());
    await waitFor(() => expect(release).toBeDefined());

    view.server.me = { ...ME, user_id: "00000000-0000-4000-8000-000000000002" };
    await act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));
    await screen.findByText(/You are now signed in as/);
    await act(async () => release?.());

    expect(screen.queryByRole("region", { name: "Route" })).not.toBeInTheDocument();
    expect(screen.queryByText(/route\.flightplan/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/may have been created/)).not.toBeInTheDocument();
  });
});

function withoutTimes(overrides?: Partial<RoutePreview>): RoutePreview {
  const preview = makePreview();
  return {
    ...preview,
    totals: { ...preview.totals, ete_min: null, eta_utc: null, alternate_eta_utc: null },
    ...overrides,
  };
}

const pastEtd: Partial<RoutePreview> = {
  warnings: [{ code: "etd_in_past", message: "past" }],
};
const path = (view: View) => view.appRouter.state.location.pathname;
const startedNotice = () => screen.queryByText("Weather check started for Alpha - Bravo.");

// the flight page as a chunk which is slow or missing
function loadPage(wait: () => Promise<void>) {
  const load = flightPage.loadFlightPage;
  vi.spyOn(flightPage, "loadFlightPage").mockImplementation(async () => {
    await wait();
    return load();
  });
}

function gate() {
  let open = () => {};
  const closed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { closed, open: () => open() };
}

describe("the way to the started flight", () => {
  test("stays pending while the page loads, so that a second tap sends nothing", async () => {
    const page = gate();
    loadPage(() => page.closed);
    const view = await imported();

    await view.user.click(createButton());
    await waitFor(() => expect(view.creations).toHaveLength(1));
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(createButton()).toBeDisabled();
    expect(screen.getByText("Creating the briefing...")).toBeInTheDocument();
    await view.user.click(createButton());
    expect(view.creations).toHaveLength(1);

    await act(async () => page.open());
    await screen.findByRole("heading", { level: 1, name: "Alpha - Bravo" });
    expect(path(view)).toBe(`/flights/${ROUTE_FLIGHT_ID}`);
    expect(startedNotice()).not.toBeInTheDocument();
  });

  test("names the started flight when its page cannot be loaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    loadPage(() => Promise.reject(new Error("chunk gone")));
    const view = await imported();

    await view.user.click(createButton());

    expect(await screen.findByText("Weather check started for Alpha - Bravo.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open flight" })).toHaveAttribute(
      "href",
      `/flights/${ROUTE_FLIGHT_ID}`,
    );
    expect(path(view)).toBe("/new-route");
    expect(createButton()).toBeEnabled();
  });

  test("does not pull back a pilot who left while the page was loading", async () => {
    const page = gate();
    loadPage(() => page.closed);
    const view = await imported();
    await view.user.click(createButton());
    await waitFor(() => expect(view.creations).toHaveLength(1));

    await act(() => view.appRouter.navigate({ to: "/" }));
    await act(async () => page.open());

    expect(await screen.findByText("Weather check started for Alpha - Bravo.")).toBeInTheDocument();
    expect(path(view)).toBe("/");
  });

  test("is still pending after leaving and coming back", async () => {
    const view = await imported({ create: () => new Promise<Response>(() => {}) });
    await view.user.click(createButton());

    await act(() => view.appRouter.navigate({ to: "/" }));
    await screen.findByRole("heading", { level: 1, name: "Flights" });
    await act(() => view.appRouter.navigate({ to: "/new-route" }));

    expect(await screen.findByText("Creating the briefing...")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose files" })).toBeDisabled();
  });

  test("keeps the notice of a failed quick check next to the one of a started route", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let release: (() => void) | undefined;
    const view = await imported({
      create: (body) =>
        "target_aerodrome" in body
          ? jsonResponse({ message: "x" }, 500)
          : new Promise<Response>((resolve) => {
              release = () => resolve(accepted(makeRouteFlight()));
            }),
    });
    await view.user.click(createButton());
    await waitFor(() => expect(release).toBeDefined());
    await act(() => view.appRouter.navigate({ to: "/" }));
    await act(async () => release?.());

    await act(async () =>
      startQuickCheckSubmit({
        targetAerodrome: "LZA1",
        etdUtc: "2026-12-26T10:00:00Z",
        etdBeforeMin: 15,
        etdAfterMin: 60,
        registrationId: null,
        queryClient: view.queryClient,
      }),
    );

    expect(await screen.findByText(/Could not start the quick check/)).toBeInTheDocument();
    expect(startedNotice()).toBeInTheDocument();
  });
});

describe("the entries which the route depends on", () => {
  test("clears an ETD of the file which passed meanwhile and marks it", async () => {
    const view = await imported({
      preview: (body) =>
        jsonResponse("alternate_icao" in body ? withoutEtd(pastEtd) : makePreview()),
    });
    expect(etd()).toHaveValue("10:00");

    await pick(view, "Alternate (optional)", "None");

    await waitFor(() => expect(etd()).toHaveValue(""));
    expect(departureDate()).toHaveValue("");
    expect(etd()).toHaveAttribute("aria-invalid", "true");
    expect(departureDate()).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText(/^The ETD in the file, .+, has passed\. Enter a new one\.$/),
    ).toBeInTheDocument();
    expect(createButton()).toBeDisabled();
    expect(screen.getByText("Still missing: the departure date, the ETD.")).toBeInTheDocument();
  });

  test("takes a typed ETD which has passed and says what that means", async () => {
    const view = await imported({
      preview: (body) => jsonResponse("etd_utc" in body ? withoutEtd(pastEtd) : makePreview()),
    });

    fireEvent.change(etd(), { target: { value: "08:00" } });

    expect(
      await screen.findByText(/^This ETD is in the past, so the preview has no arrival times\./),
    ).toBeInTheDocument();
    expect(route()).not.toHaveTextContent("set the ETD");
    expect(etd()).toHaveValue("08:00");
    expect(createButton()).toBeEnabled();
    expect(view.previews).toHaveLength(2);
  });

  test.each<[string, string, string, (view: View) => Promise<void>]>([
    [
      "aircraft",
      "registration_id",
      "inactive_registration",
      (view) => pick(view, "Aircraft", /ZZ-TST2/),
    ],
    [
      "ETD",
      "etd_utc",
      "etd_out_of_range",
      async () => {
        fireEvent.change(etd(), { target: { value: "11:00" } });
      },
    ],
  ])("reads other files without a kept %s which is refused", async (entry, field, code, keep) => {
    let isRefusing = false;
    const view = await imported({
      preview: (body) =>
        isRefusing && field in body ? refused(code, field) : jsonResponse(makePreview()),
    });
    await keep(view);
    await waitFor(() => expect(view.previews).toHaveLength(2));
    isRefusing = true;

    await choose(view, [plan("other")]);

    await screen.findByRole("region", { name: "Route" });
    expect(view.previews.at(-2)).toHaveProperty(field);
    expect(view.previews.at(-1)).toEqual({ flightplan_xml: "other" });
    expect(screen.getByText(new RegExp(`without your earlier ${entry} \\(`))).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(createButton()).toBeEnabled();
  });

  test("leaves the choice to the server after an aircraft which is gone", async () => {
    const view = await imported({
      preview: (body) =>
        body.registration_id === OTHER_AIRCRAFT
          ? jsonResponse({ message: "x", code: "registration_not_found" }, 404)
          : jsonResponse(makePreview()),
    });

    await pick(view, "Aircraft", /ZZ-TST2/);
    await screen.findByText(/The aircraft no longer exists\. Choose another one/);
    await view.user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(view.previews).toHaveLength(3));
    expect(view.previews[2]).not.toHaveProperty("registration_id");
    expect(screen.getByRole("combobox", { name: "Aircraft" })).toHaveTextContent("ZZ-TST1");
  });

  test("blocks an aircraft without a cruise speed, as the server would", async () => {
    await imported({ preview: () => jsonResponse(withoutTimes()) });

    expect(createButton()).toBeDisabled();
    expect(screen.getByText(/^The aircraft has no usable cruise speed\./)).toBeInTheDocument();
    const aircraft = screen.getByRole("combobox", { name: "Aircraft" });
    expect(aircraft).toHaveAttribute("aria-invalid", "true");
    expect(aircraft).toHaveAccessibleDescription(/This aircraft has no usable cruise speed/);
    expect(route()).toHaveTextContent("No times: the aircraft has no usable cruise speed.");
  });

  test.each<[string, Server["aircraft"], string]>([
    ["none is chosen", [registration(PREFERRED, "ZZ-TST1")], "No times: no aircraft is chosen."],
    ["there is none", [], "No times: you have no active aircraft."],
  ])("does not blame a cruise speed when %s", async (_case, aircraft, text) => {
    await imported({
      aircraft,
      preview: () => jsonResponse(withoutTimes({ aircraft: undefined })),
    });

    await waitFor(() => expect(route()).toHaveTextContent(text));
    expect(route()).not.toHaveTextContent("cruise speed");
    expect(screen.queryByRole("link", { name: "Add one in Aircraft & Profiles" }) !== null).toBe(
      aircraft.length === 0,
    );
  });

  test("says that a name is built from the ends", async () => {
    await imported({ preview: () => jsonResponse(makePreview({ name_from_file: false })) });

    expect(screen.getByText("Built from departure and destination.")).toBeInTheDocument();
  });
});

describe("leaving and failing", () => {
  test.each<[string, (view: View) => Promise<unknown>]>([
    ["leaving the page", (view) => act(() => view.appRouter.navigate({ to: "/" }))],
    [
      "a user switch",
      async (view) => {
        const input = await picker();
        view.server.me = { ...ME, user_id: "00000000-0000-4000-8000-000000000002" };
        await act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));
        await waitFor(() => expect(input).not.toBeInTheDocument());
      },
    ],
  ])("sends nothing of files still being read after %s", async (_case, leave) => {
    const read = gate();
    const file = plan();
    const text = vi.fn(async () => {
      await read.closed;
      return SECRET;
    });
    file.text = text;
    const view = await open();
    await choose(view, [file]);
    await waitFor(() => expect(text).toHaveBeenCalled());

    await leave(view);
    await act(async () => read.open());
    await act(() => vi.advanceTimersByTimeAsync(1_000));

    expect(view.previews).toEqual([]);
  });

  test("keeps an unknown result while the flight is named anew, not for another ETD", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({ create: () => jsonResponse({ message: "x" }, 504) });
    await view.user.click(createButton());
    await screen.findByText(/the flight may have been created/);

    await view.user.type(screen.getByLabelText("Name"), " two");
    await view.user.type(screen.getByLabelText("Description (optional)"), "Lunch");

    expect(screen.getByText(/the flight may have been created/)).toBeInTheDocument();
    fireEvent.change(etd(), { target: { value: "11:00" } });
    expect(screen.queryByText(/the flight may have been created/)).not.toBeInTheDocument();
  });

  test("says that the session ended during the import", async () => {
    const view = await open({ preview: () => jsonResponse({ message: "x" }, 401) });

    await choose(view);

    expect(await screen.findByText("Sign in again to import a route.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose files" })).toBeDisabled();
  });
});

describe("a flight page which never comes", () => {
  test("is waited for 10 s, then named and no longer opened", async () => {
    const page = gate();
    loadPage(() => page.closed);
    const view = await imported();
    await view.user.click(createButton());
    await waitFor(() => expect(view.creations).toHaveLength(1));

    await act(() => vi.advanceTimersByTimeAsync(8_000));
    expect(createButton()).toBeDisabled();
    expect(startedNotice()).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2_500));

    expect(startedNotice()).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
    await act(async () => page.open());
    expect(path(view)).toBe("/new-route");
  });

  test("is not waited for once no page is left to open it", async () => {
    loadPage(() => new Promise<void>(() => {}));
    const view = await imported();
    await view.user.click(createButton());
    await waitFor(() => expect(view.creations).toHaveLength(1));

    await act(() => view.appRouter.navigate({ to: "/" }));

    expect(await screen.findByText("Weather check started for Alpha - Bravo.")).toBeInTheDocument();
  });
});

describe("an ETD which passes while the page is open", () => {
  test("of the file is marked and blocks the creation", async () => {
    const view = await imported();
    expect(createButton()).toBeEnabled();

    await act(() => vi.advanceTimersByTimeAsync(46 * 60_000));

    expect(
      screen.getAllByText(/^The ETD in the file, .+, has passed\. Enter a new one\.$/),
    ).toHaveLength(2);
    expect(etd()).toHaveValue("10:00");
    expect(etd()).toHaveAttribute("aria-invalid", "true");
    expect(createButton()).toBeDisabled();
    expect(view.previews).toHaveLength(1);
  });

  test("of the pilot is noted and still sent", async () => {
    await imported();
    fireEvent.change(etd(), { target: { value: "09:30" } });
    await waitFor(() => expect(createButton()).toBeEnabled());

    await act(() => vi.advanceTimersByTimeAsync(16 * 60_000));

    expect(screen.getByText(/^This ETD is in the past\./)).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
  });
});

describe("a device clock which is hours away", () => {
  async function importedWithDevice(deviceTime: string) {
    vi.setSystemTime(new Date(deviceTime));
    const view = await open();
    serveServerTime(NOW.toISOString());
    await choose(view);
    await screen.findByRole("region", { name: "Route" });
    return view;
  }

  test("ahead still takes the ETD of the file and offers the server's day", async () => {
    await importedWithDevice("2026-12-27T00:15:00Z");

    expect(screen.queryByText(/has passed/)).toBeNull();
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    expect(createButton()).toBeEnabled();
  });

  test("behind notes a typed ETD which has passed", async () => {
    await importedWithDevice("2026-12-26T04:15:00Z");
    fireEvent.change(etd(), { target: { value: "09:00" } });

    expect(await screen.findByText(/^This ETD is in the past\./)).toBeInTheDocument();
  });
});

describe("a refused update", () => {
  test.each<[string, string, string]>([
    ["inactive_registration", "registration_id", "Choose another aircraft."],
    ["etd_out_of_range", "etd_utc", "Enter a departure date near today."],
    ["departure_window_ended", "etd_utc", "Enter a later departure date and ETD."],
    ["invalid_aerodrome_icao", "alternate_icao", "Choose another alternate or none."],
  ])("for %s offers no other try and names the entry to change", async (code, field, advice) => {
    const view = await imported({
      preview: (body) =>
        "alternate_icao" in body ? refused(code, field) : jsonResponse(makePreview()),
    });

    await pick(view, "Alternate (optional)", "None");
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());

    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(createButton().parentElement?.nextElementSibling).toHaveTextContent(advice);
  });

  test("says what failed next to the button, with the other try there", async () => {
    let isFailing = false;
    const view = await imported({
      preview: () =>
        isFailing ? jsonResponse({ message: "x" }, 500) : jsonResponse(makePreview()),
    });
    isFailing = true;

    await pick(view, "Alternate (optional)", "None");
    const retry = await screen.findByRole("button", { name: "Try again" });

    const below = createButton().parentElement?.nextElementSibling as HTMLElement;
    expect(below).toContainElement(retry);
    expect(below).toHaveTextContent("The route could not be read. Please try again.");
    isFailing = false;
    await view.user.click(retry);
    await waitFor(() => expect(createButton()).toBeEnabled());
  });

  test.each([
    ["registration_not_found", "The aircraft no longer exists"],
    ["aerodrome_not_found", "The aerodrome is no longer listed"],
  ])("gives the title of %s for a dropped entry", async (code, title) => {
    const field = code === "registration_not_found" ? "registration_id" : "alternate_icao";
    let isRefusing = false;
    const view = await imported({
      preview: (body) =>
        isRefusing && field in body
          ? jsonResponse({ message: "x", code }, 404)
          : jsonResponse(makePreview()),
    });
    if (field === "registration_id") {
      await pick(view, "Aircraft", /ZZ-TST2/);
      await waitFor(() => expect(view.previews).toHaveLength(2));
      isRefusing = true;
      await choose(view, [plan("other")]);
      await screen.findByRole("region", { name: "Route" });
      expect(screen.getByText(new RegExp(`\\(${title}\\)`))).toBeInTheDocument();
    } else {
      // an alternate is not kept for other files, so only its title can be asked for here
      isRefusing = true;
      await pick(view, "Alternate (optional)", "None");
      expect(await screen.findByRole("alert")).toHaveTextContent(title);
    }
  });

  test("says nothing of a dropped entry without a preview", async () => {
    let isRefusing = false;
    const view = await imported({
      preview: (body) => {
        if (!isRefusing) return jsonResponse(makePreview());
        return "registration_id" in body
          ? refused("inactive_registration", "registration_id")
          : jsonResponse({ message: "x" }, 500);
      },
    });
    await pick(view, "Aircraft", /ZZ-TST2/);
    await waitFor(() => expect(view.previews).toHaveLength(2));
    isRefusing = true;

    await choose(view, [plan("other")]);
    await screen.findByRole("alert");

    expect(screen.queryByText(/without your earlier/)).not.toBeInTheDocument();
  });
});

const readsOf = (view: View, path: string) => view.reads.filter((read) => read === path).length;
const tryAgain = () => screen.queryByRole("button", { name: "Try again" });
const local = { ...ME, settings: { ...ME.settings, time_display: "local" as const } };
const describedBy = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

describe("another try", () => {
  test.each<[number, string | undefined]>([
    [401, undefined],
    [403, "account_not_allowed"],
    [413, undefined],
    [503, "reference_data_missing"],
    [422, undefined],
  ])("is not offered after %s %s, with or without a preview", async (status, code) => {
    let isFailing = true;
    const answer = () => jsonResponse({ message: "x", ...(code ? { code } : {}) }, status);
    const view = await open({
      preview: () => (isFailing ? answer() : jsonResponse(makePreview())),
    });
    await choose(view);
    const alerts = await screen.findAllByRole("alert");
    expect(tryAgain()).not.toBeInTheDocument();
    for (const alert of alerts) {
      expect(alert).not.toHaveTextContent(/try again/i);
    }
    if (status === 401 || code === "account_not_allowed") {
      return;
    }

    isFailing = false;
    await choose(view, [plan("good")]);
    await screen.findByRole("region", { name: "Route" });
    isFailing = true;
    await pick(view, "Alternate (optional)", "None");
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(tryAgain()).not.toBeInTheDocument();
  });

  test.each<[string, number, string, string]>([
    ["inactive_registration", 422, "registration_id", "/api/aircraft/registrations"],
    ["aerodrome_not_found", 409, "alternate_icao", "/api/aerodromes"],
  ])("reads the list again after %s", async (code, status, field, path) => {
    const view = await imported({
      preview: (body) => {
        if (!("alternate_icao" in body)) return jsonResponse(makePreview());
        return status === 422 ? refused(code, field) : jsonResponse({ message: "x", code }, status);
      },
    });
    await waitFor(() => expect(readsOf(view, path)).toBe(1));

    await pick(view, "Alternate (optional)", "None");

    await waitFor(() => expect(readsOf(view, path)).toBe(2));
    expect(tryAgain()).not.toBeInTheDocument();
  });

  test("reads the aircraft again after a creation refused for an inactive one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({
      create: () => refused("inactive_registration", "registration_id"),
    });
    await waitFor(() => expect(readsOf(view, "/api/aircraft/registrations")).toBe(1));
    view.server.aircraft = [registration(OTHER_AIRCRAFT, "ZZ-TST2")];

    await view.user.click(createButton());

    await waitFor(() => expect(readsOf(view, "/api/aircraft/registrations")).toBe(2));
    await waitFor(() => expect(createButton()).toBeDisabled());
    expect(screen.getByText("Still missing: the aircraft.")).toBeInTheDocument();
  });

  test("shows a passed ETD of the file in local time", async () => {
    await imported({ me: local, preview: () => jsonResponse(withoutEtd(pastEtd)) });

    expect(screen.getAllByText(/has passed/)[0]).toHaveTextContent("1000Z (1100 LT)");
  });
});

describe("what the controls say", () => {
  test("is busy only while updating, not after a failure", async () => {
    let release: (() => void) | undefined;
    const view = await imported({
      preview: (body) =>
        "alternate_icao" in body
          ? new Promise<Response>((resolve) => {
              release = () => resolve(jsonResponse({ message: "x" }, 500));
            })
          : jsonResponse(makePreview()),
    });

    await pick(view, "Alternate (optional)", "None");
    expect(route()).toHaveAttribute("aria-busy", "true");
    await act(async () => release?.());

    await screen.findByRole("alert");
    expect(route()).toHaveAttribute("aria-busy", "false");
    expect(routeTotals()).toHaveClass("opacity-50");
  });

  test("is tied to them as a description", async () => {
    await imported({ preview: () => jsonResponse(withoutEtd(pastEtd)) });

    expect(describedBy(departureDate())).toContain("has passed. Enter a new one.");
    expect(describedBy(etd())).toContain("has passed. Enter a new one.");
    expect(describedBy(createButton())).toContain("Still missing: the departure date, the ETD.");
    expect(describedBy(screen.getByLabelText("Name"))).toContain("From the .gpx file.");
    expect(describedBy(screen.getByRole("combobox", { name: "Aircraft" }))).toBe("From the file.");
  });

  test("names a name and a description over their limits as errors", async () => {
    await imported();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "n".repeat(81) } });
    fireEvent.change(screen.getByLabelText("Description (optional)"), {
      target: { value: "d".repeat(501) },
    });

    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "81 of 80 characters. Shorten it.",
      "501 of 500 characters. Shorten it.",
    ]);
    expect(describedBy(screen.getByLabelText("Name"))).toContain("81 of 80");
    expect(createButton()).toBeDisabled();
    expect(describedBy(createButton())).toBe("Shorten the name or the description.");
  });
});

describe("other files", () => {
  test.each<[string, () => File]>([
    ["of another kind", () => new File(["x"], "route.txt")],
    [
      "which cannot be read",
      () => {
        const file = plan();
        file.text = () => Promise.reject(new Error("gone"));
        return file;
      },
    ],
  ])("%s leave the loaded route", async (_case, make) => {
    const view = await imported();
    const input = await picker();
    input.removeAttribute("accept");

    await view.user.upload(input, make());

    expect(await screen.findByRole("alert")).toHaveTextContent(/route|read/i);
    expect(route()).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
    expect(view.previews).toHaveLength(1);
  });

  test("leave the focus on the page after the first read", async () => {
    await open();
    const button = await screen.findByRole("button", { name: "Choose files" });
    button.focus();
    // as the file dialog does, which leaves the focus on the button
    fireEvent.change(await picker(), { target: { files: [plan()] } });
    await screen.findByRole("region", { name: "Route" });

    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });
});

describe("what a failure says", () => {
  test("of a dropped connection during the preview", async () => {
    await open({ preview: () => Promise.reject(new TypeError("Failed to fetch")) }).then(choose);

    expect(await screen.findByRole("alert")).toHaveTextContent("The connection dropped");
    expect(screen.getByRole("alert")).not.toHaveTextContent("Please try again.");
  });

  test("of an aircraft which is gone, once", async () => {
    const view = await imported({
      preview: (body) =>
        "alternate_icao" in body
          ? jsonResponse({ message: "x", code: "registration_not_found" }, 404)
          : jsonResponse(makePreview()),
    });

    await pick(view, "Alternate (optional)", "None");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent?.match(/no longer exists/g)).toHaveLength(1);
    expect(tryAgain()).toBeInTheDocument();
  });

  test("of the lists which cannot be read", async () => {
    const view = await imported({ isListBroken: true });

    expect(
      await screen.findByText("Could not load the aircraft registrations. Please try again."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Could not load the aerodromes. Please try again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Aircraft" })).toHaveTextContent("ZZ-TST1");
    expect(view.previews).toHaveLength(1);
  });

  test("of several messages", async () => {
    await open({
      preview: () =>
        jsonResponse(
          {
            message: "no",
            messages: ["missing_level", "missing_coordinates"].map((code) => ({
              severity: "error",
              code,
              field: "flightplan_xml",
              message: "of the backend",
            })),
          },
          422,
        ),
    }).then(choose);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Set a level for every leg");
    expect(alert).toHaveTextContent("Set the point without a position");
  });

  test("of a past ETD follows the entry after a failed update", async () => {
    await imported({
      preview: (body) => {
        if (!("etd_utc" in body)) return jsonResponse(makePreview());
        return String(body.etd_utc).includes("T08")
          ? jsonResponse(withoutEtd(pastEtd))
          : jsonResponse({ message: "x" }, 500);
      },
    });
    fireEvent.change(etd(), { target: { value: "08:00" } });
    await screen.findByText(/^This ETD is in the past/);

    fireEvent.change(etd(), { target: { value: "11:00" } });
    await screen.findByRole("alert");

    expect(screen.queryByText(/^This ETD is in the past/)).not.toBeInTheDocument();
  });

  test("of a date which cannot be parsed", async () => {
    await imported();

    fireEvent.change(departureDate(), { target: { value: "20261-12-26" } });

    expect(createButton()).toBeDisabled();
    expect(screen.getByText("Still missing: a valid departure date.")).toBeInTheDocument();
  });

  test("reads the aircraft again when the preview names one which the list lacks", async () => {
    const view = await imported({ aircraft: [registration(OTHER_AIRCRAFT, "ZZ-TST2")] });

    await waitFor(() => expect(readsOf(view, "/api/aircraft/registrations")).toBe(2));
    expect(createButton()).toBeDisabled();
  });
});

describe("a creation which does not come through", () => {
  test.each<[string, () => unknown, string]>([
    ["times out", () => vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS), "timed out"],
    [
      "loses its connection",
      () => window.dispatchEvent(new Event("offline")),
      "Connection dropped",
    ],
  ])("because it %s", async (_case, fail, text) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({ create: () => new Promise<Response>(() => {}) });
    await view.user.click(createButton());
    await waitFor(() => expect(view.creations).toHaveLength(1));

    await act(async () => {
      await fail();
    });

    expect(await screen.findByText(new RegExp(text))).toHaveTextContent("may");
  });

  test("is dropped by a sign-out", async () => {
    const view = await imported({ create: () => new Promise<Response>(() => {}) });
    await view.user.click(createButton());
    await waitFor(() => expect(view.creations).toHaveLength(1));

    await view.user.click(screen.getAllByRole("button", { name: "Sign out" })[0]);

    await waitFor(() => expect(routeSubmit.getState().status).toBe("idle"));
  });

  test("says nothing on the page of a refused account", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let release: (() => void) | undefined;
    const view = await imported({
      create: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(jsonResponse({ message: "x" }, 500));
        }),
    });
    await view.user.click(createButton());
    await waitFor(() => expect(release).toBeDefined());
    view.server.isRefused = true;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Route" })).not.toBeInTheDocument(),
    );

    await act(async () => release?.());

    expect(screen.queryByText(/Could not create the flight/)).not.toBeInTheDocument();
  });
});

describe("after signing in again", () => {
  test.each([["without"], ["with"]])("offers another try %s a preview", async (kind) => {
    let isFailing = kind === "without";
    const view = await open({
      preview: () =>
        isFailing ? jsonResponse({ message: "x" }, 401) : jsonResponse(makePreview()),
    });
    await choose(view);
    if (kind === "with") {
      await screen.findByRole("region", { name: "Route" });
      isFailing = true;
      view.server.isSignedOut = true;
      await pick(view, "Alternate (optional)", "None");
    } else {
      view.server.isSignedOut = true;
    }
    await waitFor(() => expect(view.previews).toHaveLength(kind === "with" ? 2 : 1));
    await screen.findAllByText(/Sign in again/);
    expect(tryAgain()).not.toBeInTheDocument();

    isFailing = false;
    view.server.isSignedOut = false;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));

    await waitFor(() => expect(tryAgain()).toBeInTheDocument());
    expect(screen.queryByText(/Sign in again|session expired/i)).not.toBeInTheDocument();
    await view.user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(createButton()).toBeEnabled());
  });

  test("a refused creation does not go on asking to sign in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({ create: () => jsonResponse({ message: "x" }, 401) });
    view.server.isSignedOut = true;

    await view.user.click(createButton());
    expect(await screen.findByText("Sign in again to create the briefing.")).toBeInTheDocument();
    view.server.isSignedOut = false;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));

    await waitFor(() => expect(createButton()).toBeEnabled());
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No flight was created, as your session had expired.",
    );
    expect(screen.queryByText(/Sign in again/)).not.toBeInTheDocument();
  });
});

describe("an inactive aircraft", () => {
  const isPicked = (body: Record<string, unknown>) => body.registration_id === OTHER_AIRCRAFT;

  test("is not sent again after a refused preview, and another try helps", async () => {
    const view = await imported({
      preview: (body) =>
        isPicked(body)
          ? refused("inactive_registration", "registration_id")
          : jsonResponse(makePreview()),
    });

    await pick(view, "Aircraft", /ZZ-TST2/);
    expect(await screen.findByRole("alert")).toHaveTextContent(/inactive|not active/i);
    await view.user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(view.previews).toHaveLength(3));
    expect(view.previews[2]).not.toHaveProperty("registration_id");
  });

  test.each<[string, () => Response]>([
    ["inactive", () => refused("inactive_registration", "registration_id")],
    ["gone", () => jsonResponse({ message: "x", code: "registration_not_found" }, 404)],
  ])("is not sent again after a creation refused as %s", async (_case, create) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({ create });
    await pick(view, "Aircraft", /ZZ-TST2/);
    await waitFor(() => expect(createButton()).toBeEnabled());

    await view.user.click(createButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("No flight was created.");
    await pick(view, "Alternate (optional)", "None");

    await waitFor(() => expect(view.previews).toHaveLength(3));
    expect(view.previews[2]).not.toHaveProperty("registration_id");
  });

  test("is not offered again when the list cannot be read anew", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({
      create: () => refused("inactive_registration", "registration_id"),
    });
    view.server.isListBroken = true;

    await view.user.click(createButton());
    await waitFor(() => expect(readsOf(view, "/api/aircraft/registrations")).toBe(2));

    expect(await screen.findByText("Still missing: the aircraft.")).toBeInTheDocument();
    expect(createButton()).toBeDisabled();
    expect(view.creations).toHaveLength(1);
  });

  test("is offered again once a preview names it and the list has it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({
      create: () => refused("inactive_registration", "registration_id"),
    });
    const listed = view.server.aircraft;
    view.server.aircraft = listed.map((item) => ({ ...item, active: false }));
    await view.user.click(createButton());
    await screen.findByText("Still missing: the aircraft.");
    await waitFor(() => expect(readsOf(view, "/api/aircraft/registrations")).toBe(2));

    view.server.aircraft = listed;
    await pick(view, "Alternate (optional)", "None");

    await waitFor(() => expect(createButton()).toBeEnabled());
    expect(readsOf(view, "/api/aircraft/registrations")).toBe(3);
  });
});

describe("while files are read", () => {
  test("says so at the button", async () => {
    const view = await imported();
    const file = plan();
    file.text = () => new Promise<string>(() => {});

    await choose(view, [file]);

    expect(screen.getByText("The files are being read.")).toBeInTheDocument();
    expect(screen.queryByText("The times are being updated.")).not.toBeInTheDocument();
  });
});

describe("an arrival on another day", () => {
  test("carries its date in the preview", async () => {
    const preview = makePreview();
    const totals = { ...preview.totals, eta_utc: "2026-12-27T00:20:00Z" };
    await imported({ preview: () => jsonResponse({ ...preview, totals }) });

    expect(routeTotals()).toHaveTextContent("27 Dec 0020Z");
  });
});

const aircraftBox = () => screen.getByRole("combobox", { name: "Aircraft" });
const reason = () => document.getElementById("route-blocked");
const failOnAlternate = (body: Record<string, unknown>) =>
  "alternate_icao" in body ? jsonResponse({ message: "x" }, 500) : jsonResponse(makePreview());
// a file whose read ends only when told to
function slowFile() {
  let fail = () => {};
  const file = plan();
  file.text = () =>
    new Promise<string>((_, reject) => {
      fail = () => reject(new Error("gone"));
    });
  return { file, fail: () => fail() };
}

describe("after a refused pick", () => {
  test("no aircraft is selected, so that the previewed one can be picked too", async () => {
    const view = await imported({
      preview: (body) =>
        body.registration_id === OTHER_AIRCRAFT
          ? refused("inactive_registration", "registration_id")
          : jsonResponse(makePreview()),
    });

    await pick(view, "Aircraft", /ZZ-TST2/);
    await screen.findByRole("alert");

    expect(aircraftBox()).toHaveTextContent("Choose an aircraft");
    expect(describedBy(aircraftBox())).toBe("");
    expect(tryAgain()).toBeInTheDocument();
    await pick(view, "Aircraft", /ZZ-TST1/);
    await waitFor(() => expect(view.previews).toHaveLength(3));
    expect(view.previews[2]).toHaveProperty("registration_id", PREFERRED);
  });

  test("every refused aircraft stays away while the list cannot be read anew", async () => {
    const third = "00000000-0000-4000-8000-0000000000c3";
    const view = await imported({
      aircraft: [
        registration(PREFERRED, "ZZ-TST1"),
        registration(OTHER_AIRCRAFT, "ZZ-TST2"),
        registration(third, "ZZ-TST3"),
      ],
      preview: (body) =>
        body.registration_id
          ? refused("inactive_registration", "registration_id")
          : jsonResponse(makePreview()),
    });
    view.server.isListBroken = true;

    await pick(view, "Aircraft", /ZZ-TST2/);
    await screen.findByText("Could not update the aircraft registrations.");
    await pick(view, "Aircraft", /ZZ-TST3/);
    await waitFor(() => expect(view.previews).toHaveLength(3));
    await screen.findByRole("button", { name: "Try again" });
    await view.user.click(aircraftBox());

    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining("ZZ-TST1"),
    ]);
  });
});

describe("the failure at the button", () => {
  async function failed() {
    const view = await imported({ preview: failOnAlternate });
    await pick(view, "Alternate (optional)", "None");
    await waitFor(() => expect(reason()).toHaveAttribute("role", "alert"));
    expect(reason()).toHaveClass("text-destructive");
    return view;
  }

  test("is a quiet hint while files are read", async () => {
    const view = await failed();

    await choose(view, [slowFile().file]);

    expect(reason()).toHaveTextContent("The files are being read.");
    expect(reason()).not.toHaveAttribute("role");
    expect(reason()).not.toHaveClass("text-destructive");
  });

  test("is said anew after coming back online", async () => {
    await failed();
    act(() => setOnline(false));
    const quiet = reason();
    expect(quiet).not.toHaveAttribute("role");

    act(() => setOnline(true));

    expect(reason()).toHaveAttribute("role", "alert");
    expect(reason()).not.toBe(quiet);
  });

  test("is said anew after signing in again", async () => {
    const view = await failed();
    view.server.isSignedOut = true;
    view.server.preview = () => jsonResponse({ message: "x" }, 401);
    await view.user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Sign in again to create the briefing.");
    const quiet = reason();
    expect(quiet).not.toHaveAttribute("role");

    view.server.isSignedOut = false;
    await act(() => view.queryClient.refetchQueries({ queryKey: ["me"] }));

    await waitFor(() => expect(reason()).toHaveAttribute("role", "alert"));
    expect(reason()).not.toBe(quiet);
  });
});

describe("a preview which was never sent", () => {
  test.each([["without"], ["with"]])(
    "says to try again once online, %s a preview",
    async (kind) => {
      const view = kind === "with" ? await imported() : await open();
      await picker();
      setOnline(false, { notify: false });
      if (kind === "with") {
        await pick(view, "Alternate (optional)", "None");
      } else {
        await choose(view);
      }
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(view.previews).toHaveLength(kind === "with" ? 1 : 0);

      act(() => setOnline(false));
      act(() => setOnline(true));

      expect(await screen.findByText(/You are online again\. Try again\./)).toBeInTheDocument();
      expect(tryAgain()).toBeInTheDocument();
    },
  );
});

describe("the problem of a refused pick of files", () => {
  async function withProblem() {
    const view = await imported();
    const { file, fail } = slowFile();
    await choose(view, [file]);
    await act(async () => fail());
    await screen.findByRole("alert");
    return view;
  }

  test("goes with the next change", async () => {
    await withProblem();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Another" } });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("goes with another try", async () => {
    const view = await imported({
      preview: (body) =>
        "alternate_icao" in body
          ? jsonResponse({ message: "x" }, 500)
          : jsonResponse(makePreview()),
    });
    await pick(view, "Alternate (optional)", "None");
    await screen.findByRole("button", { name: "Try again" });
    await choose(view, [new File(["x"], "notes.flightplan.txt")]);
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));

    await view.user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(view.previews).toHaveLength(3));
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
  });

  test("goes with the next creation", async () => {
    const view = await withProblem();
    view.server.create = () => new Promise<Response>(() => {});

    await view.user.click(createButton());

    await waitFor(() => expect(view.creations).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("leaves a preview which arrived while the files were read", async () => {
    let release = () => {};
    const view = await open({
      preview: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(jsonResponse(makePreview()));
        }),
    });
    await choose(view);
    await waitFor(() => expect(view.previews).toHaveLength(1));
    const { file, fail } = slowFile();
    await choose(view, [file]);

    await act(async () => release());
    await screen.findByRole("region", { name: "Route" });
    await act(async () => fail());

    await screen.findByRole("alert");
    expect(route()).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
  });
});

describe("a previewed aircraft which the list cannot offer", () => {
  const inactive = () => ({ ...registration(PREFERRED, "ZZ-TST1"), active: false });
  const reads = (view: View) => readsOf(view, "/api/aircraft/registrations");

  test("is read for once more for each preview, and has no hint", async () => {
    const view = await imported({
      aircraft: [inactive(), registration(OTHER_AIRCRAFT, "ZZ-TST2")],
    });

    await waitFor(() => expect(reads(view)).toBe(2));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(reads(view)).toBe(2);
    expect(describedBy(aircraftBox())).toBe("");
    await pick(view, "Alternate (optional)", "None");
    await waitFor(() => expect(reads(view)).toBe(3));
  });

  test("is not read for again when it was just refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await imported({
      create: () => refused("inactive_registration", "registration_id"),
    });
    await waitFor(() => expect(createButton()).toBeEnabled());
    view.server.aircraft = [inactive()];

    await view.user.click(createButton());
    await waitFor(() => expect(reads(view)).toBe(2));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(reads(view)).toBe(2);
  });
});

describe("a quick check refused for an ended session", () => {
  test("says so, and to sign in, in the banner of another page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await open({ create: () => jsonResponse({ message: "x" }, 401) }, "/");
    await screen.findByRole("heading", { level: 1 });
    view.server.isSignedOut = true;

    act(() =>
      startQuickCheckSubmit({
        targetAerodrome: "LZA1",
        etdUtc: "2026-12-26T10:00:00Z",
        etdBeforeMin: 15,
        etdAfterMin: 60,
        registrationId: null,
        queryClient: view.queryClient,
      }),
    );

    expect(
      await screen.findByText("No flight was created, as your session had expired."),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/sign in again/i).length).toBeGreaterThan(0);
  });
});

describe("a list which a new session reads again", () => {
  test.each(["aircraft registrations", "aerodromes"])(
    "does not say that the %s could not be loaded",
    async (subject) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const view = await imported({ isListBroken: true });
      const message = new RegExp(`Could not load the ${subject}`);
      await screen.findByText(message);
      view.server.isSignedOut = true;
      view.server.brokenList = () => jsonResponse({ message: "expired" }, 401);
      // both at once, as the first answer takes the other button away
      for (const retry of screen.getAllByRole("button", { name: "Retry" })) {
        fireEvent.click(retry);
      }
      await screen.findByText(`Could not load the ${subject}, as your session expired.`);

      // signed in again in another tab, which this one notices on focus
      view.server.brokenList = () => new Promise<Response>(() => {});
      view.server.isSignedOut = false;
      await act(async () => {});
      act(() => void window.dispatchEvent(new Event("focus")));

      await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
    },
  );
});
