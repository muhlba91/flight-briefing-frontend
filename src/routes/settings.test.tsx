import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type {
  AircraftTypeList,
  MeResponse,
  RegistrationList,
  Settings,
  SettingsPatch,
  StationPinList,
} from "@/api";
import { client } from "@/api/client.gen";
import { Toaster, toast } from "@/components/ui/toast";
import { setCsrfToken } from "@/lib/api-client";
import { AuthProvider, resetSessionStores } from "@/lib/auth";
import { createQueryClient } from "@/lib/query";
import {
  ME_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
  SETTINGS_QUERY_KEY,
  STATION_PINS_QUERY_KEY,
} from "@/lib/query-keys";
import { ThemeProvider } from "@/lib/theme";
import { SettingsPage } from "@/routes/settings";
import { setOnline } from "@/test/online";
import { ThemeToggle } from "@/test/theme-toggle";

// the page renders here without a router, which its link to About would need
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, ...props }: ComponentProps<"a"> & { to: string }) => <a href={to} {...props} />,
}));

const INITIAL_SETTINGS: Settings = {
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
  preferred_registration_id: "00000000-0000-4000-8000-000000000010",
  etd_before_min_default: 60,
  etd_after_min_default: 120,
};

const ME = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "token",
  settings: INITIAL_SETTINGS,
  has_unverified_aircraft: false,
  default_seed_status: "ok",
  default_seed_valid_to: "2999-12-31",
};

