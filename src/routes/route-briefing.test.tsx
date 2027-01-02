import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { FlightDetail, MeResponse } from "@/api";
import { client } from "@/api/client.gen";
import { Toaster, toast } from "@/components/ui/toast";
import { AuthProvider } from "@/lib/auth";
import { resetBriefingTrustStore, SILENT_RUN_AFTER_MS } from "@/lib/briefing-trust";
import { ThemeProvider } from "@/lib/theme";
import { formatAviationDateTime, formatAviationTime } from "@/lib/time";
import { NotFoundPage, router } from "@/router";
import { setOnline } from "@/test/online";
import {
  ME,
  makeAerodrome,
  makeRoute,
  makeRouteFinding,
  makeRouteFlight,
  makeRouteSnapshot,
  ROUTE_FLIGHT_ID,
} from "@/test/route";
import { jsonResponse, makeRun } from "@/test/runs";

const NOW = new Date("2026-12-26T09:15:00Z");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  toast.close();
  vi.useRealTimers();
  setOnline(true);
  resetBriefingTrustStore();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
});

function renderApp(flight: FlightDetail, path: string, me: MeResponse = ME) {
  let isDeleted = false;
  const appRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFoundPage,
  });
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url, window.location.origin);
      if (pathname === "/api/me") return jsonResponse(me);
      if (pathname === `/api/flights/${ROUTE_FLIGHT_ID}`) {
        if (request.method !== "DELETE") return jsonResponse(flight);
        isDeleted = true;
        return new Response(null, { status: 204 });
      }
      if (pathname === "/api/flights") {
        return jsonResponse({ has_more: false, items: isDeleted ? [] : [flight] });
      }
      if (pathname === "/api/briefing-jobs") {
        const item = { flight, job: makeRun("succeeded"), attempt: 1, retain_until: null };
        return jsonResponse({ has_more: false, items: [item] });
      }
      return jsonResponse({ message: "not found" }, 404);
    }),
  });
  const view = render(
    <ThemeProvider defaultPreference="system">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AuthProvider>
          <Toaster>
            <RouterProvider router={appRouter} />
          </Toaster>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { ...view, appRouter };
}

async function renderFlight(flight: FlightDetail, me?: MeResponse) {
  const view = renderApp(flight, `/flights/${ROUTE_FLIGHT_ID}`, me);
  await screen.findByRole("heading", { level: 1, name: flight.title ?? "" });
  return view;
}

const lines = () =>
  within(screen.getByRole("list", { name: "Aerodromes" })).getAllByRole("listitem");

const blocks = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-slot="aerodrome-block"]'));

const trigger = (block: HTMLElement) =>
  block.querySelector<HTMLElement>('[data-slot="collapsible-trigger"]') as HTMLElement;

const greens = (container: HTMLElement) =>
  container.querySelectorAll('[data-rating="green"]').length;

function roundTrip(): FlightDetail {
  const route = makeRoute({ alternate: null });
  const home = { seq: 2, name: "Alpha", icao: "LZA1", lat: 48, lon: 17 };
  return makeRouteFlight({
    title: "LZA1 local",
    route: { ...route, points: [...route.points.slice(0, 2), { ...route.points[2], ...home }] },
    latest_snapshot: makeRouteSnapshot({
      overall: { rating: "amber" },
      auto_direction: { rating: "amber" },
      aerodromes: [
        makeAerodrome("departure"),
        makeAerodrome("destination", {
          subject: "LZA1",
          name: "Alpha",
          rating: { rating: "amber" },
        }),
      ],
      deciding: { role: "destination", subject: "LZA1" },
      findings: [
        makeRouteFinding("departure", "LZA1"),
        makeRouteFinding("destination", "LZA1", { rating: "amber", reason: "Gust spread 14 kt" }),
      ],
    }),
  });
}

