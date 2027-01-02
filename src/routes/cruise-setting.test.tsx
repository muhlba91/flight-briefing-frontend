import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { FlightDetail, FlightPatch, RoutePreview, RouteWarning } from "@/api";
import { client } from "@/api/client.gen";
import { Toaster, toast } from "@/components/ui/toast";
import { AuthProvider } from "@/lib/auth";
import { closeSessionToasts } from "@/lib/error-toast";
import { ThemeProvider } from "@/lib/theme";
import { NotFoundPage, router } from "@/router";
import { makeCruiseType, makeRegistration, OTHER_TYPE_ID, TYPE_ID } from "@/test/cruise";
import {
  ME,
  makePreview,
  makeRoute,
  makeRouteFlight,
  makeRouteSnapshot,
  ROUTE_FLIGHT_ID,
} from "@/test/route";
import { accepted, jsonResponse, statusResponse } from "@/test/runs";

const FIRST = "00000000-0000-4000-8000-000000000010";
const SAME_TYPE = "00000000-0000-4000-8000-000000000011";
const OTHER_TYPE = "00000000-0000-4000-8000-000000000012";
const PREFERRED = { options: ["eco", "normal"], default: "normal" };

const AIRCRAFT = [
  makeRegistration({ id: FIRST, registration: "ZZ-TST1", preferred_perf_options: PREFERRED }),
  makeRegistration({ id: SAME_TYPE, registration: "ZZ-TST2", type_id: TYPE_ID }),
  makeRegistration({
    id: OTHER_TYPE,
    registration: "ZZ-OTH1",
    type_id: OTHER_TYPE_ID,
    type_code: "OTH1",
  }),
];
const TYPES = [
  makeCruiseType({ defaultProfile: "eco" }),
  makeCruiseType({ id: OTHER_TYPE_ID, code: "OTH1", defaultProfile: "normal" }),
];

const warning = (code: RouteWarning["code"], message: string): RouteWarning => ({ code, message });

const speedRoute = (overrides?: Parameters<typeof makeRoute>[0]) => {
  const route = makeRoute({ perf_options: PREFERRED, ...overrides });
  return {
    ...route,
    legs: route.legs.map((leg) => ({
      ...leg,
      tas_kt: 108.6,
      tas_source: "cruise_profile" as const,
    })),
  };
};

// as the backend answers: with the aircraft of the file unless one was asked for
const preview = (body: Record<string, unknown>): RoutePreview => ({
  ...makePreview(),
  ...speedRoute(),
  aircraft: {
    ...(makePreview().aircraft as NonNullable<RoutePreview["aircraft"]>),
    registration_id: (body.registration_id as string | undefined) ?? FIRST,
    source: body.registration_id ? "requested" : "flightplan",
  },
  perf_options: (body.perf_options as RoutePreview["perf_options"]) ?? PREFERRED,
});

interface Server {
  flight: FlightDetail;
  preview: (body: Record<string, unknown>) => RoutePreview;
  patched: (patch: FlightPatch) => FlightDetail;
  refreshed: () => Response;
  aircraft: typeof AIRCRAFT;
  types: typeof TYPES;
  saveOptions: () => Response | null;
  previewed: () => Response | Promise<Response> | null;
  created: () => Response | null;
  patchRefusal: () => Response | Promise<Response> | null;
}

