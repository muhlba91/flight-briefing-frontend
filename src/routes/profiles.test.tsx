import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type {
  AircraftTypeList,
  AircraftTypeUpdate,
  AircraftTypeUpsert,
  ImportResponse,
  MeResponse,
  PersonalMinimaResponse,
  PersonalMinimaUpdate,
  PilotProfileResponse,
  PilotProfileUpdate,
  RegistrationList,
  RegistrationUpsert,
  SettingsPatch,
} from "@/api";
import { client } from "@/api/client.gen";
import { MAX_IMPORT_BYTES } from "@/components/profiles/import-dialog";
import { Toaster, toast } from "@/components/ui/toast";
import { setCsrfToken, setRequestTimeoutMs } from "@/lib/api-client";
import { AuthProvider, resetSessionStores } from "@/lib/auth";
import {
  AIRCRAFT_TYPES_QUERY_KEY,
  FLIGHTS_QUERY_KEY,
  flightDetailQueryKey,
  PERSONAL_MINIMA_QUERY_KEY,
  PILOT_PROFILE_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
} from "@/lib/query-keys";
import { ProfilesPage } from "@/routes/profiles";
import { makeCruiseType } from "@/test/cruise";
import { setOnline } from "@/test/online";

const ME_FIXTURE: MeResponse = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "profiles-csrf-token",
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
  has_unverified_aircraft: true,
  default_seed_status: "ok",
  default_seed_valid_to: "2999-12-31",
};

const PILOT_FIXTURE: PilotProfileResponse = {
  id: "pilot-rev-1",
  rev_no: 1,
  data: { home_base: "LZZ1", night_vfr_privilege: false },
  data_hash: "pilot-hash-1",
  created_at: "2026-12-18T10:00:00Z",
  messages: [],
};

const MINIMA_FIXTURE: PersonalMinimaResponse = {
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
      fuel_margins: {
        contingency_pct: 5,
        extra_margin_min: 0,
        final_reserve_min: 30,
      },
    },
    data_hash: "minima-hash-1",
    created_at: "2026-12-18T10:00:00Z",
  },
  diff_from_previous: [],
  messages: [],
};