describe("route briefing", () => {
  test("isolates names and the description from the text around them", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const title = "\u05D0 \u05D1";
    const description = "\u05D2 \u05D3.";
    await renderFlight(makeRouteFlight({ title, description }));

    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute("dir", "auto");
    expect(screen.getByText(description)).toHaveAttribute("dir", "auto");
    const route = screen.getByRole("region", { name: "Route" });
    expect(within(route).getByRole("heading").querySelectorAll("bdi")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: `Delete ${title}` }));

    const dialog = await screen.findByRole("dialog", { name: `Delete ${title}?` });
    expect(dialog.querySelector("h2 bdi")).toHaveTextContent(title);
  });

  test("names the deciding aerodrome, one line each and that the route is not checked", async () => {
    const { container } = await renderFlight(makeRouteFlight());

    expect(
      screen.getByText("Departure LZA1: Visibility fine at the departure"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Rated at the aerodromes only. The weather along the route is not checked."),
    ).toBeInTheDocument();
    expect(lines().map((line) => line.textContent)).toEqual([
      "Departure LZA10945Z to 1100Z · ETD 1000Z● GREEN",
      "Destination LZB20945Z to 1100Z · ETA 1054Z● GREEN",
      "Alternate LZC30945Z to 1100Z · ETA 1058Z● GREEN",
    ]);
    expect(blocks(container).map((block) => block.id)).toEqual([
      "aerodrome-departure",
      "aerodrome-destination",
      "aerodrome-alternate",
    ]);
    expect(blocks(container).map((block) => trigger(block).getAttribute("aria-expanded"))).toEqual([
      "false",
      "false",
      "false",
    ]);
    expect(screen.getByText("times in still air")).toBeInTheDocument();
  });

  test("keeps the two ends of a round trip apart and opens the block of a line", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { container } = await renderFlight(roundTrip());

    expect(lines().map((line) => line.textContent)).toEqual([
      "Departure LZA10945Z to 1100Z · ETD 1000Z● GREEN",
      "Destination LZA10945Z to 1100Z · ETA 1054Z▲ AMBER",
      "Alternate nonenot set",
    ]);
    const [departure, destination] = blocks(container);
    expect(trigger(departure)).toHaveAttribute("aria-expanded", "false");
    expect(trigger(destination)).toHaveAttribute("aria-expanded", "true");
    expect(destination).toHaveTextContent("Gust spread 14 kt");
    expect(departure).not.toHaveTextContent("Gust spread");

    await user.click(within(lines()[0]).getByRole("button"));
    expect(trigger(departure)).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(trigger(departure)).toHaveFocus());
  });

  test.each(["Departure", "Destination"])(
    "names the role in the detail of the %s of a round trip",
    async (role) => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { container } = await renderFlight(roundTrip());
      const block = blocks(container)[role === "Departure" ? 0 : 1];
      if (role === "Departure") {
        await user.click(trigger(block));
      }

      await user.click(within(block).getByRole("button", { name: /Visibility/ }));

      const dialog = await screen.findByRole("dialog", { name: `Visibility · ${role} LZA1` });
      expect(dialog).toHaveAccessibleDescription(
        `Source data, raw values and limits for ${role} LZA1`,
      );
    },
  );

  test("keys the changes since the mark by role", async () => {
    const flight = roundTrip();
    const change = (role: "departure" | "destination") => ({
      subject: "LZA1",
      subject_role: role,
      check_code: "visibility",
      label: `LZA1 visibility (${role})`,
      from: "AMBER",
      to: "GREEN",
    });
    await renderFlight({
      ...flight,
      change_since_mark: [change("departure"), change("destination")],
    });

    const card = screen.getByRole("region", { name: "Change since your mark" });
    expect(
      within(card)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "LZA1 visibility (departure): AMBER → GREEN",
      "LZA1 visibility (destination): AMBER → AMBER",
    ]);
  });

  test("shows no data without a block and names the aerodrome as not checked", async () => {
    const { container } = await renderFlight(
      makeRouteFlight({
        latest_snapshot: makeRouteSnapshot({
          overall: { rating: "unknown" },
          auto_direction: { rating: "unknown" },
          aerodromes: [
            makeAerodrome("departure"),
            makeAerodrome("destination", {
              subject: "48.4600, -15.6820",
              name: null,
              reference_data: false,
              window_start: null,
              window_end: null,
              rating: { rating: "unknown" },
            }),
          ],
          deciding: { role: "destination", subject: "48.4600, -15.6820" },
          findings: [makeRouteFinding("departure", "LZA1")],
          not_checked: [
            {
              item: "Destination aerodrome (48.4600, -15.6820): outside verified reference data",
              reason: "missing",
              subject: "48.4600, -15.6820",
              subject_role: "destination",
            },
          ],
        }),
      }),
    );

    expect(screen.getByText("The destination cannot be checked.")).toBeInTheDocument();
    expect(lines()[1]).toHaveTextContent("48.460 N 15.682 WETA 1054Zno data");
    expect(within(lines()[1]).queryByRole("button")).not.toBeInTheDocument();
    expect(blocks(container)).toHaveLength(1);
    const notChecked = screen.getByRole("region", { name: "Not checked" });
    expect(within(notChecked).getByRole("listitem")).toHaveTextContent(
      "Destination48.460 N 15.682 WNot in the aerodrome data",
    );
  });

  test("says why a block without arrival time has no checks", async () => {
    const snapshot = makeRouteSnapshot();
    const { container } = await renderFlight(
      makeRouteFlight({
        latest_snapshot: {
          ...snapshot,
          aerodromes: [
            makeAerodrome("destination", { time_utc: null, rating: { rating: "unknown" } }),
          ],
          findings: [],
        },
      }),
    );

    expect(lines()[0]).toHaveTextContent("no arrival time");
    expect(blocks(container)[0]).toHaveTextContent("Set a cruise speed for the aircraft");
  });

  test("has no line and no distance for an alternate which is the destination", async () => {
    const route = makeRoute();
    const { container } = await renderFlight(
      makeRouteFlight({
        route: makeRoute({
          alternate: { icao: "LZB2", reference_data: true },
          totals: { ...route.totals, alternate_distance_nm: 0 },
        }),
        latest_snapshot: makeRouteSnapshot({
          aerodromes: [makeAerodrome("departure"), makeAerodrome("destination")],
          findings: [
            makeRouteFinding("departure", "LZA1"),
            makeRouteFinding("destination", "LZB2"),
          ],
        }),
      }),
    );

    expect(lines()).toHaveLength(2);
    expect(blocks(container)).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Route" })).not.toHaveTextContent("Alternate");
  });

  const running = {
    silent: makeRun("running", { enqueued_at: "2026-12-26T09:00:00Z" }),
  };
  const firstGreenStale = makeRouteSnapshot({
    findings: [
      makeRouteFinding("departure", "LZA1", { stale_at: "2026-12-26T09:10:00Z" }),
      makeRouteFinding("destination", "LZB2"),
      makeRouteFinding("alternate", "LZC3"),
    ],
  });

  test.each<[string, Partial<FlightDetail>]>([
    ["a passed end at one aerodrome", { latest_snapshot: firstGreenStale }],
    ["changed profiles", { changed_profiles: ["personal_minima"] }],
    ["a failed refresh", { refresh_failed: true }],
    ["a failed run", { briefing_job: makeRun("failed") }],
    ["an overdue run", { briefing_job: running.silent }],
    [
      "a skewed device clock",
      { latest_snapshot: makeRouteSnapshot({ created_at: "2026-12-26T11:00:00Z" }) },
    ],
  ])("shows no GREEN at any aerodrome after %s", async (_case, overrides) => {
    const { container } = await renderFlight(makeRouteFlight(overrides));

    for (const line of lines()) {
      expect(line).toHaveTextContent("was GREEN");
    }
    for (const block of blocks(container)) {
      expect(trigger(block)).toHaveTextContent("was GREEN");
      expect(trigger(block)).toHaveAttribute("aria-expanded", "true");
    }
    expect(greens(container)).toBe(0);
  });

  test("shows no GREEN at any aerodrome offline past the end of a run", async () => {
    const { container } = await renderFlight(
      makeRouteFlight({
        briefing_job: makeRun("running", {
          enqueued_at: "2026-12-26T09:14:00Z",
          expires_at: "2026-12-26T09:15:10Z",
        }),
      }),
    );
    expect(greens(container)).toBeGreaterThan(0);

    // the listeners are added by effects
    await act(async () => {});
    act(() => setOnline(false));
    vi.setSystemTime(new Date("2026-12-26T09:16:00Z"));
    act(() => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(greens(container)).toBe(0));
  });

  test("shows no GREEN at any aerodrome once the server has not confirmed a run", async () => {
    const { container } = await renderFlight(
      makeRouteFlight({
        briefing_job: makeRun("running", { expires_at: "2026-12-26T09:30:00Z" }),
      }),
    );
    expect(greens(container)).toBeGreaterThan(0);
    // from here on the server answers nothing
    client.setConfig({ fetch: vi.fn(() => new Promise<Response>(() => {})) });

    await act(() => vi.advanceTimersByTimeAsync(SILENT_RUN_AFTER_MS + 30_000));

    expect(greens(container)).toBe(0);
  });

  test("shows no GREEN in the changes while one aerodrome is stale", async () => {
    const change = {
      subject: "LZB2",
      subject_role: "destination" as const,
      check_code: "visibility",
      label: "LZB2 visibility (destination)",
      from: "AMBER",
      to: "GREEN",
    };
    await renderFlight(
      makeRouteFlight({ latest_snapshot: firstGreenStale, change_since_mark: [change] }),
    );

    expect(screen.getByRole("region", { name: "Change since your mark" })).toHaveTextContent(
      "LZB2 visibility (destination): AMBER → was GREEN",
    );
  });

  test("names a route and its ends in the delete and edit dialogs", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await renderFlight(makeRouteFlight());

    await user.click(screen.getByRole("button", { name: "Delete Alpha - Bravo" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "This permanently deletes Alpha - Bravo, its route and all of its saved briefing snapshots.",
    );
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Edit Alpha - Bravo" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Empty: Alpha - Bravo");
  });

  test("shows legs and arrival before the first briefing", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await renderFlight(
      makeRouteFlight({ latest_snapshot: undefined, briefing_job: makeRun("failed") }),
    );

    const route = screen.getByRole("region", { name: "Route" });
    expect(route).toHaveTextContent("LZA1 to LZB2 · 2 legs");
    expect(route).toHaveTextContent("Distance109.0 NMTime54 minArrival1054Z");
    expect(route).toHaveTextContent("Alternate LZC3 · 6.8 NM · +4 min · 1058Z");
    expect(route).toHaveTextContent("Still air: wind is not included.");
    await user.click(within(route).getByRole("button", { name: "Legs" }));
    expect(
      within(route)
        .getAllByRole("row")
        .map((row) => row.textContent),
    ).toEqual([
      "PointLevelDistanceTime",
      "Alpha–––",
      "Midtown2500 ft3.5 NM2 min",
      "BravoFL095105.5 NM52 min",
    ]);
    const notChecked = screen.getByRole("region", { name: "Not checked" });
    expect(notChecked).toHaveTextContent("Weather, wind and daylight at LZB2");
    expect(notChecked).toHaveTextContent("Weather between the aerodromes");
  });

  test("says why there are no times", async () => {
    const route = makeRoute();
    await renderFlight(
      makeRouteFlight({
        route: {
          ...route,
          totals: { distance_nm: 109, eta_basis: "still_air" },
          alternate: { icao: "LZC3", reference_data: false },
        },
      }),
    );

    const card = screen.getByRole("region", { name: "Route" });
    expect(card).toHaveTextContent("No times: the aircraft has no usable cruise speed.");
    expect(card).toHaveTextContent("Alternate LZC3 · distance and time unknown");
  });
});