function makeTypes(type2Status: "confirmed" | "unverified" = "confirmed"): AircraftTypeList {
  return {
    items: [
      {
        id: "00000000-0000-4000-8000-000000000100",
        code: "PA-28-TST",
        name: "PA-28 Test Trainer",
        current_revision: {
          id: "00000000-0000-4000-8000-000000000101",
          rev_no: 1,
          data: {
            limitations: { max_demonstrated_crosswind_kt: 17, mtow_kg: 1150 },
            fuel: { total_l: 180, unusable_l: 8, usable_l: 172 },
            cruise_default: { tas_kt: 112, fuel_flow_l_h: 34 },
          },
          data_hash: "type-hash-1",
          status: "confirmed",
          confirmed_at: "2026-12-18T10:00:00Z",
          created_at: "2026-12-18T09:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
      },
      {
        id: "00000000-0000-4000-8000-000000000102",
        code: "DA-40-TST",
        name: "DA-40 Test Cruiser",
        current_revision: {
          id: "00000000-0000-4000-8000-000000000103",
          rev_no: 1,
          data: {
            limitations: { max_demonstrated_crosswind_kt: 20, mtow_kg: 1150 },
            fuel: { total_l: 150, unusable_l: 4, usable_l: 146 },
            cruise_default: { tas_kt: 125, fuel_flow_l_h: 24 },
          },
          data_hash: "type-hash-2",
          status: type2Status,
          confirmed_at: type2Status === "confirmed" ? "2026-12-18T10:00:00Z" : null,
          created_at: "2026-12-18T09:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
      },
    ],
  };
}

const REGISTRATIONS: RegistrationList = {
  items: [
    {
      id: "00000000-0000-4000-8000-000000000010",
      registration: "OE-TST1",
      type_id: "00000000-0000-4000-8000-000000000100",
      type_code: "PA-28-TST",
      type_name: "PA-28 Test Trainer",
      active: true,
      is_preferred: true,
      preferred_perf_options: null,
      current_revision: {
        id: "00000000-0000-4000-8000-000000000201",
        rev_no: 1,
        data: { weight_and_balance: { empty_mass_kg: 725, empty_arm_m: 2.21 } },
        data_hash: "abc123",
        status: "confirmed",
        confirmed_at: "2026-12-18T10:00:00Z",
        created_at: "2026-12-18T09:00:00Z",
      },
      diff_from_previous: [],
      diff_from_last_confirmed: [],
      messages: [],
    },
    {
      id: "00000000-0000-4000-8000-000000000011",
      registration: "OE-TST2",
      type_id: "00000000-0000-4000-8000-000000000102",
      type_code: "DA-40-TST",
      type_name: "DA-40 Test Cruiser",
      active: true,
      is_preferred: false,
      preferred_perf_options: null,
      current_revision: {
        id: "00000000-0000-4000-8000-000000000202",
        rev_no: 1,
        data: { weight_and_balance: { empty_mass_kg: 790, empty_arm_m: 2.4 } },
        data_hash: "def456",
        status: "confirmed",
        confirmed_at: "2026-12-18T10:00:00Z",
        created_at: "2026-12-18T09:00:00Z",
      },
      diff_from_previous: [],
      diff_from_last_confirmed: [],
      messages: [],
    },
  ],
  preferred_registration_id: "00000000-0000-4000-8000-000000000010",
  resolved_registration_id: "00000000-0000-4000-8000-000000000010",
  resolution_source: "preferred",
  preferred_inactive: false,
};

const STATION_PINS: StationPinList = {
  items: [
    {
      id: "pin-1",
      aerodrome_icao: "LZZ1",
      station_icao: "LZZ2",
      role: "reference",
      note: "Valley station",
    },
    {
      id: "pin-2",
      aerodrome_icao: "LZZ1",
      station_icao: "ZZZZ",
      role: "taf",
    },
    {
      id: "pin-3",
      aerodrome_icao: "LZZ2",
      station_icao: "LZZ2",
      role: "own",
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderSettings(
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  }),
) {
  const view = render(
    <ThemeProvider defaultPreference="system">
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Toaster>
            <SettingsPage />
          </Toaster>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { ...view, queryClient };
}

describe("SettingsPage", () => {
  beforeEach(() => {
    setCsrfToken("settings-csrf-token");
    window.localStorage.clear();
    document.documentElement.classList.remove("dark");
    document.documentElement.removeAttribute("data-theme");
  });

  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("aborts the reads of the page when it is left", async () => {
    const signals = new Map<string, AbortSignal>();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn((input: RequestInfo | URL) => {
        const req = input as Request;
        signals.set(new URL(req.url).pathname, req.signal);
        return new Promise<Response>(() => {});
      }),
    });
    const { unmount } = renderSettings();
    const paths = [
      "/api/settings",
      "/api/aircraft/registrations",
      "/api/aircraft/types",
      "/api/station-pins",
    ];
    await waitFor(() => expect([...signals.keys()]).toEqual(expect.arrayContaining(paths)));
    unmount();
    for (const path of paths) {
      expect(signals.get(path)?.aborted, path).toBe(true);
    }
  });

  test("toggles theme and time display, clears display_name as empty string, marks unverified type in picker, and saves with CSRF", async () => {
    const user = userEvent.setup();
    let capturedPatch: SettingsPatch | null = null;
    let capturedCsrf: string | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/settings" && req.method === "GET") {
          return jsonResponse(INITIAL_SETTINGS);
        }
        if (url.pathname === "/api/settings" && req.method === "PATCH") {
          capturedCsrf = req.headers.get("X-CSRF-Token");
          const parsed: SettingsPatch = JSON.parse(await req.text());
          capturedPatch = parsed;
          return jsonResponse({
            ...INITIAL_SETTINGS,
            display_name: parsed.display_name === "" ? null : (parsed.display_name ?? null),
            theme: parsed.theme ?? INITIAL_SETTINGS.theme,
            time_display: parsed.time_display ?? INITIAL_SETTINGS.time_display,
            preferred_registration_id:
              "preferred_registration_id" in parsed
                ? parsed.preferred_registration_id
                : INITIAL_SETTINGS.preferred_registration_id,
          });
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypes("unverified"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(REGISTRATIONS);
        }
        if (url.pathname === "/api/station-pins") {
          return jsonResponse(STATION_PINS);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container } = renderSettings();

    const displayNameInput = await screen.findByLabelText("Display name");
    expect(displayNameInput).toHaveValue("Test Pilot");
    await user.clear(displayNameInput);

    expect(screen.getByTestId("time-display-preview")).toHaveTextContent("1200Z");

    await user.click(screen.getByRole("button", { name: "Dark" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    await user.click(screen.getByRole("button", { name: "UTC + Local (Vienna)" }));
    expect(screen.getByTestId("time-display-preview")).toHaveTextContent("1200Z (1300 LT)");

    expect(screen.getByLabelText("Window before ETD (minutes)")).toHaveAttribute(
      "placeholder",
      "Default: 15",
    );
    expect(screen.getByLabelText("Window after ETD (minutes)")).toHaveAttribute(
      "placeholder",
      "Default: 60",
    );
    expect(screen.getByText("Empty uses 15. At most 1,440.")).toBeInTheDocument();
    expect(screen.getByText("Empty uses 60. At most 1,440.")).toBeInTheDocument();
    expect(screen.getByText(/Station pins are currently read-only/i)).toBeInTheDocument();
    expect(screen.getByText("LZZ1")).toBeInTheDocument();
    expect(screen.getByText("Valley station")).toBeInTheDocument();
    expect(screen.getByText("ZZZZ")).toBeInTheDocument();

    const preferredSelect = screen.getByRole("combobox", { name: /Preferred aircraft/i });
    await waitFor(() => {
      expect(preferredSelect).toHaveTextContent("OE-TST1 (PA-28-TST)");
    });
    await user.click(preferredSelect);
    await user.click(
      await screen.findByRole("option", { name: "OE-TST2 (DA-40-TST, unverified)" }),
    );

    await user.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => {
      expect(capturedPatch).not.toBeNull();
    });

    expect(capturedCsrf).toBe("settings-csrf-token");
    expect(capturedPatch).toMatchObject({
      display_name: "",
      theme: "dark",
      time_display: "local",
      preferred_registration_id: "00000000-0000-4000-8000-000000000011",
    });

    // @base-ui/react/select injects visually-hidden aria-hidden inputs for form submission
    expect(container.querySelectorAll("[style]:not([aria-hidden='true'])")).toHaveLength(0);
  });

  test("clears the aircraft and the departure window with null, and sends nothing else", async () => {
    const user = userEvent.setup();
    let capturedPatch: SettingsPatch | null = null;
    const saved: Settings = {
      ...INITIAL_SETTINGS,
      etd_before_min_default: 30,
      etd_after_min_default: 90,
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(ME);
        }
        if (url.pathname === "/api/settings") {
          if (req.method === "PATCH") {
            capturedPatch = JSON.parse(await req.text());
          }
          return jsonResponse(saved);
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypes("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(REGISTRATIONS);
        }
        return jsonResponse({ has_more: false, items: [] });
      }),
    });

    renderSettings();

    const select = await screen.findByRole("combobox", { name: /Preferred aircraft/i });
    await waitFor(() => expect(select).toHaveTextContent("OE-TST1"));
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: /^None/ }));
    await user.clear(screen.getByLabelText(/before/i));
    await user.clear(screen.getByLabelText(/after/i));
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => expect(capturedPatch).not.toBeNull());
    expect(capturedPatch).toEqual({
      preferred_registration_id: null,
      etd_before_min_default: null,
      etd_after_min_default: null,
    });
  });

  const LINK_REFUSED =
    "Enter an https:// address with a host name, without user info, spaces or control characters, of at most 2048 bytes.";

  const LINK_MESSAGE = {
    severity: "error",
    code: "invalid_official_briefing_url",
    field: "official_briefing_url",
    message: "official_briefing_url must be an https address of at most 2048 bytes",
  };

  // the answer of the backend to a link which it does not store
  const refusedLink = (...others: object[]) =>
    jsonResponse({ message: "Unprocessable Entity", messages: [LINK_MESSAGE, ...others] }, 422);

  function serveSettings(patch: () => Response | Promise<Response>) {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input as Request;
        const { pathname } = new URL(req.url);
        if (pathname === "/api/settings" && req.method === "PATCH") return patch();
        if (pathname === "/api/me") return jsonResponse(ME);
        if (pathname === "/api/settings") return jsonResponse(INITIAL_SETTINGS);
        return jsonResponse({ has_more: false, items: [] });
      }),
    });
  }

  async function saveRefusedLink() {
    const user = userEvent.setup();
    const field = await screen.findByLabelText("Official briefing link");
    await user.type(field, "http://briefing.example.org");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"));
    return { user, field };
  }

  test("keeps a refused briefing link, says why at the field and goes there", async () => {
    serveSettings(() => refusedLink());
    renderSettings();

    const field = await screen.findByLabelText("Official briefing link");
    expect(field).toHaveAccessibleDescription(
      'Shown as the button "Official briefing". Leave empty to show no button. Starts with https://.',
    );
    await saveRefusedLink();

    expect(field).toHaveValue("http://briefing.example.org");
    expect(field).toHaveAccessibleDescription(expect.stringContaining(LINK_REFUSED));
    await waitFor(() => expect(field).toHaveFocus());
    const alerts = screen.getAllByRole("alert").map((alert) => alert.textContent);
    expect(alerts).toEqual([LINK_REFUSED, "Could not save settings."]);
  });

  test("drops the refusal of the briefing link once it is edited", async () => {
    serveSettings(() => refusedLink());
    renderSettings();
    const { user, field } = await saveRefusedLink();

    await user.type(field, "/");

    expect(field).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("keeps the other reasons of a refusal once the briefing link is edited", async () => {
    serveSettings(() =>
      refusedLink({
        severity: "error",
        code: "text_too_long",
        field: "display_name",
        message: "display_name is too long",
      }),
    );
    renderSettings();
    const { user, field } = await saveRefusedLink();

    await user.type(field, "/");

    expect(field).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not save settings.display_name: display_name is too long",
    );
    expect(screen.queryByText(LINK_REFUSED)).not.toBeInTheDocument();
  });

  test("drops the refusal of the briefing link with a later save which is not sent", async () => {
    serveSettings(() => refusedLink());
    renderSettings();
    const { user, field } = await saveRefusedLink();

    await user.clear(screen.getByLabelText(/before/i));
    await user.type(screen.getByLabelText(/before/i), "1.5");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Enter whole non-negative minutes");
    expect(field).toHaveAttribute("aria-invalid", "false");
  });

  test("leaves the focus where it went while the refused link was sent", async () => {
    let answer: (response: Response) => void = () => {};
    serveSettings(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    renderSettings();
    const outside = document.body.appendChild(document.createElement("button"));
    const user = userEvent.setup();
    const field = await screen.findByLabelText("Official briefing link");
    await user.type(field, "http://briefing.example.org");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    outside.focus();

    await act(async () => answer(refusedLink()));

    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"));
    expect(outside).toHaveFocus();
    outside.remove();
  });

  test("says why the briefing link was refused after the page was left", async () => {
    let answer: (response: Response) => void = () => {};
    serveSettings(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (isOpen: boolean) => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Toaster>{isOpen ? <SettingsPage /> : null}</Toaster>
        </AuthProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(tree(true));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Official briefing link"), "http://a.example.org");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    rerender(tree(false));
    await act(async () => answer(refusedLink()));

    expect(
      await screen.findByText(
        `Your settings were not saved. ${LINK_REFUSED} Correct them and save again.`,
      ),
    ).toBeInTheDocument();
  });

  test("omits preferred_registration_id when unchanged so inactive preferred aircraft does not block saving", async () => {
    const user = userEvent.setup();
    let capturedPatch: SettingsPatch | null = null;

    const inactiveRegs: RegistrationList = {
      ...REGISTRATIONS,
      items: [{ ...REGISTRATIONS.items[0], active: false }, REGISTRATIONS.items[1]],
      preferred_inactive: true,
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/settings" && req.method === "GET") {
          return jsonResponse(INITIAL_SETTINGS);
        }
        if (url.pathname === "/api/settings" && req.method === "PATCH") {
          capturedPatch = JSON.parse(await req.text());
          return jsonResponse({ ...INITIAL_SETTINGS, theme: "light" });
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypes("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(inactiveRegs);
        }
        if (url.pathname === "/api/station-pins") {
          return jsonResponse({ has_more: false, items: [] });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderSettings();

    await waitFor(() => {
      expect(
        screen.getByText(/previously preferred registration is inactive/i),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("No station pins configured yet.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Light" }));
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => {
      expect(capturedPatch).not.toBeNull();
    });
    expect(capturedPatch).not.toHaveProperty("preferred_registration_id");
    // nothing which was not changed is sent
    expect(capturedPatch).toEqual({ theme: "light" });
  });

  test("marks inactive preferred aircraft as unverified when its revision or aircraft type is unverified", async () => {
    const inactiveUnverifiedRegs: RegistrationList = {
      ...REGISTRATIONS,
      items: [
        {
          ...REGISTRATIONS.items[0],
          active: false,
          current_revision: {
            ...REGISTRATIONS.items[0].current_revision,
            status: "unverified",
            confirmed_at: null,
          },
        },
        REGISTRATIONS.items[1],
      ],
      preferred_inactive: true,
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/settings") {
          return jsonResponse(INITIAL_SETTINGS);
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypes("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(inactiveUnverifiedRegs);
        }
        if (url.pathname === "/api/station-pins") {
          return jsonResponse({ has_more: false, items: [] });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderSettings();

    const preferredSelect = await screen.findByRole("combobox", { name: /Preferred aircraft/i });
    await waitFor(() => {
      expect(preferredSelect).toHaveTextContent("OE-TST1 (PA-28-TST, inactive, unverified)");
    });
  });

  test("shows error and Retry when registrations query fails", async () => {
    const user = userEvent.setup();
    let failRegs = true;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/settings") {
          return jsonResponse(INITIAL_SETTINGS);
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypes("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          if (failRegs) {
            return jsonResponse({ message: "registrations unavailable" }, 503);
          }
          return jsonResponse(REGISTRATIONS);
        }
        if (url.pathname === "/api/station-pins") {
          return jsonResponse({ has_more: false, items: [] });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderSettings();

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Could not load the aircraft registrations. Please try again.",
      );
    });

    failRegs = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: /Preferred aircraft/i })).toBeInTheDocument();
    });
  });
});