async function open(path: string, overrides?: Partial<Server>) {
  const server: Server = {
    flight: makeRouteFlight({ route: speedRoute() }),
    preview,
    patched: () => server.flight,
    refreshed: () => accepted(server.flight),
    aircraft: AIRCRAFT,
    types: TYPES,
    saveOptions: () => null,
    previewed: () => null,
    created: () => null,
    patchRefusal: () => null,
    ...overrides,
  };
  const sent: { previews: unknown[]; creations: unknown[]; patches: unknown[]; saved: unknown[] } =
    {
      previews: [],
      creations: [],
      patches: [],
      saved: [],
    };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url, window.location.origin);
      const is = (method: string, expected: string) =>
        request.method === method && pathname === expected;
      if (pathname === "/api/me") return jsonResponse(ME);
      if (is("GET", "/api/aircraft/registrations")) {
        return jsonResponse({
          items: server.aircraft,
          resolution_source: "none",
          preferred_inactive: false,
        });
      }
      if (is("GET", "/api/aircraft/types")) return jsonResponse({ items: server.types });
      if (request.method === "PUT" && pathname.endsWith("/perf-options")) {
        const body = await request.json();
        sent.saved.push(body);
        return (
          server.saveOptions() ??
          jsonResponse({ ...server.aircraft[0], preferred_perf_options: body.perf_options })
        );
      }
      if (pathname === "/api/aerodromes") return jsonResponse({ items: [] });
      if (pathname === "/api/routes/preview") {
        const body = await request.json();
        sent.previews.push(body);
        return (await server.previewed()) ?? jsonResponse(server.preview(body));
      }
      if (is("POST", "/api/flights")) {
        sent.creations.push(await request.json());
        return server.created() ?? accepted(server.flight);
      }
      if (pathname === "/api/flights") return jsonResponse({ has_more: false, items: [] });
      if (is("PATCH", `/api/flights/${ROUTE_FLIGHT_ID}`)) {
        const patch = await request.json();
        sent.patches.push(patch);
        const refusal = await server.patchRefusal();
        if (refusal) return refusal;
        const next = server.patched(patch);
        server.flight = { ...next, route: next.route && { ...next.route, warnings: [] } };
        return jsonResponse(next);
      }
      if (pathname === `/api/flights/${ROUTE_FLIGHT_ID}/refresh`) return server.refreshed();
      if (pathname === `/api/flights/${ROUTE_FLIGHT_ID}`) return jsonResponse(server.flight);
      if (pathname === `/api/flights/${ROUTE_FLIGHT_ID}/briefing-status`) {
        return statusResponse(null, server.flight.latest_snapshot?.id ?? null, '"1"', false, 1);
      }
      return jsonResponse({ message: "not found" }, 404);
    }),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const appRouter = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFoundPage,
  });
  render(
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
  return { server, sent, user, queryClient };
}

type View = Awaited<ReturnType<typeof open>>;

const route = () => screen.getByRole("region", { name: "Route" });
const cruise = () => screen.getByRole("group", { name: "Cruise settings" });
const box = (name: RegExp) => within(cruise()).getByRole("checkbox", { name });
const change = (view: View) =>
  view.user.click(within(cruise()).getByRole("button", { name: "Change" }));

async function pick(view: View, label: string, option: RegExp) {
  await view.user.click(screen.getByRole("combobox", { name: label }));
  await view.user.click(await screen.findByRole("option", { name: option }));
}

async function imported(overrides?: Partial<Server>) {
  const view = await open("/new-route", overrides);
  await view.user.upload(
    await screen.findByLabelText<HTMLInputElement>("Route file (.gpx)"),
    new File(["<invented/>"], "route.gpx"),
  );
  await screen.findByRole("region", { name: "Route" });
  await waitFor(() => expect(cruise()).toHaveTextContent("Economy 55 %"));
  return view;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
});

afterEach(() => {
  vi.restoreAllMocks();
  toast.close();
  vi.useRealTimers();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
});