describe("what has no block or no data", () => {
  test("lists a finding of no shown block with its rating", async () => {
    const snapshot = makeRouteSnapshot({
      aerodromes: [makeAerodrome("departure"), makeAerodrome("destination")],
      findings: [
        makeRouteFinding("departure", "LZA1"),
        makeRouteFinding("alternate", "LZC3", { rating: "amber", reason: "Gust spread 14 kt" }),
      ],
    });
    const { container } = await renderFlight(makeRouteFlight({ latest_snapshot: snapshot }));

    const other = blocks(container).at(-1) as HTMLElement;
    expect(blocks(container)).toHaveLength(3);
    expect(other).toHaveTextContent("Other checks");
    expect(other).toHaveTextContent("Gust spread 14 kt");
    expect(other).toHaveTextContent("AMBER");
  });

  test("says before the first briefing why an end is not checked", async () => {
    const route = makeRoute();
    await renderFlight(
      makeRouteFlight({
        latest_snapshot: undefined,
        briefing_job: makeRun("failed"),
        route: makeRoute({
          points: route.points.map((point) =>
            point.seq === 0 ? { ...point, reference_data: false } : point,
          ),
          alternate: { icao: "LZB2", reference_data: true },
          totals: { ...route.totals, alternate_distance_nm: 0 },
        }),
      }),
    );

    const notChecked = screen.getByRole("region", { name: "Not checked" });
    expect(notChecked).toHaveTextContent("DepartureLZA1 AlphaNot in the aerodrome data");
    expect(notChecked).toHaveTextContent("AlternateLZB2Same as the destination");
  });

  test("closes off the names of a route from right to left", async () => {
    const route = makeRoute();
    const name = "\u05D0\u05D1";
    await renderFlight(
      makeRouteFlight({
        latest_snapshot: undefined,
        briefing_job: makeRun("failed"),
        route: makeRoute({
          points: route.points.map((point) =>
            point.seq === 0 ? { ...point, icao: null, name } : point,
          ),
        }),
      }),
    );

    expect(screen.getByRole("region", { name: "Not checked" })).toHaveTextContent(
      `\u2068${name}\u2069`,
    );
  });

  test("isolates the aerodrome in its line", async () => {
    await renderFlight(makeRouteFlight());

    expect(within(lines()[0] as HTMLElement).getByText("LZA1")).toHaveAttribute("dir", "auto");
  });

  test("says that the alternate of a briefing is the destination", async () => {
    await renderFlight(
      makeRouteFlight({
        latest_snapshot: makeRouteSnapshot({
          aerodromes: [makeAerodrome("departure"), makeAerodrome("destination")],
          findings: [],
          not_checked: [
            {
              item: "Alternate aerodrome (LZB2): the destination",
              reason: "not_provided",
              subject: "LZB2",
              subject_role: "alternate",
            },
          ],
        }),
      }),
    );

    expect(screen.getByRole("region", { name: "Not checked" })).toHaveTextContent(
      "AlternateLZB2Same as the destination",
    );
  });

  test("says that a stored flight without an aircraft has no times", async () => {
    const route = makeRoute();
    await renderFlight(
      makeRouteFlight({
        registration_id: null,
        registration: null,
        route: makeRoute({ totals: { ...route.totals, ete_min: null, eta_utc: null } }),
      }),
    );

    expect(screen.getByRole("region", { name: "Route" })).toHaveTextContent(
      "No times: the flight has no aircraft.",
    );
  });
});