function makeTypesFixture(status: "confirmed" | "unverified" = "confirmed"): AircraftTypeList {
  return {
    items: [
      {
        id: "type-1",
        code: "PA-28-TST",
        name: "PA-28 Test Trainer",
        current_revision: {
          id: "type-rev-1",
          rev_no: 1,
          data: {
            limitations: { max_demonstrated_crosswind_kt: 17, mtow_kg: 1150 },
            fuel: { total_l: 180, unusable_l: 8, usable_l: 172 },
            cruise_default: { tas_kt: 112, fuel_flow_l_h: 34 },
          },
          data_hash: "type-hash-1",
          status,
          confirmed_at: status === "confirmed" ? "2026-12-18T10:05:00Z" : null,
          created_at: "2026-12-18T10:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
      },
    ],
  };
}

function makeRegistrationsFixture(
  status: "unverified" | "confirmed" = "unverified",
): RegistrationList {
  return {
    items: [
      {
        id: "reg-1",
        registration: "OE-TST1",
        type_id: "type-1",
        type_code: "PA-28-TST",
        type_name: "PA-28 Test Trainer",
        active: true,
        is_preferred: false,
        preferred_perf_options: null,
        current_revision: {
          id: "reg-rev-3",
          rev_no: 3,
          data: {
            fuel_flow_factor_pct: 7,
            weight_and_balance: { empty_mass_kg: 730, empty_arm_m: 2.21 },
          },
          data_hash: "reg-hash-3",
          status,
          confirmed_at: status === "confirmed" ? "2026-12-19T12:00:00Z" : null,
          created_at: "2026-12-19T10:00:00Z",
        },
        previous_revision: {
          id: "reg-rev-2",
          rev_no: 2,
          data: {
            fuel_flow_factor_pct: 7,
            weight_and_balance: { empty_mass_kg: 730, empty_arm_m: 2.21 },
          },
          data_hash: "reg-hash-2",
          status: "unverified",
          confirmed_at: null,
          created_at: "2026-12-19T09:00:00Z",
        },
        last_confirmed_revision: {
          id: "reg-rev-1",
          rev_no: 1,
          data: {
            fuel_flow_factor_pct: 5,
            weight_and_balance: { empty_mass_kg: 725, empty_arm_m: 2.21 },
          },
          data_hash: "reg-hash-1",
          status: "confirmed",
          confirmed_at: "2026-12-18T10:05:00Z",
          created_at: "2026-12-18T10:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [
          { path: "fuel_flow_factor_pct", old_value: 5, new_value: 7 },
          { path: "weight_and_balance.empty_mass_kg", old_value: 725, new_value: 730 },
        ],
        messages: [],
      },
      {
        id: "reg-2",
        registration: "OE-TST2",
        type_id: "type-1",
        type_code: "PA-28-TST",
        type_name: "PA-28 Test Trainer",
        active: false,
        is_preferred: false,
        preferred_perf_options: null,
        current_revision: {
          id: "reg-rev-20",
          rev_no: 1,
          data: { weight_and_balance: { empty_mass_kg: 720, empty_arm_m: 2.2 } },
          data_hash: "reg-hash-20",
          status: "confirmed",
          confirmed_at: "2026-12-18T10:05:00Z",
          created_at: "2026-12-18T10:00:00Z",
        },
        diff_from_previous: [],
        diff_from_last_confirmed: [],
        messages: [],
      },
    ],
    preferred_registration_id: null,
    resolved_registration_id: null,
    resolution_source: "none",
    preferred_inactive: false,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderProfiles(
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  }),
  props: Parameters<typeof ProfilesPage>[0] = {},
) {
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Toaster>
          <ProfilesPage {...props} />
        </Toaster>
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

describe("ProfilesPage", () => {
  beforeEach(() => {
    setCsrfToken(null);
  });

  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("confirms by revision showing all values and diff since last_confirmed_revision, and stars active registration", async () => {
    const user = userEvent.setup();
    let regStatus: "unverified" | "confirmed" = "unverified";
    let confirmPath = "";
    let preferredPatch: SettingsPatch | null = null;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse({
            ...ME_FIXTURE,
            has_unverified_aircraft: regStatus === "unverified",
          });
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrationsFixture(regStatus));
        }
        if (
          url.pathname === "/api/aircraft/registrations/reg-1/revisions/3/confirm" &&
          req.method === "POST"
        ) {
          confirmPath = url.pathname;
          regStatus = "confirmed";
          return jsonResponse(makeRegistrationsFixture("confirmed").items[0]);
        }
        if (url.pathname === "/api/settings" && req.method === "PATCH") {
          preferredPatch = JSON.parse(await req.text());
          return jsonResponse({
            ...ME_FIXTURE.settings,
            preferred_registration_id: preferredPatch?.preferred_registration_id ?? null,
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const { container, queryClient } = renderProfiles();
    const cancel = vi.spyOn(queryClient, "cancelQueries");

    await waitFor(() => {
      expect(screen.getAllByText(/Aircraft profile unverified/i).length).toBeGreaterThanOrEqual(1);
    });

    const tabList = screen.getByRole("tablist");
    expect(tabList.className).toContain("group-data-horizontal/tabs:h-auto");

    expect(
      screen.getByRole("button", { name: "Set OE-TST2 as preferred aircraft" }),
    ).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Set OE-TST1 as preferred aircraft" }));
    await waitFor(() => {
      expect(preferredPatch).toEqual({ preferred_registration_id: "reg-1" });
    });
    // a read of the settings from before the save is ended
    await waitFor(() => expect(cancel).toHaveBeenCalledWith({ queryKey: ["settings"] }));

    const reviewButtons = screen.getAllByRole("button", { name: "Review" });
    await user.click(reviewButtons[0]);

    const dialog = await screen.findByRole("dialog", { name: /Review & confirm OE-TST1/i });
    expect(
      within(dialog).getByText(/Highlighting 2 changes since last confirmed revision \(rev 1\)/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Empty mass (kg)")).toBeInTheDocument();
    expect(within(dialog).getByText("725")).toBeInTheDocument();
    expect(within(dialog).getByText("730")).toBeInTheDocument();
    expect(within(dialog).getByText("Empty arm (m)")).toBeInTheDocument();
    expect(within(dialog).getAllByText("2.21").length).toBeGreaterThanOrEqual(1);

    await user.click(within(dialog).getByRole("button", { name: "Confirm against POH" }));

    await waitFor(() => {
      expect(confirmPath).toBe("/api/aircraft/registrations/reg-1/revisions/3/confirm");
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /Review & confirm OE-TST1/i }),
      ).not.toBeInTheDocument();
    });

    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("marks registration as unverified when its aircraft type is unverified and handles 409 on confirm", async () => {
    const user = userEvent.setup();

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(ME_FIXTURE);
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("unverified"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrationsFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/types/type-1/revisions/1/confirm") {
          return jsonResponse({ message: "stale revision", code: "revision_not_confirmable" }, 409);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    const reviewTypeButtons = await screen.findAllByRole("button", { name: "Review type" });
    expect(reviewTypeButtons.length).toBeGreaterThanOrEqual(1);

    await user.click(reviewTypeButtons[0]);
    const dialog = await screen.findByRole("dialog", { name: /Review & confirm PA-28-TST/i });
    expect(
      within(dialog).getByText(/No previously confirmed revision exists/i),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Confirm against POH" }));

    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "This revision was already confirmed or replaced. Reload and review the latest revision.",
      );
    });
    expect(within(dialog).getByRole("button", { name: "Reload latest" })).toBeInTheDocument();
  });

  test("shows all values and matching note when current revision matches last_confirmed_revision", async () => {
    const user = userEvent.setup();
    const regs = makeRegistrationsFixture("unverified");
    regs.items[0].last_confirmed_revision = {
      ...regs.items[0].current_revision,
      id: "reg-rev-2",
      rev_no: 2,
      status: "confirmed",
      confirmed_at: "2026-12-18T12:00:00Z",
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(ME_FIXTURE);
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(regs);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    const reviewButtons = await screen.findAllByRole("button", { name: "Review" });
    await user.click(reviewButtons[0]);

    const dialog = await screen.findByRole("dialog", { name: /Review & confirm OE-TST1/i });
    expect(
      within(dialog).getByText(/All values match the last confirmed revision \(rev 2\)/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Empty mass (kg)")).toBeInTheDocument();
    expect(within(dialog).getAllByText("730").length).toBeGreaterThanOrEqual(1);
  });

  test("gates deleting registrations and aircraft types behind named confirmation dialogs and surfaces 409 blocking registrations", async () => {
    const user = userEvent.setup();
    let deletedRegId: string | null = null;
    let regs = makeRegistrationsFixture("confirmed");

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse({ ...ME_FIXTURE, has_unverified_aircraft: false });
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(regs);
        }
        if (url.pathname === "/api/aircraft/types/type-1" && req.method === "DELETE") {
          return jsonResponse(
            {
              message: "Conflict",
              code: "aircraft_type_in_use",
              registrations: ["OE-TST1", "OE-TST2"],
            },
            409,
          );
        }
        if (url.pathname === "/api/aircraft/registrations/reg-1" && req.method === "DELETE") {
          deletedRegId = "reg-1";
          regs = { ...regs, items: regs.items.filter((item) => item.id !== "reg-1") };
          return new Response(null, { status: 204 });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    const deleteTypeBtn = await screen.findByRole("button", { name: "Delete PA-28-TST" });
    await user.click(deleteTypeBtn);

    const typeDialog = await screen.findByRole("dialog", {
      name: /Delete PA-28-TST: PA-28 Test Trainer/i,
    });
    await user.click(within(typeDialog).getByRole("button", { name: "Delete aircraft type" }));

    await waitFor(() => {
      expect(within(typeDialog).getByRole("alert")).toHaveTextContent("OE-TST1");
    });
    expect(within(typeDialog).getByRole("alert")).toHaveTextContent("OE-TST2");
    expect(within(typeDialog).getByRole("alert").closest('[data-slot="dialog-body"]')).toBeNull();
    expect(within(typeDialog).getByRole("alert")).toHaveTextContent(
      "Cannot delete this aircraft type while registrations still reference it.",
    );
    await user.click(within(typeDialog).getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Delete OE-TST1" }));
    const regDialog = await screen.findByRole("dialog", { name: "Delete OE-TST1" });
    await user.click(within(regDialog).getByRole("button", { name: "Delete registration" }));

    await waitFor(() => {
      expect(deletedRegId).toBe("reg-1");
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Delete OE-TST1" })).not.toBeInTheDocument();
    });
  });

  test("starts create forms blank with no invented defaults, sends base_rev_no on edit, and renders direct-save warnings", async () => {
    const user = userEvent.setup();
    const createdTypes: AircraftTypeUpsert[] = [];
    const updatedTypes: AircraftTypeUpdate[] = [];
    const createdRegs: RegistrationUpsert[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse({ ...ME_FIXTURE, has_unverified_aircraft: false });
        }
        if (url.pathname === "/api/aircraft/types" && req.method === "GET") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/types" && req.method === "POST") {
          const parsed: AircraftTypeUpsert = JSON.parse(await req.text());
          createdTypes.push(parsed);
          return jsonResponse(
            {
              ...makeTypesFixture("unverified").items[0],
              id: "type-2",
              code: parsed.code,
              name: parsed.name,
              messages: [
                {
                  severity: "warning",
                  code: "high_cruise_tas",
                  field: "cruise_default.tas_kt",
                  message: "Cruise TAS is high for category",
                },
              ],
            },
            201,
          );
        }
        if (url.pathname === "/api/aircraft/types/type-1" && req.method === "PUT") {
          const parsed: AircraftTypeUpdate = JSON.parse(await req.text());
          updatedTypes.push(parsed);
          return jsonResponse(makeTypesFixture("unverified").items[0]);
        }
        if (url.pathname === "/api/aircraft/registrations" && req.method === "GET") {
          return jsonResponse(makeRegistrationsFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations" && req.method === "POST") {
          const parsed: RegistrationUpsert = JSON.parse(await req.text());
          createdRegs.push(parsed);
          return jsonResponse(makeRegistrationsFixture("unverified").items[0], 201);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    await user.click(await screen.findByRole("button", { name: "Add aircraft type" }));
    const createTypeDialog = await screen.findByRole("dialog", { name: "Add aircraft type" });

    expect(within(createTypeDialog).getByLabelText("Max crosswind (kt)")).toHaveValue(null);
    expect(within(createTypeDialog).getByLabelText("MTOW (kg)")).toHaveValue(null);
    expect(within(createTypeDialog).getByLabelText("Total fuel (l)")).toHaveValue(null);
    expect(within(createTypeDialog).getByLabelText("Cruise TAS (kt)")).toHaveValue(null);

    await user.type(within(createTypeDialog).getByLabelText("Type code"), "TST-200");
    await user.type(within(createTypeDialog).getByLabelText("Display name"), "Test 200");
    await user.type(within(createTypeDialog).getByLabelText("Max crosswind (kt)"), "14");
    await user.type(within(createTypeDialog).getByLabelText("MTOW (kg)"), "1050");
    await user.type(within(createTypeDialog).getByLabelText("Total fuel (l)"), "140");
    await user.type(within(createTypeDialog).getByLabelText("Usable fuel (l)"), "135");
    await user.type(within(createTypeDialog).getByLabelText("Unusable fuel (l)"), "5");
    await user.type(within(createTypeDialog).getByLabelText("Cruise TAS (kt)"), "105");
    await user.type(within(createTypeDialog).getByLabelText("Cruise fuel flow (l/h)"), "28");
    await user.click(within(createTypeDialog).getByRole("button", { name: "Save aircraft type" }));

    await waitFor(() => {
      expect(createdTypes).toHaveLength(1);
    });
    expect(createdTypes[0]?.data.fuel.fuel_density_kg_per_l).toBeUndefined();
    expect(createdTypes[0]?.data.fuel.taxi_fuel_l).toBeUndefined();
    expect(createdTypes[0]?.data.cruise_default.reference_pressure_alt_ft).toBeUndefined();
    expect(createdTypes[0]?.data.cruise_default.wheel_fairings_installed).toBeUndefined();
    expect(
      screen.getByText("Cruise TAS (kt): Cruise TAS is high for category"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit PA-28-TST" }));
    const editTypeDialog = await screen.findByRole("dialog", { name: "Edit PA-28-TST" });
    await user.click(within(editTypeDialog).getByRole("button", { name: "Save aircraft type" }));
    await waitFor(() => {
      expect(updatedTypes[0]?.base_rev_no).toBe(1);
    });

    await user.click(screen.getByRole("button", { name: "Add registration" }));
    const createRegDialog = await screen.findByRole("dialog", {
      name: "Add aircraft registration",
    });
    expect(within(createRegDialog).getByLabelText("Empty mass (kg)")).toHaveValue(null);
    expect(within(createRegDialog).getByLabelText("Empty arm (m)")).toHaveValue(null);
    expect(within(createRegDialog).getByLabelText("Fuel-flow factor (%, optional)")).toHaveValue(
      "",
    );

    await user.type(within(createRegDialog).getByLabelText("Registration"), "OE-TST9");
    await user.click(within(createRegDialog).getByRole("combobox", { name: "Aircraft type" }));
    await user.click(await screen.findByRole("option", { name: "PA-28-TST (PA-28 Test Trainer)" }));
    await user.type(within(createRegDialog).getByLabelText("Empty mass (kg)"), "710");
    await user.type(within(createRegDialog).getByLabelText("Empty arm (m)"), "2.18");
    await user.click(within(createRegDialog).getByRole("button", { name: "Save registration" }));

    await waitFor(() => {
      expect(createdRegs).toHaveLength(1);
    });
    expect(createdRegs[0]?.data.fuel_flow_factor_pct).toBeUndefined();
    expect(createdRegs[0]?.data.weight_and_balance.weighing_date).toBeUndefined();
  });

  test("validates integer vs float minima fields inline, sends base_rev_no, and handles 409 conflicts", async () => {
    const user = userEvent.setup();
    let submittedMinima: PersonalMinimaUpdate | null = null;
    let shouldConflict = false;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse({ ...ME_FIXTURE, has_unverified_aircraft: false });
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrationsFixture("confirmed"));
        }
        if (url.pathname === "/api/profiles/minima" && req.method === "GET") {
          return jsonResponse(MINIMA_FIXTURE);
        }
        if (url.pathname === "/api/profiles/minima" && req.method === "PUT") {
          if (shouldConflict) {
            return jsonResponse({ message: "revision conflict", code: "stale_revision" }, 409);
          }
          submittedMinima = JSON.parse(await req.text());
          return jsonResponse({
            current: {
              ...MINIMA_FIXTURE.current,
              id: "minima-rev-2",
              rev_no: 2,
              data: {
                personal_minima: submittedMinima?.personal_minima,
                fuel_margins: submittedMinima?.fuel_margins,
              },
            },
            previous: MINIMA_FIXTURE.current,
            diff_from_previous: [
              {
                path: "personal_minima.ceiling_aal_green_min_ft",
                old_value: 2500,
                new_value: 3000,
              },
            ],
            messages: [
              {
                severity: "warning",
                code: "high_ceiling_min",
                field: "personal_minima.ceiling_aal_green_min_ft",
                message: "Ceiling minimum is conservative",
              },
            ],
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    await user.click(screen.getByRole("tab", { name: "Personal Minima" }));

    const ceilingInput = await screen.findByLabelText("Ceiling minimum (ft AAL)");
    const saveButton = screen.getByRole("button", { name: "Save minima revision" });
    expect(saveButton).toBeDisabled();

    await user.clear(ceilingInput);
    await user.type(ceilingInput, "2500.5");
    expect(screen.getByText("Enter a whole number.")).toBeInTheDocument();
    expect(saveButton).toBeDisabled();

    await user.clear(ceilingInput);
    await user.type(ceilingInput, "3000");

    const diffSection = screen.getByRole("region", { name: "Diff before saving" });
    expect(within(diffSection).getByText("Ceiling minimum (ft AAL)")).toBeInTheDocument();
    expect(within(diffSection).getByText("2500")).toBeInTheDocument();
    expect(within(diffSection).getByText("3000")).toBeInTheDocument();
    expect(saveButton).toBeEnabled();

    shouldConflict = true;
    await user.click(saveButton);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/updated elsewhere/i);
    });
    expect(screen.getByRole("button", { name: "Reload latest" })).toBeInTheDocument();

    shouldConflict = false;
    await user.click(saveButton);

    await waitFor(() => {
      expect(submittedMinima?.base_rev_no).toBe(1);
      expect(submittedMinima?.personal_minima.ceiling_aal_green_min_ft).toBe(3000);
    });
    expect(
      screen.getByText("Ceiling minimum (ft AAL): Ceiling minimum is conservative"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss warnings" }));
    expect(screen.queryByText("high_ceiling_min")).not.toBeInTheDocument();
  });

  test("says that no check uses the night privilege yet", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        return jsonResponse(READS[pathname]?.() ?? { message: "not found" });
      }),
    });
    const user = userEvent.setup();
    renderProfiles();

    await openTab(user, "Pilot Profile");

    expect(
      await screen.findByRole("checkbox", { name: "Night VFR privilege held" }),
    ).toHaveAccessibleDescription("Night VFR privilege is stored; no check uses it yet.");
  });

  test("sends base_rev_no on pilot profile save and handles 409 conflict", async () => {
    const user = userEvent.setup();
    const pilotPayloads: PilotProfileUpdate[] = [];
    let shouldConflict = true;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse({ ...ME_FIXTURE, has_unverified_aircraft: false });
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrationsFixture("confirmed"));
        }
        if (url.pathname === "/api/profiles/pilot" && req.method === "GET") {
          return jsonResponse(PILOT_FIXTURE);
        }
        if (url.pathname === "/api/profiles/pilot" && req.method === "PUT") {
          const parsed: PilotProfileUpdate = JSON.parse(await req.text());
          pilotPayloads.push(parsed);
          if (shouldConflict) {
            return jsonResponse({ message: "revision conflict", code: "stale_revision" }, 409);
          }
          return jsonResponse({
            ...PILOT_FIXTURE,
            rev_no: 2,
            data: {
              home_base: parsed.home_base ?? null,
              night_vfr_privilege: parsed.night_vfr_privilege,
            },
            messages: [
              {
                severity: "warning",
                code: "unknown_home_base",
                field: "home_base",
                message: "Home base not in active seed",
              },
            ],
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    await user.click(screen.getByRole("tab", { name: "Pilot Profile" }));
    const homeBaseInput = await screen.findByLabelText("Home base (ICAO)");
    await user.clear(homeBaseInput);
    await user.type(homeBaseInput, "LZZ2");

    await user.click(screen.getByRole("button", { name: "Save pilot profile" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/updated elsewhere/i);
    });
    expect(pilotPayloads[0]?.base_rev_no).toBe(1);

    shouldConflict = false;
    await user.click(screen.getByRole("button", { name: "Save pilot profile" }));
    await waitFor(() => {
      expect(
        screen.getByText("Home base (ICAO): Home base not in active seed"),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Dismiss warnings" }));
    expect(
      screen.queryByText("Home base (ICAO): Home base not in active seed"),
    ).not.toBeInTheDocument();
  });

  test("re-enables Submit after editing following a 409 conflict on aircraft type and registration edits", async () => {
    const user = userEvent.setup();
    let typeConflict = true;
    let regConflict = true;
    const typePutCodes: string[] = [];
    const regPutCallsigns: string[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse({ ...ME_FIXTURE, has_unverified_aircraft: false });
        }
        if (url.pathname === "/api/aircraft/types" && req.method === "GET") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/types/type-1" && req.method === "PUT") {
          const body: AircraftTypeUpdate = JSON.parse(await req.text());
          typePutCodes.push(body.code);
          if (typeConflict) {
            return jsonResponse(
              { message: "duplicate code", code: "duplicate_aircraft_type_code" },
              409,
            );
          }
          return jsonResponse({ ...makeTypesFixture("unverified").items[0], code: body.code });
        }
        if (url.pathname === "/api/aircraft/registrations" && req.method === "GET") {
          return jsonResponse(makeRegistrationsFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations/reg-1" && req.method === "PUT") {
          const body = JSON.parse(await req.text()) as { registration: string };
          regPutCallsigns.push(body.registration);
          if (regConflict) {
            return jsonResponse(
              { message: "duplicate registration", code: "duplicate_registration" },
              409,
            );
          }
          return jsonResponse({
            ...makeRegistrationsFixture("unverified").items[0],
            registration: body.registration,
          });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    await user.click(await screen.findByRole("button", { name: "Edit PA-28-TST" }));
    const typeDialog = await screen.findByRole("dialog", { name: "Edit PA-28-TST" });
    const saveTypeBtn = within(typeDialog).getByRole("button", { name: "Save aircraft type" });

    await user.click(saveTypeBtn);
    await waitFor(() => {
      expect(within(typeDialog).getByRole("alert")).toHaveTextContent(
        "Could not save: another aircraft type already uses this code. Change the code to save.",
      );
    });
    expect(saveTypeBtn).toBeDisabled();
    expect(within(typeDialog).queryByRole("button", { name: "Reload latest" })).toBeNull();

    const codeInput = within(typeDialog).getByLabelText("Type code");
    await user.clear(codeInput);
    await user.type(codeInput, "PA-28-ALT");
    expect(saveTypeBtn).toBeEnabled();

    typeConflict = false;
    await user.click(saveTypeBtn);
    await waitFor(() => {
      expect(typePutCodes).toEqual(["PA-28-TST", "PA-28-ALT"]);
    });

    await user.click(screen.getByRole("button", { name: "Edit OE-TST1" }));
    const regDialog = await screen.findByRole("dialog", { name: "Edit OE-TST1" });
    const saveRegBtn = within(regDialog).getByRole("button", { name: "Save registration" });

    await user.click(saveRegBtn);
    await waitFor(() => {
      expect(within(regDialog).getByRole("alert")).toHaveTextContent(
        "Could not save: another aircraft already uses this registration. Change it to save.",
      );
    });
    expect(saveRegBtn).toBeDisabled();

    const regInput = within(regDialog).getByLabelText("Registration");
    await user.clear(regInput);
    await user.type(regInput, "OE-TST8");
    expect(saveRegBtn).toBeEnabled();

    regConflict = false;
    await user.click(saveRegBtn);
    await waitFor(() => {
      expect(regPutCallsigns).toEqual(["OE-TST1", "OE-TST8"]);
    });
  });

  test("keeps an edit of an older revision disabled until it is reloaded", async () => {
    const user = userEvent.setup();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (req.method === "PUT") {
          return jsonResponse({ message: "Conflict", code: "stale_revision" }, 409);
        }
        if (pathname === "/api/me") {
          return jsonResponse({ ...ME_FIXTURE, has_unverified_aircraft: false });
        }
        if (pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrationsFixture("confirmed"));
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });
    renderProfiles();
    await user.click(await screen.findByRole("button", { name: "Edit PA-28-TST" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit PA-28-TST" });
    const save = within(dialog).getByRole("button", { name: "Save aircraft type" });

    await user.click(save);

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Could not save: this aircraft type was updated elsewhere. Reload the latest revision before saving again.",
    );
    await user.type(within(dialog).getByLabelText("Type code"), "X");
    expect(save).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Reload latest" })).toBeEnabled();
  });

  test("allows unstarring an inactive preferred registration while keeping non-preferred inactive ones disabled", async () => {
    const user = userEvent.setup();
    let capturedPatch: SettingsPatch | null = null;
    const regs = makeRegistrationsFixture("confirmed");
    regs.items[1] = { ...regs.items[1], active: false, is_preferred: true };
    regs.preferred_registration_id = regs.items[1].id;
    regs.preferred_inactive = true;

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse({ ...ME_FIXTURE, has_unverified_aircraft: false });
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(regs);
        }
        if (url.pathname === "/api/settings" && req.method === "PATCH") {
          capturedPatch = JSON.parse(await req.text());
          return jsonResponse({ ...ME_FIXTURE.settings, preferred_registration_id: null });
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    const unstarButton = await screen.findByRole("button", {
      name: "Remove OE-TST2 as preferred aircraft",
    });
    expect(unstarButton).toBeEnabled();
    await user.click(unstarButton);

    await waitFor(() => {
      expect(capturedPatch).toEqual({ preferred_registration_id: null });
    });
  });

  test("imports YAML, enforces 1 MiB limit on pasted text, and resets dialog state on close", async () => {
    const user = userEvent.setup();
    let importCalls = 0;

    const importResult: ImportResponse = {
      import_id: "imp-1",
      kind: "aircraft_type",
      result: "ok",
      file_sha256: "abcdef1234567890abcdef1234567890",
      messages: [
        {
          severity: "warning",
          code: "unusual_crosswind_limit",
          field: "limitations.max_demonstrated_crosswind_kt",
          message: "Crosswind limit is unusual for SEP",
        },
      ],
      revision: {
        id: "rev-2",
        rev_no: 2,
        data_hash: "hash-2",
        status: "unverified",
        confirmed_at: null,
      },
      diff_from_previous: [
        {
          path: "limitations.max_demonstrated_crosswind_kt",
          old_value: null,
          new_value: 18,
        },
      ],
    };

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/me") {
          return jsonResponse(ME_FIXTURE);
        }
        if (url.pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (url.pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrationsFixture("confirmed"));
        }
        if (url.pathname === "/api/imports" && req.method === "POST") {
          importCalls += 1;
          return jsonResponse(importResult);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    renderProfiles();

    await user.click(screen.getByRole("button", { name: "Import YAML / JSON" }));

    const dialog = await screen.findByRole("dialog", { name: "Import Profile YAML / JSON" });
    const fileInput = within(dialog).getByLabelText("Upload YAML / JSON file");
    const oversizedFile = new File(["x".repeat(MAX_IMPORT_BYTES + 1)], "huge.yaml", {
      type: "text/yaml",
    });
    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/1 MiB/i);
    expect(fileInput).toHaveValue("");

    const textarea = within(dialog).getByLabelText("Document text");

    fireEvent.change(textarea, { target: { value: "a".repeat(MAX_IMPORT_BYTES + 1) } });
    await user.click(within(dialog).getByRole("button", { name: "Validate and import" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/1 MiB/i);
    expect(importCalls).toBe(0);

    fireEvent.change(textarea, {
      target: { value: "format_version: 1\nkind: aircraft_type\n" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Validate and import" }));

    await waitFor(() => {
      expect(importCalls).toBe(1);
    });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Import Profile YAML / JSON" }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText("Import warnings")).toBeInTheDocument();
    expect(
      screen.getByText("Max crosswind (kt): Crosswind limit is unusual for SEP"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss warnings" }));
    expect(
      screen.queryByText("Max crosswind (kt): Crosswind limit is unusual for SEP"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Import YAML / JSON" }));
    const reopened = await screen.findByRole("dialog", { name: "Import Profile YAML / JSON" });
    expect(within(reopened).getByLabelText("Document text")).toHaveValue("");
    expect(within(reopened).queryByText("Import rejected")).not.toBeInTheDocument();
  });
});

type User = ReturnType<typeof userEvent.setup>;

const READS: Record<string, () => unknown> = {
  "/api/me": () => ME_FIXTURE,
  "/api/aircraft/types": () => makeTypesFixture("confirmed"),
  "/api/aircraft/registrations": () => makeRegistrationsFixture("unverified"),
  "/api/profiles/pilot": () => PILOT_FIXTURE,
  "/api/profiles/minima": () => MINIMA_FIXTURE,
};

async function openTab(user: User, name: string) {
  await user.click(await screen.findByRole("tab", { name }));
}

async function typeInto(user: User, label: string, value: string) {
  const field = await screen.findByLabelText(label);
  await user.clear(field);
  await user.type(field, value);
}

const clickButton = async (user: User, name: string | RegExp) =>
  user.click(await screen.findByRole("button", { name }));

const WRITES: Array<{ kind: string; send: (user: User) => Promise<void>; answer: () => unknown }> =
  [
    {
      kind: "preferred aircraft",
      send: (user) => clickButton(user, "Set OE-TST1 as preferred aircraft"),
      answer: () => ME_FIXTURE.settings,
    },
    {
      kind: "pilot profile",
      send: async (user) => {
        await openTab(user, "Pilot Profile");
        await typeInto(user, "Home base (ICAO)", "LZZ9");
        await clickButton(user, "Save pilot profile");
      },
      answer: () => ({ ...PILOT_FIXTURE, rev_no: 2 }),
    },
    {
      kind: "personal minima",
      send: async (user) => {
        await openTab(user, "Personal Minima");
        await typeInto(user, "Crosswind max (kt)", "9");
        await clickButton(user, "Save minima revision");
      },
      answer: () => MINIMA_FIXTURE,
    },
    {
      kind: "type create",
      send: async (user) => {
        await clickButton(user, "Add aircraft type");
        for (const [label, value] of [
          ["Type code", "TST-200"],
          ["Display name", "Test 200"],
          ["Max crosswind (kt)", "14"],
          ["MTOW (kg)", "1050"],
          ["Total fuel (l)", "140"],
          ["Usable fuel (l)", "135"],
          ["Unusable fuel (l)", "5"],
          ["Cruise TAS (kt)", "105"],
          ["Cruise fuel flow (l/h)", "28"],
        ]) {
          await typeInto(user, label, value);
        }
        await clickButton(user, "Save aircraft type");
      },
      answer: () => makeTypesFixture("unverified").items[0],
    },
    {
      kind: "registration edit",
      send: async (user) => {
        await clickButton(user, "Edit OE-TST1");
        await clickButton(user, "Save registration");
      },
      answer: () => makeRegistrationsFixture("unverified").items[0],
    },
    {
      kind: "confirm",
      send: async (user) => {
        await user.click((await screen.findAllByRole("button", { name: "Review" }))[0]);
        await clickButton(user, "Confirm against POH");
      },
      answer: () => makeRegistrationsFixture("confirmed").items[0],
    },
    {
      kind: "delete",
      send: async (user) => {
        await clickButton(user, "Delete OE-TST1");
        const dialog = await screen.findByRole("dialog", { name: "Delete OE-TST1" });
        await user.click(within(dialog).getByRole("button", { name: "Delete registration" }));
      },
      answer: () => null,
    },
    {
      kind: "import",
      send: async (user) => {
        await clickButton(user, "Import YAML / JSON");
        fireEvent.change(await screen.findByLabelText("Document text"), {
          target: { value: "kind: aircraft_type\n" },
        });
        await clickButton(user, "Validate and import");
      },
      answer: () => ({
        import_id: "imp-1",
        kind: "aircraft_type",
        result: "ok",
        file_sha256: "abc",
        messages: [],
        diff_from_previous: [],
      }),
    },
  ];

describe("ProfilesPage requests and reads", () => {
  beforeEach(() => {
    setCsrfToken(null);
  });

  afterEach(() => {
    setOnline(true, { notify: false });
    window.dispatchEvent(new Event("online"));
    toast.close();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  function stubApi(options: { onWrite?: () => Promise<Response> } = {}) {
    const state = {
      reads: 0,
      writes: 0,
      failing: new Set<string>(),
      held: undefined as Promise<void> | undefined,
    };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const { pathname } = new URL(req.url, window.location.origin);
        if (req.method !== "GET") {
          state.writes += 1;
          return options.onWrite?.() ?? jsonResponse({ message: "not found" }, 404);
        }
        state.reads += 1;
        await state.held;
        if (state.failing.has(pathname)) {
          return jsonResponse({ message: "backend unavailable" }, 503);
        }
        return jsonResponse(READS[pathname]?.());
      }),
    });
    return state;
  }

  // the pilot profile and the preferred aircraft are no part of a rating
  describe.each(WRITES)("flights after a save of $kind", ({ kind, send, answer }) => {
    const changesBriefings = kind !== "pilot profile" && kind !== "preferred aircraft";

    test.each([
      ["succeeds", 200, true],
      ["fails", 500, true],
      ["is given up by a gateway", 503, true],
      ["conflicts", 409, true],
      ["is refused", 422, false],
      ["is signed out", 401, false],
      ["times out", null, true],
    ])("when it %s", async (_outcome, status, mayHaveChanged) => {
      const changes = changesBriefings && mayHaveChanged;
      vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      if (status === null) {
        setRequestTimeoutMs(200);
      }
      const state = stubApi({
        onWrite: async () => {
          if (status === null) {
            return new Promise<Response>(() => {});
          }
          const body = answer();
          if (status !== 200) {
            return jsonResponse({ message: "refused by the server" }, status);
          }
          return body === null ? new Response(null, { status: 204 }) : jsonResponse(body);
        },
      });
      const { queryClient } = renderProfiles();
      const list = vi.fn(async () => ({ items: [] }));
      const detail = vi.fn(async () => ({}));
      await queryClient.prefetchQuery({ queryKey: FLIGHTS_QUERY_KEY, queryFn: list });
      await queryClient.prefetchQuery({ queryKey: flightDetailQueryKey("f-1"), queryFn: detail });

      await send(user);
      await waitFor(() => expect(state.writes).toBe(1));
      await waitFor(() =>
        expect(queryClient.getMutationCache().getAll()[0]?.state.status).not.toBe("pending"),
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

      const unknown = /The server did not answer, so the change may have been made/;
      expect(screen.queryAllByText(unknown)).toHaveLength(
        status === null || status === 503 ? 1 : 0,
      );
      expect(list).toHaveBeenCalledTimes(changes ? 2 : 1);
      expect(detail).toHaveBeenCalledTimes(changes ? 2 : 1);
    });
  });

  // the dialogs which send a request, apart from the flight dialogs
  describe.each([
    ["type create", "TST-200 may have been saved", "Could not save TST-200. Add it again."],
    ["registration edit", "OE-TST1 may have been saved", "Could not save OE-TST1. Edit it again."],
    ["confirm", "may have been confirmed", "Review it again to confirm it."],
    ["delete", "OE-TST1 may have been deleted", "Could not delete OE-TST1."],
    [
      "import",
      "The import of the pasted document may have been done",
      "Could not import the pasted",
    ],
  ])("the %s dialog", (kind, unanswered, failed) => {
    async function sendHeld() {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      let answer = (_response: Response) => {};
      const state = stubApi({
        onWrite: () => new Promise<Response>((resolve) => (answer = resolve)),
      });
      const view = renderProfiles();
      await WRITES.find((write) => write.kind === kind)?.send(user);
      await waitFor(() => expect(state.writes).toBe(1));
      const leave = () =>
        view.rerender(
          <QueryClientProvider client={view.queryClient}>
            <AuthProvider>
              <Toaster>{null}</Toaster>
            </AuthProvider>
          </QueryClientProvider>,
        );
      const settle = async (status: number) => {
        await act(async () => answer(jsonResponse({ message: "refused" }, status)));
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      };
      const comeBack = () =>
        view.rerender(
          <QueryClientProvider client={view.queryClient}>
            <AuthProvider>
              <Toaster>
                <ProfilesPage />
              </Toaster>
            </AuthProvider>
          </QueryClientProvider>,
        );
      return { user, leave, settle, comeBack, state };
    }

    const lateText = () => screen.queryByText((text) => text.includes(failed));

    test("stays open while its request is pending, with the focus in it", async () => {
      const { user, settle } = await sendHeld();
      const dialog = screen.getByRole("dialog");
      const closeButton = () => dialog.querySelector('button[data-slot="dialog-close"]');

      await waitFor(() => expect(closeButton()).toBeNull());
      await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
      expect(document.activeElement).not.toBeDisabled();
      for (const button of within(dialog).queryAllByRole("button", { name: /^(Cancel|Close)$/ })) {
        expect(button).toBeDisabled();
      }
      await user.keyboard("{Escape}");
      await user.click(document.querySelector('[data-slot="dialog-overlay"]') as HTMLElement);
      expect(screen.getByRole("dialog")).toBe(dialog);

      await settle(500);
      expect(closeButton()).not.toBeNull();
      expect(lateText()).toBeNull();
    });

    test.each([
      [500, failed],
      [504, unanswered],
    ])("reports a %s after the page was left", async (status, message) => {
      const { leave, settle } = await sendHeld();
      leave();
      await settle(status);
      expect(screen.getByText((text) => text.includes(message))).toBeInTheDocument();
    });

    test("keeps the message of a new type when a new registration is saved", async () => {
      if (kind !== "type create") {
        return;
      }
      const { user, leave, settle, comeBack, state } = await sendHeld();
      leave();
      await settle(500);
      expect(screen.getByText((text) => text.includes(failed))).toBeInTheDocument();

      comeBack();
      await user.click(await screen.findByRole("button", { name: "Add registration" }));
      await typeInto(user, "Registration", "OE-TST9");
      await user.click(screen.getByRole("combobox", { name: "Aircraft type" }));
      await user.click((await screen.findAllByRole("option"))[0]);
      await typeInto(user, "Empty mass (kg)", "700");
      await typeInto(user, "Empty arm (m)", "1");
      await clickButton(user, "Save registration");

      await waitFor(() => expect(state.writes).toBe(2));
      expect(screen.getByText((text) => text.includes(failed))).toBeInTheDocument();
    });

    test("says after the page was left that the session expired", async () => {
      const { leave, settle } = await sendHeld();
      leave();
      await settle(401);
      expect(screen.getByText(/as your session expired\. Sign in again and/)).toBeInTheDocument();
    });

    test("says after the page was left why the server rejected it", async () => {
      // a confirm and a delete have nothing to correct
      if (kind === "confirm" || kind === "delete") {
        return;
      }
      const { leave, settle } = await sendHeld();
      leave();
      await settle(422);
      expect(
        screen.getByText(/refused\. Correct it and (save|import it) again\./),
      ).toBeInTheDocument();
    });
  });

  const rejected = {
    import_id: "imp-1",
    kind: "aircraft_type",
    result: "rejected",
    file_sha256: "abc",
    messages: [],
    diff_from_previous: [],
  };
  test.each([
    ["type create", 409, { code: "stale_revision" }, "TST-200 was updated elsewhere"],
    ["type create", 409, { code: "duplicate_aircraft_type_code" }, "TST-200 was not saved"],
    ["registration edit", 409, { code: "duplicate_registration" }, "OE-TST1 was not saved"],
    ["confirm", 409, { code: "revision_not_confirmable" }, "already confirmed or replaced"],
    ["delete", 409, { code: "aircraft_type_in_use" }, "as registrations of it exist"],
    ["import", 409, {}, "Your profiles changed during the import of the pasted document"],
    ["import", 422, rejected, "The import of the pasted document was rejected"],
    ["import", 200, rejected, "The import of the pasted document was rejected"],
  ])("says of a late %s answered %i why it failed: %o", async (kind, status, body, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    let answer = (_response: Response) => {};
    const state = stubApi({
      onWrite: () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    const view = renderProfiles();
    await WRITES.find((write) => write.kind === kind)?.send(user);
    await waitFor(() => expect(state.writes).toBe(1));
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <AuthProvider>
          <Toaster>{null}</Toaster>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await act(async () => answer(jsonResponse({ message: "no", ...body }, status)));

    expect(await screen.findByText((text) => text.includes(message))).toBeInTheDocument();
  });

  test("reads no flight again after a save which was not sent offline", async () => {
    const user = userEvent.setup();
    const state = stubApi();
    const { queryClient } = renderProfiles();
    const list = vi.fn(async () => ({ items: [] }));
    await queryClient.prefetchQuery({ queryKey: FLIGHTS_QUERY_KEY, queryFn: list });
    await openTab(user, "Personal Minima");
    await typeInto(user, "Crosswind max (kt)", "9");

    setOnline(false, { notify: false });
    await clickButton(user, "Save minima revision");
    expect(await screen.findByText(/nothing was changed/)).toBeInTheDocument();

    expect(state.writes).toBe(0);
    expect(list).toHaveBeenCalledTimes(1);
  });

  test("says that an import which met another change imported nothing", async () => {
    const user = userEvent.setup();
    stubApi({
      onWrite: async () =>
        jsonResponse({ message: "Conflict", code: "duplicate_registration" }, 409),
    });
    renderProfiles();

    await WRITES.find(({ kind }) => kind === "import")?.send(user);

    expect(
      await screen.findByText(
        "Your profiles changed during the import, so nothing was imported. Try again.",
      ),
    ).toBeInTheDocument();
  });

  describe.each(WRITES)("$kind after the session ended", ({ send, answer }) => {
    test.each(["succeeds", "fails"])("shows and stores nothing when it %s", async (outcome) => {
      const user = userEvent.setup();
      let respond: (response: Response) => void = () => {};
      const state = stubApi({
        onWrite: () =>
          new Promise<Response>((resolve) => {
            respond = resolve;
          }),
      });
      const { queryClient } = renderProfiles();
      await send(user);
      await waitFor(() => expect(state.writes).toBe(1));
      const cached = () =>
        [
          AIRCRAFT_TYPES_QUERY_KEY,
          REGISTRATIONS_QUERY_KEY,
          PILOT_PROFILE_QUERY_KEY,
          PERSONAL_MINIMA_QUERY_KEY,
        ].map((key) => queryClient.getQueryData(key));
      const before = cached();
      const reads = state.reads;

      act(() => resetSessionStores());
      const body = answer();
      respond(
        outcome === "fails"
          ? jsonResponse({ message: "refused by the server" }, 422)
          : body === null
            ? new Response(null, { status: 204 })
            : jsonResponse(body),
      );
      await waitFor(() =>
        expect(
          queryClient
            .getMutationCache()
            .getAll()
            .map((mutation) => mutation.state.status),
        ).toEqual(["error"]),
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

      expect(document.querySelector('[data-slot="toast"]')).toBeNull();
      expect(screen.queryByText(/refused by the server|session of the request/)).toBeNull();
      expect(state.reads).toBe(reads);
      cached().forEach((data, index) => {
        expect(data).toBe(before[index]);
      });
    });
  });

  test.each([
    {
      tab: "Aircraft",
      path: "/api/aircraft/types",
      subject: "aircraft data",
      key: AIRCRAFT_TYPES_QUERY_KEY,
    },
    {
      tab: "Personal Minima",
      path: "/api/profiles/minima",
      subject: "personal minima",
      key: PERSONAL_MINIMA_QUERY_KEY,
      field: "Crosswind max (kt)",
    },
    {
      tab: "Pilot Profile",
      path: "/api/profiles/pilot",
      subject: "pilot profile",
      key: PILOT_PROFILE_QUERY_KEY,
      field: "Home base (ICAO)",
    },
  ])("keeps $tab data and edits when a read fails", async ({ tab, path, subject, key, field }) => {
    const user = userEvent.setup();
    const state = stubApi();
    const { queryClient } = renderProfiles();
    await openTab(user, tab);
    if (field) {
      await typeInto(user, field, "7");
    } else {
      await screen.findByRole("button", { name: "Edit OE-TST1" });
    }

    state.failing.add(path);
    await act(() => queryClient.invalidateQueries({ queryKey: key }));

    const title = await screen.findByText(`Could not update the ${subject}.`);
    if (field) {
      expect(String((screen.getByLabelText(field) as HTMLInputElement).value)).toBe("7");
    } else {
      expect(screen.getByRole("button", { name: "Edit OE-TST1" })).toBeInTheDocument();
    }

    state.failing.clear();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(title).not.toBeInTheDocument());
  });

  test.each([
    {
      tab: "Personal Minima",
      path: "/api/profiles/minima",
      field: "Crosswind max (kt)",
      save: "Save minima revision",
    },
    {
      tab: "Pilot Profile",
      path: "/api/profiles/pilot",
      field: "Home base (ICAO)",
      save: "Save pilot profile",
    },
  ])("keeps $tab edits when reloading the latest revision fails", async (entry) => {
    const user = userEvent.setup();
    const state = stubApi({
      onWrite: async () => jsonResponse({ message: "conflict", code: "stale_revision" }, 409),
    });
    renderProfiles();
    await openTab(user, entry.tab);
    await typeInto(user, entry.field, "7");
    await clickButton(user, entry.save);

    state.failing.add(entry.path);
    await clickButton(user, "Reload latest");

    expect(await screen.findByText(/^Could not update the/)).toBeInTheDocument();
    expect(String((screen.getByLabelText(entry.field) as HTMLInputElement).value)).toBe("7");

    state.failing.clear();
    await clickButton(user, "Reload latest");
    await waitFor(() => {
      expect(String((screen.getByLabelText(entry.field) as HTMLInputElement).value)).not.toBe("7");
    });
  });

  test.each([
    { tab: "Personal Minima", field: "Crosswind max (kt)", save: "Save minima revision" },
    { tab: "Pilot Profile", field: "Home base (ICAO)", save: "Save pilot profile" },
  ])("keeps $tab input typed while the latest revision is read", async (entry) => {
    const user = userEvent.setup();
    const state = stubApi({
      onWrite: async () => jsonResponse({ message: "conflict", code: "stale_revision" }, 409),
    });
    const { queryClient } = renderProfiles();
    await openTab(user, entry.tab);
    await typeInto(user, entry.field, "7");
    await clickButton(user, entry.save);

    let answer = () => {};
    state.held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await clickButton(user, "Reload latest");
    await typeInto(user, entry.field, "9");
    await act(async () => answer());
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));

    expect(String((screen.getByLabelText(entry.field) as HTMLInputElement).value)).toBe("9");
    expect(screen.getByText(/updated elsewhere/i)).toBeInTheDocument();

    await clickButton(user, "Reload latest");
    await waitFor(() => {
      expect(String((screen.getByLabelText(entry.field) as HTMLInputElement).value)).not.toBe("9");
    });
    expect(screen.queryByText(/updated elsewhere/i)).toBeNull();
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
    const { unmount } = renderProfiles();
    await waitFor(() => expect(signals.size).toBeGreaterThanOrEqual(4));
    unmount();
    for (const path of Object.keys(READS)) {
      expect(signals.get(path)?.aborted, path).toBe(true);
    }
  });

  test("keeps the error of the preferred aircraft when the tab changes", async () => {
    const user = userEvent.setup();
    stubApi({ onWrite: async () => jsonResponse({ message: "refused by the server" }, 422) });
    renderProfiles();
    await user.click((await screen.findAllByRole("button", { name: /preferred/i }))[0]);
    await screen.findByText("refused by the server");

    await openTab(user, "Pilot Profile");
    await openTab(user, "Aircraft");
    expect(screen.getByText("refused by the server")).toBeVisible();
  });

  test("keeps unsaved edits when the tab changes and hides the other panels", async () => {
    const user = userEvent.setup();
    stubApi();
    renderProfiles();

    await openTab(user, "Pilot Profile");
    await typeInto(user, "Home base (ICAO)", "LZZ9");
    await openTab(user, "Personal Minima");
    await typeInto(user, "Crosswind max (kt)", "7");

    expect(screen.queryByRole("textbox", { name: "Home base (ICAO)" })).toBeNull();
    await openTab(user, "Pilot Profile");
    expect(screen.getByRole("textbox", { name: "Home base (ICAO)" })).toHaveValue("LZZ9");
    expect(screen.queryByRole("spinbutton", { name: "Crosswind max (kt)" })).toBeNull();
    await openTab(user, "Personal Minima");
    expect(screen.getByRole("spinbutton", { name: "Crosswind max (kt)" })).toHaveValue(7);
  });

  describe.each([
    ["preferred aircraft", /preferred aircraft/i],
    ["pilot profile", /pilot profile was not saved/i],
    ["personal minima", /personal minima were not saved/i],
  ])("a failed save of the %s", (kind, message) => {
    function held() {
      let answer: (response: Response) => void = () => {};
      const state = stubApi({
        onWrite: () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      });
      const fail = () => act(async () => answer(jsonResponse({ message: "boom" }, 500)));
      return { state, fail };
    }
    const send = (user: User) => WRITES.find((write) => write.kind === kind)?.send(user);
    const toasts = () =>
      Array.from(document.querySelectorAll('[data-slot="toast"]'), (node) => node.textContent);

    test("is shown after another tab was opened", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      const { state, fail } = held();
      renderProfiles();
      await send(user);
      await waitFor(() => expect(state.writes).toBe(1));
      await openTab(user, kind === "preferred aircraft" ? "Pilot Profile" : "Aircraft");

      await fail();

      await waitFor(() => expect(toasts().join()).toMatch(message));
    });

    test("is shown after the page was left", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      const { state, fail } = held();
      const { rerender, queryClient } = renderProfiles();
      await send(user);
      await waitFor(() => expect(state.writes).toBe(1));
      rerender(
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <Toaster>{null}</Toaster>
          </AuthProvider>
        </QueryClientProvider>,
      );

      await fail();

      await waitFor(() => expect(toasts().join()).toMatch(message));
    });
  });

  test.each([
    [
      "pilot profile",
      401,
      { message: "unauthorized" },
      "Your pilot profile was not saved, as your session expired. Sign in again and save it again.",
    ],
    [
      "personal minima",
      401,
      { message: "unauthorized" },
      /your session expired, so briefings still use the old ones/,
    ],
    [
      "preferred aircraft",
      401,
      { message: "unauthorized" },
      /preferred aircraft \(OE-TST1\), as your session expired/,
    ],
    [
      "pilot profile",
      422,
      { message: "Home base is unknown" },
      "Your pilot profile was not saved. Home base is unknown. Correct it and save again.",
    ],
    [
      "personal minima",
      422,
      { message: "Crosswind is too high" },
      /Crosswind is too high\. Correct them and save again\./,
    ],
    [
      "pilot profile",
      409,
      { code: "stale_revision" },
      "It was updated elsewhere. Open Pilot Profile, check your values and save them again.",
    ],
    [
      "personal minima",
      409,
      { code: "stale_revision" },
      "They were updated elsewhere. Open Personal Minima, check your values and save them again.",
    ],
    [
      "pilot profile",
      404,
      { code: "aerodrome_not_found" },
      "in the reference data. Open Pilot Profile, check your values and save them again.",
    ],
  ])(
    "says after the tab was left why the %s failed with %s",
    async (kind, status, body, message) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      let answer: (response: Response) => void = () => {};
      const state = stubApi({
        onWrite: () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      });
      renderProfiles();
      await WRITES.find((write) => write.kind === kind)?.send(user);
      await waitFor(() => expect(state.writes).toBe(1));
      await openTab(user, kind === "preferred aircraft" ? "Pilot Profile" : "Aircraft");

      await act(async () => answer(jsonResponse(body, status)));

      await waitFor(() =>
        expect(document.querySelector('[data-slot="toast"]')).toHaveTextContent(message),
      );
      // back on the tab, the form says it itself
      await openTab(
        user,
        { "pilot profile": "Pilot Profile", "personal minima": "Personal Minima" }[kind] ??
          "Aircraft",
      );
      await waitFor(() => expect(document.querySelector('[data-slot="toast"]')).toBeNull());
    },
  );

  test("locks the fields while the minima are saved", async () => {
    const user = userEvent.setup();
    const state = stubApi({ onWrite: () => new Promise<Response>(() => {}) });
    renderProfiles();
    await openTab(user, "Personal Minima");
    await typeInto(user, "Crosswind max (kt)", "9");

    await clickButton(user, "Save minima revision");

    await waitFor(() => expect(state.writes).toBe(1));
    expect(screen.getByLabelText("Crosswind max (kt)")).toBeDisabled();
  });

  test("locks the document while it is imported", async () => {
    const user = userEvent.setup();
    stubApi({ onWrite: () => new Promise<Response>(() => {}) });
    renderProfiles();

    await WRITES.find(({ kind }) => kind === "import")?.send(user);

    await waitFor(() => expect(screen.getByLabelText("Document text")).toBeDisabled());
    expect(screen.getByLabelText("Upload YAML / JSON file")).toBeDisabled();
  });

  test("says that an aircraft was already deleted and reads the list again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    const state = stubApi({ onWrite: async () => jsonResponse({ message: "not found" }, 404) });
    renderProfiles();
    await screen.findByRole("button", { name: "Delete OE-TST1" });
    const reads = state.reads;

    await WRITES.find(({ kind }) => kind === "delete")?.send(user);

    expect(
      await screen.findByText("OE-TST1 was already deleted. The list is updated."),
    ).toBeInTheDocument();
    await waitFor(() => expect(state.reads).toBeGreaterThan(reads));
  });

  test("drops the hint on unverified aircraft once the loaded ones are all confirmed", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { pathname } = new URL((input as Request).url);
        if (pathname === "/api/me") {
          return jsonResponse({ ...ME_FIXTURE, has_unverified_aircraft: true });
        }
        if (pathname === "/api/aircraft/types") {
          return jsonResponse(makeTypesFixture("confirmed"));
        }
        if (pathname === "/api/aircraft/registrations") {
          return jsonResponse(makeRegistrationsFixture("confirmed"));
        }
        return jsonResponse(READS[pathname]?.());
      }),
    });
    renderProfiles();

    await screen.findByRole("button", { name: "Delete OE-TST1" });

    await waitFor(() => expect(screen.queryByText(/unverified/i)).not.toBeInTheDocument());
  });
});

describe("ProfilesPage progress and times", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  const reads: Record<string, unknown> = {
    "/api/me": ME_FIXTURE,
    "/api/profiles/pilot": PILOT_FIXTURE,
    "/api/profiles/minima": MINIMA_FIXTURE,
    "/api/aircraft/types": makeTypesFixture(),
    "/api/aircraft/registrations": makeRegistrationsFixture(),
  };

  function serve(handle: (request: Request, path: string) => Promise<Response> | undefined) {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input as Request;
        const path = new URL(request.url).pathname;
        return handle(request, path) ?? jsonResponse(reads[path]);
      }),
    });
    return renderProfiles();
  }

  const never = () => new Promise<Response>(() => {});

  test("says on the row that the preferred aircraft is being saved", async () => {
    serve((request) => (request.method === "PATCH" ? never() : undefined));

    await userEvent.click(
      await screen.findByRole("button", { name: "Set OE-TST1 as preferred aircraft" }),
    );

    expect(await screen.findByRole("button", { name: "Saving..." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  const neverRead = [
    ["Aircraft", "/api/aircraft/types", "aircraft data", "Loading aircraft data..."],
    ["Pilot Profile", "/api/profiles/pilot", "pilot profile", "Loading pilot profile..."],
    ["Personal Minima", "/api/profiles/minima", "personal minima", "Loading personal minima..."],
  ] as const;

  test.each(neverRead)(
    "says on the tab %s why it offers no Retry offline",
    async (tab, failing, subject) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      serve((_request, path) =>
        path === failing ? Promise.resolve(jsonResponse({ message: "boom" }, 400)) : undefined,
      );
      await userEvent.click(await screen.findByRole("tab", { name: tab }));
      await screen.findByRole("button", { name: "Retry" });

      act(() => setOnline(false));

      expect(screen.getByText(`Offline. Reconnect to load the ${subject}.`)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      act(() => setOnline(true));
    },
  );

  test.each(neverRead)(
    "offers no Retry on the tab %s after the session expired, and loads it once signed in again",
    async (tab, failing, subject, loading) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let isSignedIn = true;
      let isExpiring = false;
      let isHeld = false;
      serve((_request, path) => {
        if (path === "/api/me") {
          return isSignedIn
            ? undefined
            : Promise.resolve(jsonResponse({ message: "expired" }, 401));
        }
        if (path !== failing) {
          return undefined;
        }
        if (isHeld) {
          return never();
        }
        if (!isExpiring) {
          return Promise.resolve(jsonResponse({ message: "boom" }, 400));
        }
        isSignedIn = false;
        return Promise.resolve(jsonResponse({ message: "expired" }, 401));
      });
      await userEvent.click(await screen.findByRole("tab", { name: tab }));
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

      expect(await screen.findByText(loading)).toBeInTheDocument();
      expect(screen.queryByText(message)).not.toBeInTheDocument();
    },
  );

  test.each([
    ["Pilot Profile", "/api/profiles/pilot", "pilot profile", PILOT_PROFILE_QUERY_KEY],
    ["Personal Minima", "/api/profiles/minima", "personal minima", PERSONAL_MINIMA_QUERY_KEY],
  ])(
    "says nothing beside the data of the tab %s while a new session reads it",
    async (tab, failing, subject, queryKey) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let isSignedIn = true;
      let isExpired = false;
      let isHeld = false;
      const { queryClient } = serve((_request, path) => {
        if (path === "/api/me" && !isSignedIn) {
          return Promise.resolve(jsonResponse({ message: "expired" }, 401));
        }
        if (path !== failing) {
          return undefined;
        }
        if (isHeld) {
          return never();
        }
        if (!isExpired) {
          return undefined;
        }
        isSignedIn = false;
        return Promise.resolve(jsonResponse({ message: "expired" }, 401));
      });
      await userEvent.click(await screen.findByRole("tab", { name: tab }));
      await waitFor(() => expect(queryClient.getQueryData(queryKey)).toBeDefined());
      isExpired = true;
      await act(() => queryClient.invalidateQueries({ queryKey }));
      const message = `Could not update the ${subject}.`;
      await screen.findByText(message);

      // signed in again in another tab, which this one notices on focus
      isHeld = true;
      isSignedIn = true;
      await act(async () => {});
      act(() => void window.dispatchEvent(new Event("focus")));

      await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
    },
  );

  test("isolates names without characters which would be copied with them", async () => {
    const registration = "\u05D0\u05D1";
    const name = "\u05D2\u05D3";
    const types = makeTypesFixture("unverified");
    Object.assign(types.items[0], { code: name, name });
    const registrations = makeRegistrationsFixture("confirmed");
    Object.assign(registrations.items[0], { registration, type_code: name });
    const answers: Record<string, unknown> = {
      "/api/aircraft/types": types,
      "/api/aircraft/registrations": registrations,
    };
    serve((_request, path) =>
      path in answers ? Promise.resolve(jsonResponse(answers[path])) : undefined,
    );
    const isolated = (element: HTMLElement) =>
      Array.from(element.querySelectorAll("bdi bdi, h2 > bdi"), (bdi) => bdi.textContent);
    const open = async (button: string) => {
      await userEvent.click((await screen.findAllByRole("button", { name: button }))[0]);
      return (await screen.findByRole("dialog")).querySelector<HTMLElement>(
        '[data-slot="dialog-title"]',
      ) as HTMLElement;
    };
    const close = async () => {
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    };

    const banner = (await screen.findAllByRole("button", { name: /Review type/ }))[0]
      .parentElement as HTMLElement;
    expect(isolated(banner)).toEqual([registration, name]);
    expect(banner.textContent).not.toContain("\u2068");

    const reviewTitle = await open("Review type");
    expect(reviewTitle).toHaveTextContent(`Review & confirm ${name} (${name})`);
    expect(isolated(reviewTitle)).toEqual([name, name]);
    await close();

    const deleteTitle = await open(`Delete ${name}`);
    expect(deleteTitle).toHaveTextContent(`Delete ${name}: ${name}`);
    expect(isolated(deleteTitle)).toEqual([name, name]);
    expect(deleteTitle.textContent).not.toContain("\u2068");
  });

  test("keeps the failure of the aircraft while they are read again", async () => {
    let isHeld = false;
    serve((_request, path) => {
      if (path !== "/api/aircraft/types") {
        return undefined;
      }
      return isHeld ? never() : Promise.resolve(jsonResponse({ message: "boom" }, 400));
    });
    const retry = await screen.findByRole("button", { name: "Retry" });
    isHeld = true;

    await userEvent.click(retry);

    expect(await screen.findByRole("button", { name: "Retrying..." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  test.each([
    ["Pilot Profile", "/api/profiles/pilot"],
    ["Personal Minima", "/api/profiles/minima"],
  ])("keeps the failure of the tab %s while it is read again", async (tab, failing) => {
    let isHeld = false;
    let answer = () => {};
    serve((_request, path) => {
      if (path !== failing) {
        return undefined;
      }
      if (!isHeld) {
        return Promise.resolve(jsonResponse({ message: "boom" }, 400));
      }
      return new Promise<Response>((resolve) => {
        answer = () => resolve(jsonResponse(reads[path]));
      });
    });
    await userEvent.click(await screen.findByRole("tab", { name: tab }));
    const retry = await screen.findByRole("button", { name: "Retry" });
    isHeld = true;

    await userEvent.click(retry);

    expect(await screen.findByRole("button", { name: "Retrying..." })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Please try again.");
    await act(async () => answer());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  test("shows the date of a profile revision", async () => {
    serve(() => undefined);

    await userEvent.click(await screen.findByRole("tab", { name: "Pilot Profile" }));

    expect(await screen.findAllByText(/^\d{2} [A-Z][a-z]{2} \d{4}Z$/)).not.toHaveLength(0);
  });
});

describe("ProfilesPage which cannot send anything", () => {
  const types = makeTypesFixture("confirmed");
  const TYPES_WITH_CRUISE: AircraftTypeList = {
    items: types.items.map((type) => ({
      ...type,
      current_revision: {
        ...type.current_revision,
        data: {
          ...type.current_revision.data,
          cruise_profiles: makeCruiseType().current_revision.data.cruise_profiles,
        },
      },
    })),
  };

  afterEach(() => {
    setOnline(true);
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  function serve() {
    const state = { isExpired: false };
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL((input as Request).url).pathname;
        return state.isExpired
          ? jsonResponse({ message: "expired" }, 401)
          : jsonResponse(path === "/api/aircraft/types" ? TYPES_WITH_CRUISE : READS[path]?.());
      }),
    });
    return state;
  }

  const OFFLINE = "Offline. Reconnect to change aircraft, minima or the pilot profile.";
  const ACTIONS = [
    "Import YAML / JSON",
    "Add registration",
    "Add aircraft type",
    "Set OE-TST1 as preferred aircraft",
    /^Cruise/,
    /^Edit/,
    /^Delete/,
    "Review",
  ];

  function expectActions(isEnabled: boolean) {
    for (const name of ACTIONS) {
      const buttons = screen.getAllByRole("button", { name });
      for (const button of buttons) {
        expect(button, String(name))[isEnabled ? "toBeEnabled" : "toBeDisabled"]();
      }
    }
  }

  test("says offline that nothing can be changed, and disables every action", async () => {
    serve();
    const user = userEvent.setup();
    renderProfiles();
    await screen.findByRole("button", { name: "Add registration" });
    await waitFor(() => expectActions(true));

    act(() => setOnline(false));

    expect(screen.getByText(OFFLINE)).toBeInTheDocument();
    expect(screen.getByText("The data shown was loaded earlier.")).toBeInTheDocument();
    expectActions(false);

    for (const [tab, save] of [
      ["Personal Minima", /^Save minima/],
      ["Pilot Profile", "Save pilot profile"],
    ] as const) {
      await openTab(user, tab);
      const button = await screen.findByRole("button", { name: save });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription("Reconnect to save.");
    }

    act(() => setOnline(true));

    expect(screen.queryByText(OFFLINE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save pilot profile" })).toBeEnabled();
  });

  test("disables a dialog which is open when the device goes offline", async () => {
    serve();
    const user = userEvent.setup();
    renderProfiles();
    await user.click(await screen.findByRole("button", { name: "Add registration" }));
    const dialog = await screen.findByRole("dialog");

    act(() => setOnline(false));

    const save = within(dialog).getByRole("button", { name: /^(Save|Add|Create)/ });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription("Reconnect to save.");
  });

  // each one is opened, and its values changed, while something can still be sent
  test.each<[string, (user: User) => Promise<void>, string]>([
    ["the registration form", (user) => clickButton(user, "Edit OE-TST1"), "Save registration"],
    ["the aircraft type form", (user) => clickButton(user, "Edit PA-28-TST"), "Save aircraft type"],
    [
      "the deletion of a registration",
      (user) => clickButton(user, "Delete OE-TST1"),
      "Delete registration",
    ],
    [
      "the confirmation",
      async (user) => {
        const [first] = screen.getAllByRole("button", { name: "Review" });
        if (first) await user.click(first);
      },
      "Confirm against POH",
    ],
    [
      "the import",
      async (user) => {
        await clickButton(user, "Import YAML / JSON");
        fireEvent.change(await screen.findByLabelText("Document text"), {
          target: { value: "kind: aircraft_type\n" },
        });
      },
      "Validate and import",
    ],
    [
      "the cruise setting",
      async (user) => {
        await clickButton(user, "Cruise settings of OE-TST1");
        const [first] = within(await screen.findByRole("dialog")).getAllByRole("checkbox");
        if (first) await user.click(first);
      },
      "Save",
    ],
    [
      "the minima",
      async (user) => {
        await openTab(user, "Personal Minima");
        await typeInto(user, "Crosswind max (kt)", "9");
      },
      "Save minima revision",
    ],
    [
      "the pilot profile",
      async (user) => {
        await openTab(user, "Pilot Profile");
        await typeInto(user, "Home base (ICAO)", "LZZ9");
      },
      "Save pilot profile",
    ],
  ])("disables %s when nothing can be sent any more", async (_name, openIt, button) => {
    const state = serve();
    const user = userEvent.setup();
    const { queryClient } = renderProfiles();
    await screen.findByRole("button", { name: "Add registration" });
    await openIt(user);
    const save = await screen.findByRole("button", { name: button });
    await waitFor(() => expect(save).toBeEnabled());

    act(() => setOnline(false));

    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(/^Reconnect to \w+\.$/);
    // in a dialog the reason has the padding of its parts, and stays when the values scroll
    const dialog = screen.queryByRole("dialog");
    if (dialog) {
      expect(within(dialog).getByText(/^Reconnect to \w+\.$/)).toHaveClass("shrink-0", "px-4");
    }

    act(() => setOnline(true));
    await waitFor(() => expect(save).toBeEnabled());
    state.isExpired = true;
    await act(() => queryClient.invalidateQueries());

    await waitFor(() => expect(save).toBeDisabled());
    expect(save).toHaveAccessibleDescription(/^Sign in again to \w+\.$/);
  });

  test.each<[string, (user: User) => Promise<void>, string, string]>([
    [
      "the registration form",
      (user) => clickButton(user, "Edit OE-TST1"),
      "Save registration",
      "stale_revision",
    ],
    [
      "the aircraft type form",
      (user) => clickButton(user, "Edit PA-28-TST"),
      "Save aircraft type",
      "stale_revision",
    ],
    [
      "the confirmation",
      async (user) => {
        const [first] = screen.getAllByRole("button", { name: "Review" });
        if (first) await user.click(first);
      },
      "Confirm against POH",
      "revision_not_confirmable",
    ],
  ])("offers no reload of %s while nothing can be sent", async (_name, openIt, button, code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input as Request;
        const path = new URL(request.url).pathname;
        return request.method === "GET"
          ? jsonResponse(path === "/api/aircraft/types" ? TYPES_WITH_CRUISE : READS[path]?.())
          : jsonResponse({ message: "no", code }, 409);
      }),
    });
    const user = userEvent.setup();
    renderProfiles();
    await screen.findByRole("button", { name: "Add registration" });
    await openIt(user);
    await user.click(await screen.findByRole("button", { name: button }));
    const reload = await screen.findByRole("button", { name: "Reload latest" });

    act(() => setOnline(false));

    expect(reload).toBeDisabled();
  });

  test("says no reason at a dialog whose aircraft is deleted already", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input as Request;
        const path = new URL(request.url).pathname;
        return request.method === "DELETE"
          ? jsonResponse({ message: "no" }, 404)
          : jsonResponse(READS[path]?.());
      }),
    });
    const user = userEvent.setup();
    renderProfiles();
    await user.click(await screen.findByRole("button", { name: "Delete OE-TST1" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete registration" }));
    await within(dialog).findAllByRole("button", { name: "Close" });

    act(() => setOnline(false));

    expect(within(dialog).queryByText("Reconnect to delete.")).not.toBeInTheDocument();
  });

  test("disables every action after the session expired, without an offline notice", async () => {
    const state = serve();
    const user = userEvent.setup();
    const { queryClient } = renderProfiles();
    await screen.findByRole("button", { name: "Add registration" });
    await openTab(user, "Pilot Profile");
    await screen.findByRole("button", { name: "Save pilot profile" });
    state.isExpired = true;

    await act(() => queryClient.invalidateQueries());

    const save = screen.getByRole("button", { name: "Save pilot profile" });
    await waitFor(() => expect(save).toBeDisabled());
    expect(save).toHaveAccessibleDescription("Sign in again to save.");
    expect(screen.queryByText(OFFLINE)).not.toBeInTheDocument();
    await openTab(user, "Aircraft");
    expectActions(false);
  });

  test.each([
    ["an unverified registration", "reg-1", /Review & confirm OE-TST1/i],
    ["the first unverified aircraft", "unverified", /Review & confirm OE-TST1/i],
  ])("opens the confirm dialog of %s named by the link", async (_, review, name) => {
    serve();
    const onReviewHandled = vi.fn();
    renderProfiles(undefined, { review, onReviewHandled });

    expect(await screen.findByRole("dialog", { name })).toBeInTheDocument();
    expect(onReviewHandled).toHaveBeenCalled();
  });

  test.each([
    ["a confirmed type", "type-1"],
    ["an unknown aircraft", "no-such-id"],
  ])("shows the list for a link to %s", async (_, review) => {
    serve();
    const onReviewHandled = vi.fn();
    renderProfiles(undefined, { review, onReviewHandled });

    await waitFor(() => expect(onReviewHandled).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add registration" })).toBeInTheDocument();
  });

  test.each(["without", "with"])(
    "drops the link after a failed read, %s a cached list",
    async (state) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async (input: RequestInfo | URL) => {
          const path = new URL((input as Request).url).pathname;
          return path === "/api/aircraft/registrations"
            ? jsonResponse({ message: "x" }, 500)
            : jsonResponse(READS[path]?.());
        }),
      });
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      if (state === "with") {
        queryClient.setQueryData(["registrations"], makeRegistrationsFixture("unverified"));
      }
      const onReviewHandled = vi.fn();

      renderProfiles(queryClient, { review: "reg-1", onReviewHandled });

      await waitFor(() => expect(onReviewHandled).toHaveBeenCalled());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );
});