describe("SettingsPage requests and reads", () => {
  afterEach(() => {
    setOnline(true, { notify: false });
    window.dispatchEvent(new Event("online"));
    toast.close();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  function stubApi(onWrite?: () => Promise<Response>) {
    const state = { writes: 0, bodies: [] as Promise<unknown>[], failing: new Set<string>() };
    const reads: Record<string, unknown> = {
      "/api/me": ME,
      "/api/settings": INITIAL_SETTINGS,
      "/api/aircraft/types": makeTypes(),
      "/api/aircraft/registrations": REGISTRATIONS,
      "/api/station-pins": STATION_PINS,
    };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (req.method !== "GET") {
          state.writes += 1;
          state.bodies.push(req.clone().json());
          return onWrite?.() ?? jsonResponse(INITIAL_SETTINGS);
        }
        return state.failing.has(pathname)
          ? jsonResponse({ message: "backend unavailable" }, 503)
          : jsonResponse(reads[pathname]);
      }),
    });
    return state;
  }

  function renderWithToggle(queryClient = createQueryClient()) {
    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <Toaster>
              <ThemeToggle queryClient={queryClient} />
              <SettingsPage />
            </Toaster>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );
  }

  function deferredWrites() {
    const writes: Array<(settings: Partial<Settings>, status?: number) => Promise<void>> = [];
    const state = stubApi(
      () =>
        new Promise<Response>((resolve) => {
          writes.push((settings, status) =>
            act(async () => resolve(jsonResponse({ ...INITIAL_SETTINGS, ...settings }, status))),
          );
        }),
    );
    return { state, writes };
  }

  const save = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole("button", { name: "Save settings" }));

  test.each(["succeeds", "fails"])(
    "shows and stores nothing when a save %s after the session ended",
    async (outcome) => {
      const user = userEvent.setup();
      let respond: (response: Response) => void = () => {};
      const state = stubApi(
        () =>
          new Promise<Response>((resolve) => {
            respond = resolve;
          }),
      );
      const { queryClient } = renderSettings();
      await save(user);
      await waitFor(() => expect(state.writes).toBe(1));
      const before = queryClient.getQueryData(SETTINGS_QUERY_KEY);

      act(() => resetSessionStores());
      respond(
        outcome === "fails"
          ? jsonResponse({ message: "refused by the server" }, 422)
          : jsonResponse({ ...INITIAL_SETTINGS, theme: "dark" }),
      );
      await screen.findByRole("button", { name: "Save settings" });
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

      expect(document.querySelector('[data-slot="toast"]')).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByText("Saved")).toBeNull();
      expect(queryClient.getQueryData(SETTINGS_QUERY_KEY)).toBe(before);
      expect(document.documentElement).not.toHaveClass("dark");
    },
  );

  test("leaves the theme of the device alone when the save did not change it", async () => {
    const user = userEvent.setup();
    const { writes } = deferredWrites();
    renderWithToggle();
    const name = await screen.findByLabelText("Display name");
    await user.click(screen.getByRole("button", { name: "Toggle dark" }));
    await writes[0]({ theme: "dark" });

    await user.type(name, "x");
    await save(user);
    await writes[1]({ theme: "system" });

    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(document.documentElement).toHaveClass("dark");
  });

  test("drops an unsaved theme choice of the page on a later one with the toggle", async () => {
    const user = userEvent.setup();
    const { state, writes } = deferredWrites();
    renderWithToggle();
    await user.click(await screen.findByRole("button", { name: "Light" }));

    await user.click(screen.getByRole("button", { name: "Toggle dark" }));
    await writes[0]({ theme: "dark" });
    await save(user);

    await waitFor(() => expect(state.writes).toBe(2));
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
    await writes[1]({ theme: "dark" });
    expect(document.documentElement).toHaveClass("dark");
  });

  test("does not let its answer overtake a later toggle save which is under way", async () => {
    const user = userEvent.setup();
    const { state, writes } = deferredWrites();
    renderWithToggle();
    await user.click(await screen.findByRole("button", { name: "Light" }));
    await save(user);
    await waitFor(() => expect(state.writes).toBe(1));
    await user.click(screen.getByRole("button", { name: "Toggle dark" }));
    await waitFor(() => expect(state.writes).toBe(2));

    await writes[0]({ theme: "light" });

    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(document.documentElement).toHaveClass("dark");
  });

  // an account which can be changed here as well as elsewhere
  function stubAccount() {
    const state = {
      account: INITIAL_SETTINGS,
      patches: [] as SettingsPatch[],
      isAnswering: true,
      lateRead: null as Promise<Settings> | null,
    };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input as Request;
        const { pathname } = new URL(req.url, window.location.origin);
        if (pathname === "/api/settings") {
          if (req.method === "PATCH") {
            state.patches.push(await req.json());
            if (!state.isAnswering) {
              return jsonResponse({ message: "no" }, 503);
            }
          } else if (state.lateRead !== null) {
            return jsonResponse(await state.lateRead);
          }
          return jsonResponse(state.account);
        }
        if (pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypes());
        }
        if (pathname === "/api/me") {
          return jsonResponse(ME);
        }
        return jsonResponse(pathname === "/api/station-pins" ? STATION_PINS : REGISTRATIONS);
      }),
    });
    return state;
  }

  const rename = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    const field = screen.getByLabelText("Display name");
    await user.clear(field);
    await user.type(field, name);
  };

  test("keeps a unit which was changed elsewhere when another one is changed here", async () => {
    const user = userEvent.setup();
    const state = stubAccount();
    const { queryClient } = renderSettings();
    await user.click(await screen.findByRole("combobox", { name: "Distance" }));
    await user.click(await screen.findByRole("option", { name: "Kilometers (km)" }));

    state.account = { ...INITIAL_SETTINGS, units: { ...INITIAL_SETTINGS.units, altitude: "m" } };
    await act(() => queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY }));

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Altitude" })).toHaveTextContent("Meters (m)"),
    );
    await save(user);
    await waitFor(() => expect(state.patches).toHaveLength(1));
    expect(state.patches[0]).toEqual({
      units: { ...INITIAL_SETTINGS.units, distance: "km", altitude: "m" },
    });
  });

  test("sends the fields of an unanswered save again, also when set back, until one is answered", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    const state = stubAccount();
    renderSettings();
    await screen.findByLabelText("Display name");

    state.isAnswering = false;
    await rename(user, "New Name");
    await save(user);
    await screen.findByRole("alert");
    await rename(user, "Test Pilot");
    await save(user);
    await waitFor(() => expect(state.patches).toHaveLength(2));
    state.isAnswering = true;
    await save(user);
    await screen.findByText("Saved");
    await save(user);
    await waitFor(() => expect(state.patches).toHaveLength(4));

    expect(state.patches).toEqual([
      { display_name: "New Name" },
      { display_name: "Test Pilot" },
      { display_name: "Test Pilot" },
      {},
    ]);
  });

  test("sends the field of an unanswered save again when a read shows the new value", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    const state = stubAccount();
    renderSettings(createQueryClient());
    await screen.findByLabelText("Display name");

    state.isAnswering = false;
    await rename(user, "New Name");
    state.account = { ...INITIAL_SETTINGS, display_name: "New Name" };
    await save(user);
    await screen.findByRole("alert");
    // changed elsewhere since: the page still shows the choice made here
    state.account = INITIAL_SETTINGS;
    state.isAnswering = true;
    expect(screen.getByLabelText("Display name")).toHaveValue("New Name");
    await save(user);
    await waitFor(() => expect(state.patches).toHaveLength(2));

    expect(state.patches[1]).toEqual({ display_name: "New Name" });
  });

  test("shows what was saved when a read from before the save answers late", async () => {
    const user = userEvent.setup();
    const state = stubAccount();
    const { queryClient } = renderSettings();
    await screen.findByLabelText("Display name");
    let answerRead: (settings: Settings) => void = () => {};
    state.lateRead = new Promise<Settings>((resolve) => {
      answerRead = resolve;
    });
    void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });

    await rename(user, "New Name");
    state.account = { ...INITIAL_SETTINGS, display_name: "New Name" };
    await save(user);
    await screen.findByText("Saved");
    answerRead(INITIAL_SETTINGS);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    expect(screen.getByLabelText("Display name")).toHaveValue("New Name");
  });

  test.each(["before", "after"])(
    "does not send the theme of an unanswered save again when the toggle was used %s its failure",
    async (when) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      const { state, writes } = deferredWrites();
      renderWithToggle();
      await user.click(await screen.findByRole("button", { name: "Light" }));
      await save(user);
      await waitFor(() => expect(state.writes).toBe(1));
      const toggle = async () => {
        await user.click(screen.getByRole("button", { name: "Toggle dark" }));
        await waitFor(() => expect(state.writes).toBe(2));
        await writes[1]({ theme: "dark" });
      };

      if (when === "before") {
        await toggle();
      }
      await writes[0]({}, 503);
      await screen.findByText(/the change may have been made/);
      if (when === "after") {
        await toggle();
      }
      await save(user);
      await waitFor(() => expect(state.writes).toBe(3));

      expect(document.documentElement).toHaveClass("dark");
      expect(await state.bodies[2]).toEqual({});
    },
  );

  test("says that aircraft types which were never read could not be loaded", async () => {
    const user = userEvent.setup();
    const state = stubApi();
    state.failing.add("/api/aircraft/types");
    renderSettings();

    const title = await screen.findByText("Could not load the aircraft types. Please try again.");
    expect(screen.queryByText("The data shown was loaded earlier.")).toBeNull();

    state.failing.clear();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(title).not.toBeInTheDocument());
  });

  test.each([
    ["the network drops", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a gateway gives up", async () => jsonResponse({ message: "no" }, 503)],
  ])("says that a save which %s may have been made", async (_name, answer) => {
    const user = userEvent.setup();
    stubApi(answer);
    renderSettings();

    await save(user);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server did not answer, so the change may have been made. Reload the page to check before you try again.",
    );
  });

  test("takes no save offline and never sends one later", async () => {
    const user = userEvent.setup();
    const state = stubApi();
    renderSettings(createQueryClient());
    await screen.findByRole("button", { name: "Save settings" });

    setOnline(false, { notify: false });
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    await save(user);

    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    setOnline(true, { notify: false });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(state.writes).toBe(0);
  });

  test.each([
    { path: "/api/settings", key: SETTINGS_QUERY_KEY, subject: "settings" },
    { path: "/api/aircraft/registrations", key: REGISTRATIONS_QUERY_KEY, subject: "aircraft list" },
    { path: "/api/station-pins", key: STATION_PINS_QUERY_KEY, subject: "station pins" },
  ])("keeps the $subject and edits when a read fails", async ({ path, key, subject }) => {
    const user = userEvent.setup();
    const state = stubApi();
    const { queryClient } = renderSettings();
    const name = await screen.findByLabelText("Display name");
    await user.clear(name);
    await user.type(name, "Unsaved Name");
    await screen.findByText("Valley station");

    state.failing.add(path);
    await act(() => queryClient.invalidateQueries({ queryKey: key }));

    const title = await screen.findByText(`Could not update the ${subject}.`);
    expect(screen.getByLabelText("Display name")).toHaveValue("Unsaved Name");
    expect(screen.getByRole("combobox", { name: /Preferred aircraft/i })).toBeInTheDocument();
    expect(screen.getByText("Valley station")).toBeInTheDocument();

    state.failing.clear();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(title).not.toBeInTheDocument());
  });

  test.each([
    [500, "Open Settings and save them again."],
    [401, "as your session expired. Sign in again and save them again."],
    [422, "boom. Correct them and save again."],
  ])(
    "locks the fields while the settings are saved, and reports a %i after leaving",
    async (status, message) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      let answer: (response: Response) => void = () => {};
      stubApi(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      );
      const { rerender, queryClient } = renderSettings();
      await save(user);
      await waitFor(() => expect(screen.getByLabelText("Display name")).toBeDisabled());

      rerender(
        <ThemeProvider defaultPreference="system">
          <QueryClientProvider client={queryClient}>
            <Toaster>{null}</Toaster>
          </QueryClientProvider>
        </ThemeProvider>,
      );
      await act(async () => answer(jsonResponse({ message: "boom" }, status)));

      await waitFor(() =>
        expect(document.querySelector('[data-slot="toast"]')).toHaveTextContent(message),
      );
    },
  );

  test("offers Retry when the station pins were never read", async () => {
    const user = userEvent.setup();
    const state = stubApi();
    state.failing.add("/api/station-pins");
    renderSettings();
    const title = await screen.findByText("Could not load the station pins. Please try again.");

    state.failing.clear();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Valley station")).toBeInTheDocument();
    expect(title).not.toBeInTheDocument();
  });
});