describe("the times of a route", () => {
  const inLocal: MeResponse = { ...ME, settings: { ...ME.settings, time_display: "local" } };
  const arrival = "2026-12-26T10:54:00Z";

  test("follow the time display setting in the summary and the legs", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await renderFlight(makeRouteFlight(), inLocal);
    const local = formatAviationTime(arrival, "local");

    expect(local).not.toBe(formatAviationTime(arrival, "utc"));
    expect(lines()[1]).toHaveTextContent(local);
    const route = screen.getByRole("region", { name: "Route" });
    await user.click(within(route).getByRole("button", { name: "Legs" }));
    expect(route).toHaveTextContent(`Arrival${local}`);
  });

  test.each(["/", "/activity"])("follow the time display setting on %s", async (path) => {
    const flight = makeRouteFlight();
    renderApp(flight, path, inLocal);
    const local = formatAviationDateTime(flight.etd_utc, "local").replace(/\s+/g, " ");

    const link = await screen.findByRole("link", { name: /Alpha - Bravo|LZA1/ });
    await waitFor(() =>
      expect(link.closest(path === "/" ? "a" : "li")?.textContent?.replace(/\s+/g, " ")).toContain(
        local,
      ),
    );
  });
});

describe("deleting a route flight", () => {
  test("leads to Flights", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { appRouter } = await renderFlight(makeRouteFlight());

    await user.click(screen.getByRole("button", { name: "Delete Alpha - Bravo" }));
    await user.click(screen.getByRole("button", { name: "Delete flight" }));

    await waitFor(() => expect(appRouter.state.location.pathname).toBe("/"));
  });
});