describe("New Route", () => {
  test("shows the preferred settings and the speed of each leg below its time", async () => {
    const view = await imported();

    expect(route()).toHaveTextContent("Cruise setting: Normal 65 % (default)");
    expect(cruise()).toHaveTextContent("Preferred settings of ZZ-TST1.");
    await view.user.click(screen.getByRole("button", { name: "Legs" }));
    expect(screen.getAllByRole("row")[2]).toHaveTextContent("2 min109 kt");
    expect(screen.queryByRole("columnheader", { name: "Speed" })).not.toBeInTheDocument();
  });

  const refusal = (code: string, field: string) =>
    jsonResponse(
      { message: "no", messages: [{ severity: "error", code, field, message: "of the backend" }] },
      422,
    );
  const create = () => screen.getByRole("button", { name: "Create briefing" });

  test("creates with the settings which it showed", async () => {
    const view = await imported();

    await view.user.click(create());

    await waitFor(() => expect(view.sent.creations).toHaveLength(1));
    expect(view.sent.creations[0]).toMatchObject({ perf_options: PREFERRED });
  });

  test("previews again without a choice which the creation refused", async () => {
    let release: ((response: Response | null) => void) | undefined;
    let isHeld = false;
    const view = await imported({
      created: () => refusal("unknown_cruise_setting", "perf_options"),
      previewed: () =>
        isHeld
          ? new Promise((resolve) => {
              release = resolve as typeof release;
            })
          : null,
    });
    await change(view);
    await view.user.click(box(/fast/));
    await waitFor(() => expect(create()).toBeEnabled());
    isHeld = true;

    await view.user.click(create());

    await waitFor(() => expect(release).toBeDefined());
    expect(view.sent.previews.at(-1)).not.toHaveProperty("perf_options");
    expect(screen.queryByRole("button", { name: "Create briefing" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Updating times" })).toBeDisabled();
  });

  test("drops the choice with a refused aircraft and names both", async () => {
    let isGone = false;
    const view = await imported({
      previewed: () => (isGone ? refusal("inactive_registration", "registration_id") : null),
    });
    await change(view);
    await view.user.click(box(/fast/));
    await waitFor(() => expect(create()).toBeEnabled());
    isGone = true;

    await view.user.click(box(/fast/));

    expect(
      await screen.findByText("Your cruise settings were dropped with the aircraft."),
    ).toBeInTheDocument();
  });

  test("does not take the aircraft which stood in to a file which names another one", async () => {
    let previews = 0;
    const view = await open("/new-route", {
      aircraft: AIRCRAFT.slice(0, 1),
      preview: (body) => {
        previews += 1;
        const answer = preview(body);
        return body.registration_id
          ? answer
          : {
              ...answer,
              aircraft: undefined,
              perf_options: null,
              ...(body.flightplan_xml ? { file_registration: "ZZ-UNK" } : {}),
            };
      },
    });
    await view.user.upload(
      await screen.findByLabelText<HTMLInputElement>("Route file (.gpx)"),
      new File(["<invented/>"], "route.gpx"),
    );
    await waitFor(() => expect(cruise()).toHaveTextContent("Economy 55 %"));
    await change(view);
    await view.user.click(box(/fast/));
    await waitFor(() => expect(view.sent.previews.at(-1)).toHaveProperty("perf_options"));
    await waitFor(() => expect(create()).toBeEnabled());
    const sent = previews;

    await view.user.upload(
      screen.getByLabelText<HTMLInputElement>("Pre-fill file (.flightplan)"),
      new File(["<plan/>"], "route.flightplan"),
    );

    await waitFor(() => expect(previews).toBeGreaterThan(sent));
    expect(view.sent.previews.at(-1)).not.toHaveProperty("registration_id");
    expect(view.sent.previews.at(-1)).not.toHaveProperty("perf_options");
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Aircraft" })).toHaveTextContent(
        "Choose an aircraft",
      ),
    );
    expect(create()).toBeDisabled();
  });

  test("keeps what it says of the aircraft of the file with a choice", async () => {
    const view = await imported();
    expect(screen.getByText("From the .flightplan file.")).toBeInTheDocument();
    await change(view);

    await view.user.click(box(/fast/));

    await waitFor(() => expect(view.sent.previews).toHaveLength(2));
    expect(screen.getByText("From the .flightplan file.")).toBeInTheDocument();
  });

  test("does not show the settings of another aircraft while it reads", async () => {
    let isHeld = false;
    const view = await imported({
      previewed: () => (isHeld ? new Promise<Response>(() => {}) : null),
    });
    isHeld = true;

    await pick(view, "Aircraft", /ZZ-TST2/);

    expect(cruise()).toHaveTextContent("Economy 55 %");
    expect(cruise()).not.toHaveTextContent("Normal 65 %");
  });

  test("keeps the focus on a setting which is made the default", async () => {
    const view = await imported();
    await change(view);

    await view.user.click(
      within(cruise()).getByRole("button", { name: "Make Economy 55 % the default" }),
    );

    expect(box(/Economy/)).toHaveFocus();
  });

  test("previews and creates with the chosen settings", async () => {
    const view = await imported();
    await change(view);
    expect(cruise()).toHaveTextContent("95 to 104 kt by altitude");

    await view.user.click(box(/fast/));
    expect(cruise()).toHaveTextContent("3 of 3 chosen: untick one to choose another.");
    expect(box(/Long range/)).toBeDisabled();
    await view.user.click(within(cruise()).getByRole("button", { name: "Make fast the default" }));
    const chosen = { options: ["eco", "normal", "fast"], default: "fast" };
    await waitFor(() =>
      expect(view.sent.previews.at(-1)).toMatchObject({
        perf_options: chosen,
        registration_id: FIRST,
      }),
    );
    await waitFor(() => expect(route()).toHaveTextContent("Cruise setting: fast (default)"));
    await view.user.click(screen.getByRole("button", { name: "Create briefing" }));
    await waitFor(() => expect(view.sent.creations).toHaveLength(1));
    expect(view.sent.creations[0]).toMatchObject({ perf_options: chosen });
  });

  test("goes back to the preferred ones with everything unticked", async () => {
    const view = await imported();
    await change(view);

    await view.user.click(box(/Economy/));
    await view.user.click(box(/Normal/));

    await waitFor(() => expect(box(/Economy/)).toBeChecked());
    expect(view.sent.previews.at(-1)).not.toHaveProperty("perf_options");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create briefing" })).toBeEnabled(),
    );
  });

  test("keeps the choice for the same type and replaces it for another one", async () => {
    const view = await imported();
    await change(view);
    await view.user.click(box(/fast/));

    await pick(view, "Aircraft", /ZZ-TST2/);
    await waitFor(() =>
      expect(view.sent.previews.at(-1)).toMatchObject({
        registration_id: SAME_TYPE,
        perf_options: { options: ["eco", "normal", "fast"], default: "normal" },
      }),
    );
    expect(cruise()).toHaveTextContent("Kept, as ZZ-TST2 is the same type as before.");

    await pick(view, "Aircraft", /ZZ-OTH1/);
    await waitFor(() =>
      expect(view.sent.previews.at(-1)).toEqual({
        gpx_xml: "<invented/>",
        registration_id: OTHER_TYPE,
      }),
    );
    expect(screen.getByText("Cruise settings replaced")).toBeInTheDocument();
  });

  test("does not take two types for the same while the list has neither", async () => {
    const view = await imported();
    await change(view);
    await view.user.click(box(/fast/));
    view.server.types = [];
    await act(() => view.queryClient.refetchQueries());

    await pick(view, "Aircraft", /ZZ-OTH1/);

    await waitFor(() =>
      expect(view.sent.previews.at(-1)).toEqual({
        gpx_xml: "<invented/>",
        registration_id: OTHER_TYPE,
      }),
    );
    expect(screen.queryByText(/is the same type as before/)).not.toBeInTheDocument();
  });

  test("says that the settings were replaced only for the change which did it", async () => {
    const view = await imported();
    await change(view);
    await view.user.click(box(/fast/));
    await pick(view, "Aircraft", /ZZ-OTH1/);
    expect(screen.getByText("Cruise settings replaced")).toBeInTheDocument();

    await pick(view, "Aircraft", /ZZ-TST2/);

    expect(screen.queryByText("Cruise settings replaced")).not.toBeInTheDocument();
  });

  test("names the default speed", async () => {
    await open("/new-route").then(async (view) => {
      view.server.types = [makeCruiseType({ profiles: null })];
      view.server.preview = () => ({
        ...preview({}),
        perf_options: null,
        legs: preview({}).legs.map((leg) => ({
          ...leg,
          tas_kt: 75,
          tas_source: "aircraft_cruise_default" as const,
        })),
        warnings: [warning("cruise_profile_fallback", "no cruise setting is chosen")],
      });
      await view.user.upload(
        await screen.findByLabelText<HTMLInputElement>("Route file (.gpx)"),
        new File(["<invented/>"], "route.gpx"),
      );
    });
    await screen.findByRole("region", { name: "Route" });

    await waitFor(() => expect(cruise()).toHaveTextContent("Default cruise speed, 75 kt"));
    expect(cruise()).toHaveTextContent("This type has no cruise tables.");
    expect(within(cruise()).queryByRole("button")).not.toBeInTheDocument();
    expect(route()).toHaveTextContent("Cruise setting: none, default speed 75 kt");
    expect(screen.getByText("Default cruise speed")).toBeInTheDocument();
  });
});