describe("a theme chosen on the settings page", () => {
  test("is not replaced by an older answer about the account", async () => {
    window.localStorage.clear();
    let checks = 0;
    let answerCheck = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input as Request;
        const { pathname } = new URL(request.url);
        if (pathname === "/api/me") {
          checks += 1;
          if (checks === 1) {
            return jsonResponse(ME);
          }
          return new Promise<Response>((resolve) => {
            answerCheck = () =>
              // an answer with another theme than the cached one, as after a change elsewhere
              resolve(jsonResponse({ ...ME, settings: INITIAL_SETTINGS }));
          });
        }
        if (pathname === "/api/settings") {
          return jsonResponse(
            request.method === "GET" ? INITIAL_SETTINGS : { ...INITIAL_SETTINGS, theme: "light" },
          );
        }
        return jsonResponse({ items: [] });
      }),
    });
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <ThemeProvider defaultPreference="system">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <Toaster>
              <SettingsPage />
            </Toaster>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );
    const root = document.documentElement;
    const choose = async (name: string) => {
      await user.click(await screen.findByRole("button", { name }));
    };
    await waitFor(() => expect(queryClient.getQueryData(["me"])).toBeDefined());
    await choose("Light");
    await user.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(checks).toBe(2));

    // the cached account has the saved settings before it is read again
    expect(queryClient.getQueryData<MeResponse>(["me"])?.settings.theme).toBe("light");
    await choose("Dark");
    await act(async () => answerCheck());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(root).toHaveAttribute("data-theme", "dark");
  });
});