test("asks for no cruise speed where a flight has no aircraft", async () => {
  const { container } = await renderFlight(
    makeRouteFlight({
      registration_id: null,
      registration: null,
      latest_snapshot: makeRouteSnapshot({
        aerodromes: [makeAerodrome("destination", { time_utc: null })],
        findings: [],
      }),
    }),
  );

  expect(blocks(container)[0]).toHaveTextContent("The flight has no aircraft.");
  expect(blocks(container)[0]).not.toHaveTextContent("cruise speed");
});

const summary = () => screen.getByRole("region", { name: "Briefing summary" });

describe("no GREEN where the flight may not be GREEN", () => {
  test("in the trend of a ceiling", async () => {
    const { container } = await renderFlight(
      makeRouteFlight({
        latest_snapshot: makeRouteSnapshot({
          findings: [
            makeRouteFinding("departure", "LZA1", { stale_at: "2026-12-26T09:10:00Z" }),
            makeRouteFinding("destination", "LZB2", {
              check_code: "ceiling",
              rating: "amber",
              values: {
                ceiling_at_field_ft: 1800,
                ceiling_state: "measured",
                taf_trend_label: "BECMG",
                taf_trend_rating: "green",
              },
            }),
            makeRouteFinding("alternate", "LZC3"),
          ],
        }),
      }),
    );

    const pill = container.querySelector('[data-testid="ceiling-taf-trend-pill"] rect');
    expect(pill).toHaveAttribute("fill", "none");
    expect(pill).toHaveAttribute("stroke", "var(--muted-foreground)");
  });

  test("when an aerodrome is GREEN without a GREEN check of its own", async () => {
    const { container } = await renderFlight(
      makeRouteFlight({
        latest_snapshot: makeRouteSnapshot({
          findings: [makeRouteFinding("departure", "LZA1"), makeRouteFinding("alternate", "LZC3")],
        }),
      }),
    );

    expect(summary()).toHaveTextContent("was GREEN");
    expect(greens(container)).toBe(0);
    for (const line of lines()) {
      expect(line).not.toHaveTextContent("● GREEN");
    }
  });
});