describe("the flight page", () => {
  const page = async (overrides?: Partial<Server>) => {
    const view = await open(`/flights/${ROUTE_FLIGHT_ID}`, overrides);
    await screen.findByRole("region", { name: "Route" });
    return view;
  };
  const dialog = async (view: View) => {
    await view.user.click(await screen.findByRole("button", { name: /^Edit / }));
    await screen.findByRole("dialog", { name: "Edit flight" });
    await waitFor(() => expect(cruise()).toHaveTextContent("Economy 55 %"));
  };
  const save = (view: View, name = "Save and brief") =>
    view.user.click(screen.getByRole("button", { name }));

  test("names the setting and what to check about it", async () => {
    await page({
      flight: makeRouteFlight({
        latest_snapshot: makeRouteSnapshot({
          flight_params: { perf_options: { options: ["eco"], default: "eco" } },
        }),
        route: speedRoute({
          warnings: [warning("cruise_setting_unavailable", "the aircraft type no longer has “x”")],
        }),
      }),
    });

    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Briefing summary" })).toHaveTextContent(
        "Economy 55 %",
      ),
    );
    expect(route()).toHaveTextContent("Cruise setting: Normal 65 % (default)");
    expect(screen.getByText("Cruise setting not in the type")).toBeInTheDocument();
  });

  test.each([
    [{}, "This briefing was made before cruise settings were recorded."],
    [{ perf_options: PREFERRED }, "The cruise settings changed after this briefing."],
  ])("ends GREEN for a briefing with the parameters %o", async (flightParams, title) => {
    await page({
      flight: makeRouteFlight({
        route: speedRoute(),
        changed_profiles: ["cruise_settings"],
        latest_snapshot: makeRouteSnapshot({ flight_params: flightParams }),
      }),
    });

    expect(screen.getByText(title)).toBeInTheDocument();
    const summary = screen.getByRole("region", { name: "Briefing summary" });
    expect(summary.querySelector("[data-rating]")).not.toHaveAttribute("data-rating", "green");
  });

  test("isolates a setting of another direction in the change since the mark", async () => {
    await page({
      flight: makeRouteFlight({
        route: speedRoute(),
        change_since_mark: [
          { subject: "flight", label: "Cruise setting", from: "חסכון", to: "מהר" },
        ],
      }),
    });

    expect(screen.getByRole("region", { name: "Change since your mark" })).toHaveTextContent(
      "Cruise setting: \u2068חסכון\u2069 → \u2068מהר\u2069",
    );
  });

  test("shows a changed cruise setting since the mark", async () => {
    await page({
      flight: makeRouteFlight({
        route: speedRoute(),
        change_since_mark: [
          { subject: "flight", label: "Cruise setting", from: "eco", to: "fast" },
        ],
      }),
    });

    expect(screen.getByRole("region", { name: "Change since your mark" })).toHaveTextContent(
      "Cruise setting: eco → fast",
    );
  });

  test("saves changed settings as a change of the flight", async () => {
    const view = await page();
    await dialog(view);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await change(view);
    await view.user.click(box(/Economy/));
    await save(view);

    await waitFor(() =>
      expect(view.sent.patches).toEqual([
        { perf_options: { options: ["normal"], default: "normal" } },
      ]),
    );
  });

  test("moves to the cruise settings which the server refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = await page({
      patchRefusal: () =>
        jsonResponse(
          {
            message: "no",
            messages: [
              {
                severity: "error",
                code: "unknown_cruise_setting",
                field: "perf_options",
                message: "of the backend",
              },
            ],
          },
          422,
        ),
    });
    await dialog(view);
    await change(view);
    await view.user.click(box(/Economy/));
    await view.user.click(within(cruise()).getByRole("button", { name: "Done" }));

    await save(view);

    const button = within(cruise()).getByRole("button", { name: "Change" });
    await waitFor(() => expect(button).toHaveFocus());
    expect(button).toHaveAttribute("aria-invalid", "true");
  });

  test("asks for the settings of the aircraft with everything unticked", async () => {
    const view = await page();
    await dialog(view);
    view.server.aircraft = [makeRegistration({ id: FIRST })];
    await act(() => view.queryClient.refetchQueries());

    await change(view);
    await view.user.click(box(/Economy/));
    await view.user.click(box(/Normal/));
    await save(view);

    await waitFor(() => expect(view.sent.patches).toEqual([{ perf_options: null }]));
  });

  test("replaces the settings with an aircraft of another type and says so until it is left", async () => {
    const view = await page({
      patched: () =>
        makeRouteFlight({
          route: speedRoute({
            perf_options: { options: ["normal"], default: "normal" },
            warnings: [warning("cruise_settings_replaced", "the aircraft is of another type")],
          }),
          registration_id: OTHER_TYPE,
          briefing_sequence: 2,
        }),
    });
    await dialog(view);

    await pick(view, "Aircraft", /ZZ-OTH1/);
    expect(screen.getByRole("dialog")).toHaveTextContent("Cruise settings replaced");
    expect(cruise()).toHaveTextContent("Normal 65 %");
    await save(view);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(view.sent.patches).toEqual([{ registration_id: OTHER_TYPE }]);
    expect(await screen.findByText("Cruise settings replaced")).toBeInTheDocument();
    await act(() => view.queryClient.refetchQueries());
    expect(screen.getByText("Cruise settings replaced")).toBeInTheDocument();
  });

  test("sends settings chosen with an aircraft of another type", async () => {
    const view = await page();
    await dialog(view);

    await pick(view, "Aircraft", /ZZ-OTH1/);
    await change(view);
    await view.user.click(box(/Economy/));
    await save(view);

    await waitFor(() =>
      expect(view.sent.patches).toEqual([
        {
          registration_id: OTHER_TYPE,
          perf_options: { options: ["normal", "eco"], default: "normal" },
        },
      ]),
    );
  });

  test.each([
    ["set back to the aircraft of the flight", /ZZ-TST1/, FIRST, PREFERRED],
    ["saved again with another type", null, OTHER_TYPE, null],
    ["changed to one of the same type", /ZZ-TST2/, SAME_TYPE, PREFERRED],
  ])("sends the settings again after no answer, %s", async (_name, next, id, settings) => {
    let isLost = true;
    const view = await page({
      patchRefusal: () => (isLost ? Promise.reject(new TypeError("lost")) : null),
    });
    await dialog(view);
    await pick(view, "Aircraft", /ZZ-OTH1/);
    await save(view);
    await screen.findByText(/may have been saved/);
    isLost = false;

    if (next) await pick(view, "Aircraft", next);
    await save(view);

    await waitFor(() => expect(view.sent.patches).toHaveLength(2));
    expect(view.sent.patches[1]).toEqual({ registration_id: id, perf_options: settings });
  });

  test("says what a change does to a flight from before cruise settings", async () => {
    const view = await page({
      flight: makeRouteFlight({
        route: speedRoute({ perf_options: null }),
        changed_profiles: ["cruise_settings"],
      }),
    });
    await dialog(view);

    expect(screen.getByRole("dialog")).toHaveTextContent(
      "This flight has no stored cruise settings. A change which starts a new briefing takes the preferred settings of its aircraft, else the default of its type.",
    );
    expect(cruise()).toHaveTextContent("Normal 65 %");
  });

  test("says that a setting is gone from the type and reads the types again", async () => {
    const view = await page({
      patchRefusal: () =>
        jsonResponse(
          {
            message: "no",
            messages: [
              {
                severity: "error",
                code: "unknown_cruise_setting",
                field: "perf_options",
                message: "of the backend",
              },
            ],
          },
          422,
        ),
    });
    await dialog(view);
    await change(view);
    await view.user.click(box(/Economy/));
    view.server.types = [makeCruiseType({ profiles: { eco: { label: "Economy 55 %" } } })];

    await save(view);

    expect(
      await screen.findByText(/A cruise setting is no longer in the aircraft type/),
    ).toBeInTheDocument();
    await waitFor(() => expect(cruise()).not.toHaveTextContent("Long range"));
  });

  test("saves the shown setting in place of one which the type lost", async () => {
    const eco = { options: ["eco"], default: "eco" };
    const view = await page({
      flight: makeRouteFlight({
        route: speedRoute({
          perf_options: eco,
          warnings: [warning("cruise_setting_unavailable", "the type no longer has “x”")],
        }),
        changed_profiles: ["cruise_settings"],
      }),
    });
    await dialog(view);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await change(view);
    await view.user.click(box(/Normal/));
    await view.user.click(box(/Normal/));
    await save(view);

    await waitFor(() => expect(view.sent.patches).toEqual([{ perf_options: eco }]));
  });

  test("keeps the replaced note with a later edit", async () => {
    let edits = 0;
    const view = await page({
      patched: () => {
        edits += 1;
        return makeRouteFlight({
          route: speedRoute({
            warnings: edits === 1 ? [warning("cruise_settings_replaced", "another type")] : [],
          }),
          briefing_sequence: edits + 1,
        });
      },
    });
    for (const option of [/Economy/, /fast/]) {
      await dialog(view);
      await change(view);
      await view.user.click(box(option));
      await save(view);
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    }

    expect(screen.getByText("Cruise settings replaced").closest('[role="status"]')).not.toBeNull();
  });

  test("does not call an aircraft another type when the one before is gone", async () => {
    const view = await page({ aircraft: AIRCRAFT.slice(1) });
    await view.user.click(await screen.findByRole("button", { name: /^Edit / }));
    await screen.findByRole("dialog", { name: "Edit flight" });

    await pick(view, "Aircraft", /ZZ-TST2/);

    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Whether ZZ-TST2 is of the same type as the aircraft before is not known.",
    );
    expect(screen.getByRole("dialog")).not.toHaveTextContent("is another type, so");
  });

  test("says that the settings are kept only while they are", async () => {
    const view = await page();
    await dialog(view);
    await pick(view, "Aircraft", /ZZ-TST2/);
    expect(cruise()).toHaveTextContent("Kept, as the aircraft is of the same type.");

    await change(view);
    await view.user.click(box(/Economy/));

    expect(cruise()).not.toHaveTextContent("Kept,");
  });

  test("says that a refresh replaced the settings", async () => {
    const view = await page({
      refreshed: () =>
        accepted(
          makeRouteFlight({
            route: speedRoute({
              warnings: [warning("cruise_settings_replaced", "a setting is gone")],
            }),
          }),
        ),
    });

    await view.user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("Cruise settings replaced")).toBeInTheDocument();
  });
});