describe("an aircraft with a name from right to left", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  });

  test("is closed off in the picker", async () => {
    const name = "\u05D0\u05D1";
    const registrations = {
      ...REGISTRATIONS,
      items: REGISTRATIONS.items.map((item) => ({ ...item, registration: name })),
    };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        if (path === "/api/aircraft/registrations") {
          return jsonResponse(registrations);
        }
        if (path === "/api/aircraft/types") {
          return jsonResponse(makeTypes());
        }
        if (path === "/api/me") {
          return jsonResponse(ME);
        }
        return jsonResponse(path === "/api/settings" ? INITIAL_SETTINGS : { items: [] });
      }),
    });

    renderSettings();

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: /Preferred aircraft/i })).toHaveTextContent(
        `\u2068${name}\u2069 (PA-28-TST)`,
      ),
    );
  });
});

describe("a read of the settings page which failed", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  const reads: Record<string, unknown> = {
    "/api/me": ME,
    "/api/settings": INITIAL_SETTINGS,
    "/api/aircraft/registrations": REGISTRATIONS,
    "/api/aircraft/types": makeTypes(),
    "/api/station-pins": STATION_PINS,
  };

  test.each([
    ["/api/settings", "Could not load the settings."],
    ["/api/aircraft/registrations", "Could not load the aircraft registrations. Please try again."],
    ["/api/aircraft/types", "Could not load the aircraft types. Please try again."],
    ["/api/station-pins", "Could not load the station pins. Please try again."],
  ])("keeps what it said while %s is read again", async (failing, message) => {
    let isHeld = false;
    let answer = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        if (path !== failing) {
          return jsonResponse(reads[path]);
        }
        if (!isHeld) {
          return jsonResponse({ message: "boom" }, 400);
        }
        return new Promise<Response>((resolve) => {
          answer = () => resolve(jsonResponse(reads[path]));
        });
      }),
    });
    renderSettings();
    const retry = await screen.findByRole("button", { name: "Retry" });
    isHeld = true;

    await userEvent.click(retry);

    expect(await screen.findByRole("button", { name: "Retrying..." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByText(message)).toBeInTheDocument();
    await act(async () => answer());
    await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Retry/ })).not.toBeInTheDocument();
  });

  const neverRead = [
    ["/api/settings", "settings", "Loading settings..."],
    ["/api/aircraft/registrations", "aircraft registrations", null],
    ["/api/aircraft/types", "aircraft types", null],
    ["/api/station-pins", "station pins", "Loading station pins..."],
  ] as const;

  test.each(neverRead)("says why %s has no Retry offline", async (failing, subject) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        return path === failing
          ? jsonResponse({ message: "boom" }, 400)
          : jsonResponse(reads[path]);
      }),
    });
    renderSettings();
    await screen.findByRole("button", { name: "Retry" });

    act(() => setOnline(false));

    expect(screen.getByText(`Offline. Reconnect to load the ${subject}.`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    act(() => setOnline(true));
  });

  test("says why the settings shown cannot be read again offline", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isFailing = false;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        return isFailing && path === "/api/settings"
          ? jsonResponse({ message: "boom" }, 400)
          : jsonResponse(reads[path]);
      }),
    });
    const { queryClient } = renderSettings();
    await screen.findByText("Valley station");
    isFailing = true;
    await act(() => queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY }));
    await screen.findByText("Could not update the settings.");

    act(() => setOnline(false));

    expect(
      screen.getByText(
        "Offline. Reconnect to update the settings. The data shown was loaded earlier.",
      ),
    ).toBeInTheDocument();
    act(() => setOnline(true));
  });

  test.each(neverRead)(
    "offers no Retry for %s after the session expired, and loads it once signed in again",
    async (failing, subject, loading) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let isSignedIn = true;
      let isExpiring = false;
      let isHeld = false;
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async (input: RequestInfo | URL) => {
          const path = new URL((input as Request).url).pathname;
          if (path === "/api/me") {
            return isSignedIn ? jsonResponse(ME) : jsonResponse({ message: "expired" }, 401);
          }
          if (path !== failing) {
            return jsonResponse(reads[path]);
          }
          if (isHeld) {
            return new Promise<Response>(() => {});
          }
          if (!isExpiring) {
            return jsonResponse({ message: "boom" }, 400);
          }
          isSignedIn = false;
          return jsonResponse({ message: "expired" }, 401);
        }),
      });
      renderSettings();
      const retry = await screen.findByRole("button", { name: "Retry" });
      isExpiring = true;
      await userEvent.click(retry);
      const message = `Could not load the ${subject}, as your session expired.`;
      await screen.findByText(message);
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();

      // signed in again in another tab, which this one notices on focus
      isHeld = true;
      isSignedIn = true;
      await act(async () => {});
      act(() => void window.dispatchEvent(new Event("focus")));

      await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
      if (loading) {
        expect(screen.getByText(loading)).toBeInTheDocument();
      }
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  test.each([
    ["/api/settings", "settings"],
    ["/api/aircraft/registrations", "aircraft list"],
    ["/api/station-pins", "station pins"],
  ])(
    "says nothing beside the data of %s while a new session reads it",
    async (failing, subject) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let isSignedIn = true;
      let isExpired = false;
      let isHeld = false;
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async (input: RequestInfo | URL) => {
          const path = new URL((input as Request).url).pathname;
          if (path === "/api/me") {
            return isSignedIn ? jsonResponse(ME) : jsonResponse({ message: "expired" }, 401);
          }
          if (path === failing && isHeld) {
            return new Promise<Response>(() => {});
          }
          if (path === failing && isExpired) {
            isSignedIn = false;
            return jsonResponse({ message: "expired" }, 401);
          }
          return jsonResponse(reads[path]);
        }),
      });
      const { queryClient } = renderSettings();
      await screen.findByText("Valley station");
      isExpired = true;
      // a check of the session which runs beside the read would confirm it
      await act(() =>
        queryClient.invalidateQueries({
          predicate: ({ queryKey }) => queryKey[0] !== ME_QUERY_KEY[0],
        }),
      );
      const message = `Could not update the ${subject}.`;
      await screen.findByText(message);
      // the session is known to have expired once nothing can be tried again
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument(),
      );

      // signed in again in another tab, which this one notices on focus
      isHeld = true;
      isSignedIn = true;
      await act(async () => {});
      act(() => void window.dispatchEvent(new Event("focus")));

      await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
    },
  );

  test("offers no Retry for the settings shown after the session expired", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isExpired = false;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        return isExpired && (path === "/api/me" || path === "/api/settings")
          ? jsonResponse({ message: "expired" }, 401)
          : jsonResponse(reads[path]);
      }),
    });
    const { queryClient } = renderSettings();
    await screen.findByText("Valley station");
    isExpired = true;

    await act(() => queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY }));

    await screen.findByText("Could not update the settings.");
    expect(screen.getByText("The data shown was loaded earlier.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument(),
    );
  });
});