describe("the dates of a route briefing", () => {
  test("shows the ETD with its date, and a time of another day with its own", async () => {
    await renderFlight(
      makeRouteFlight({
        etd_utc: "2026-12-26T23:30:00Z",
        latest_snapshot: makeRouteSnapshot({
          aerodromes: [
            makeAerodrome("departure", {
              time_utc: "2026-12-26T23:30:00Z",
              window_start: null,
              window_end: null,
            }),
            makeAerodrome("destination", {
              time_utc: "2026-12-27T00:20:00Z",
              window_start: null,
              window_end: null,
            }),
          ],
        }),
      }),
    );

    expect(summary()).toHaveTextContent("ETD 26 Dec 2330Z");
    expect(lines()[0]).toHaveTextContent("ETD 2330Z");
    expect(lines()[0]).not.toHaveTextContent("26 Dec");
    expect(lines()[1]).toHaveTextContent("ETA 27 Dec 0020Z");
  });

  test.each<[string, Partial<FlightDetail>]>([
    ["route flight", {}],
    ["quick check", { route: undefined, departure: null, destination: null }],
  ])("shows the ETD of a %s in local time before the first briefing", async (_case, kind) => {
    const inLocal: MeResponse = { ...ME, settings: { ...ME.settings, time_display: "local" } };
    const flight = makeRouteFlight({
      ...kind,
      latest_snapshot: undefined,
      briefing_job: makeRun("failed"),
    });
    await renderFlight(flight, inLocal);

    expect(screen.getAllByText("ETD 1000Z (1100 LT)").length).toBeGreaterThan(0);
    expect(screen.queryByText("ETD 1000Z")).not.toBeInTheDocument();
  });
});