describe("the aircraft", () => {
  const profiles = async (overrides?: Partial<Server>) => {
    const view = await open("/profiles", overrides);
    await screen.findByRole("region", { name: "Aircraft registrations" });
    return view;
  };
  const openCruise = async (view: View, registration: string) => {
    await view.user.click(
      screen.getByRole("button", { name: `Cruise settings of ${registration}` }),
    );
    return screen.findByRole("dialog");
  };

  test("show their preferred cruise settings", async () => {
    await profiles({
      types: [
        TYPES[0] as (typeof TYPES)[number],
        makeCruiseType({ id: OTHER_TYPE_ID, profiles: null }),
      ],
    });
    const cards = within(screen.getByRole("region", { name: "Aircraft registrations" }));
    const [first, second, third] = cards.getAllByRole("listitem");

    expect(first).toHaveTextContent("Cruise: Economy 55 %, Normal 65 % (default)");
    expect(second).toHaveTextContent("Cruise: none chosen, flights use the type's default.");
    expect(third).toHaveTextContent("Cruise: the type has no cruise tables, default speed 75 kt.");
    expect(cards.queryByRole("button", { name: "Cruise settings of ZZ-OTH1" })).toBeNull();
  });

  test("name the default speed for a type without a default setting", async () => {
    await profiles({ types: [makeCruiseType()], aircraft: [makeRegistration()] });

    expect(
      await screen.findByText("Cruise: none chosen, flights use the default cruise speed, 75 kt."),
    ).toBeInTheDocument();
  });

  test("save them in a dialog of their own, also none", async () => {
    const view = await profiles();
    const dialog = await openCruise(view, "ZZ-TST1");
    expect(dialog).toHaveTextContent("Saving does not make the aircraft unverified.");

    await view.user.click(within(dialog).getByRole("checkbox", { name: /Economy/ }));
    await view.user.click(within(dialog).getByRole("checkbox", { name: /Normal/ }));
    expect(dialog).toHaveTextContent("None chosenFlights use the type's default, Economy 55 %.");
    await view.user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Cruise/ })).not.toBeInTheDocument(),
    );
    expect(view.sent.saved).toEqual([{ perf_options: null }]);
  });

  test("leave a setting which the type lost out of what they save", async () => {
    const view = await profiles({
      aircraft: [
        makeRegistration({
          preferred_perf_options: { options: ["eco", "gone"], default: "gone" },
        }),
      ],
    });
    const dialog = await openCruise(view, "ZZ-TST1");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();

    await view.user.click(within(dialog).getByRole("checkbox", { name: /fast/ }));
    await view.user.click(within(dialog).getByRole("checkbox", { name: /fast/ }));
    await view.user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(view.sent.saved).toHaveLength(1));
    expect(view.sent.saved).toEqual([{ perf_options: { options: ["eco"], default: "eco" } }]);
  });

  test("keep no draft of one aircraft for another", async () => {
    const view = await profiles();
    const first = await openCruise(view, "ZZ-TST1");
    await view.user.click(within(first).getByRole("checkbox", { name: /fast/ }));
    await view.user.click(within(first).getByRole("button", { name: "Cancel" }));

    const second = await openCruise(view, "ZZ-TST2");

    expect(within(second).getByRole("checkbox", { name: /fast/ })).not.toBeChecked();
  });

  test("say why a setting was not saved", async () => {
    const view = await profiles({
      saveOptions: () =>
        jsonResponse(
          {
            message: "no",
            messages: [
              {
                severity: "error",
                code: "unknown_cruise_setting",
                field: "perf_options",
                message: "the aircraft type has no cruise setting",
              },
            ],
          },
          422,
        ),
    });
    const dialog = await openCruise(view, "ZZ-TST1");

    await view.user.click(within(dialog).getByRole("checkbox", { name: /fast/ }));
    await view.user.click(within(dialog).getByRole("button", { name: "Save" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Cruise settings: the aircraft type has no cruise setting");
    expect(alert.closest('[data-slot="dialog-body"]')).toBeNull();
    const [first] = within(dialog).getAllByRole("checkbox");
    await waitFor(() => expect(first).toHaveFocus());
  });

  const refusedSave = (code: string) => () =>
    jsonResponse(
      {
        message: "no",
        messages: [{ severity: "error", code, field: "perf_options", message: "of the backend" }],
      },
      422,
    );

  test("send none once the type has lost all its cruise tables", async () => {
    const view = await profiles({ saveOptions: refusedSave("unknown_cruise_setting") });
    const dialog = await openCruise(view, "ZZ-TST1");
    await view.user.click(within(dialog).getByRole("checkbox", { name: /fast/ }));
    view.server.types = [makeCruiseType({ profiles: null })];
    await view.user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument());
    expect(dialog).toHaveTextContent("0 of 3 chosen.");

    await view.user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(view.sent.saved).toHaveLength(2));
    expect(view.sent.saved[1]).toEqual({ perf_options: null });
  });

  test("do not keep the message of a save past the session", async () => {
    const view = await profiles();
    const dialog = await openCruise(view, "ZZ-TST1");
    await view.user.click(within(dialog).getByRole("checkbox", { name: /fast/ }));
    await view.user.click(within(dialog).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved the cruise settings of ZZ-TST1");

    act(() => closeSessionToasts());

    await waitFor(() =>
      expect(screen.queryByText("Saved the cruise settings of ZZ-TST1")).not.toBeInTheDocument(),
    );
  });

  test("read nothing again after a failure which says nothing about the lists", async () => {
    const view = await profiles({ saveOptions: refusedSave("invalid_perf_options") });
    const dialog = await openCruise(view, "ZZ-TST1");
    await view.user.click(within(dialog).getByRole("checkbox", { name: /fast/ }));
    const invalidated = vi.spyOn(view.queryClient, "invalidateQueries");

    await view.user.click(within(dialog).getByRole("button", { name: "Save" }));

    await within(dialog).findByRole("alert");
    expect(invalidated).not.toHaveBeenCalled();
  });
});