describe("SettingsPage which cannot send or read", () => {
  const ABOUT = "About and Privacy";
  const READ_ONLY = "Shown read only, as of sign-in. Nothing can be changed.";

  afterEach(() => {
    setOnline(true);
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  function serve() {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const state = { isExpired: false, isBroken: false };
    const reads: Record<string, unknown> = {
      "/api/me": ME,
      "/api/settings": INITIAL_SETTINGS,
      "/api/aircraft/registrations": REGISTRATIONS,
      "/api/aircraft/types": makeTypes(),
      "/api/station-pins": STATION_PINS,
    };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        if (state.isExpired) {
          return jsonResponse({ message: "expired" }, 401);
        }
        return state.isBroken && path === "/api/settings"
          ? jsonResponse({ message: "boom" }, 400)
          : jsonResponse(reads[path]);
      }),
    });
    return state;
  }

  const save = () => screen.getByRole("button", { name: "Save settings" });

  test("disables only Save offline, and says why", async () => {
    serve();
    renderSettings();
    await screen.findByText("Valley station");

    act(() => setOnline(false));

    expect(screen.getByText("Offline. Reconnect to save settings.")).toBeInTheDocument();
    expect(screen.getByText("The settings shown were loaded earlier.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
    expect(save()).toHaveAccessibleDescription("Reconnect to save.");
    expect(screen.getByLabelText("Display name")).toBeEnabled();
  });

  test("disables Save after the session expired, without an offline notice", async () => {
    const state = serve();
    const { queryClient } = renderSettings();
    await screen.findByText("Valley station");
    state.isExpired = true;

    await act(() => queryClient.invalidateQueries());

    await waitFor(() => expect(save()).toBeDisabled());
    expect(save()).toHaveAccessibleDescription("Sign in again to save.");
    expect(screen.queryByText("Offline. Reconnect to save settings.")).not.toBeInTheDocument();
  });

  test("shows settings which cannot be read as of sign-in, read only", async () => {
    const state = serve();
    state.isBroken = true;
    renderSettings();

    expect(await screen.findByLabelText("Display name")).toHaveValue("Test Pilot");
    expect(screen.getByLabelText("Display name")).toBeDisabled();
    expect(save()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the settings.");
    expect(screen.getByText(READ_ONLY)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(screen.getByRole("link", { name: ABOUT })).toBeInTheDocument();

    state.isBroken = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByLabelText("Display name")).toBeEnabled());
    expect(screen.queryByText(READ_ONLY)).not.toBeInTheDocument();
  });

  test("shows settings which were never read offline, without a Retry", async () => {
    const state = serve();
    state.isBroken = true;
    renderSettings();
    await screen.findByText(READ_ONLY);

    act(() => setOnline(false));

    expect(screen.getByRole("alert")).toHaveTextContent("Offline. Reconnect to load the settings.");
    expect(screen.getByText(READ_ONLY)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Display name")).toBeDisabled();
    expect(screen.getByRole("link", { name: ABOUT })).toBeInTheDocument();
  });
});