describe("arrivals of a route on another day", () => {
  test("carry their date in the legs", async () => {
    const route = makeRoute();
    const totals = {
      ...route.totals,
      eta_utc: "2026-12-27T00:20:00Z",
      alternate_eta_utc: "2026-12-27T00:40:00Z",
    };
    await renderFlight(
      makeRouteFlight({ etd_utc: "2026-12-26T23:30:00Z", route: { ...route, totals } }),
    );

    const legs = screen.getAllByRole("region", { name: "Route" })[0];
    expect(legs).toHaveTextContent("27 Dec 0020Z");
    expect(legs).toHaveTextContent("27 Dec 0040Z");
  });
});

describe("the TAF trend of a quick check", () => {
  test.each<[string, string, string]>([
    ["may not be GREEN", "2026-12-26T09:10:00Z", "none"],
    ["may be GREEN", "2026-12-26T12:00:00Z", "green"],
  ])("when the flight %s", async (_case, end, colour) => {
    const quick = { subject_role: "quick_check" as const };
    const { container } = await renderFlight(
      makeRouteFlight({
        route: undefined,
        departure: null,
        destination: null,
        latest_snapshot: makeRouteSnapshot({
          aerodromes: undefined,
          deciding: undefined,
          overall: { rating: "amber" },
          auto_direction: { rating: "amber" },
          findings: [
            makeRouteFinding("departure", "LZB2", { ...quick, stale_at: end }),
            makeRouteFinding("destination", "LZB2", {
              ...quick,
              check_code: "ceiling",
              rating: "amber",
              values: {
                ceiling_at_field_ft: 1800,
                ceiling_state: "measured",
                taf_trend_label: "BECMG",
                taf_trend_rating: "green",
              },
            }),
          ],
        }),
      }),
    );

    const pill = container.querySelector('[data-testid="ceiling-taf-trend-pill"] rect');
    expect(pill?.getAttribute("fill")).toContain(colour);
  });
});

describe("a line of a collapsed block", () => {
  const { scrollIntoView } = Element.prototype;
  afterEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.restoreAllMocks();
  });

  test("scrolls once the block has opened, to below a header of any height", async () => {
    await renderFlight(makeRouteFlight());
    const scrolled: (string | null | undefined)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(trigger(this as HTMLElement)?.getAttribute("aria-expanded"));
    };
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return new DOMRect(0, 0, 0, this.getAttribute("data-slot") === "flight-header" ? 200 : 0);
    });

    fireEvent.click(within(lines()[0] as HTMLElement).getByRole("button"));

    expect(scrolled).toEqual([]);
    await act(() => vi.advanceTimersToNextFrame());
    expect(scrolled).toEqual(["true"]);
    expect(scrollBy).toHaveBeenCalledWith(0, -208);
  });
});
