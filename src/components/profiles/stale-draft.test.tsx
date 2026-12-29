import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import type {
  AircraftTypeDetail,
  AircraftTypeUpdate,
  PersonalMinimaResponse,
  PersonalMinimaUpdate,
  PilotProfileResponse,
  PilotProfileUpdate,
  RegistrationDetail,
  RegistrationUpdate,
} from "@/api";
import { client } from "@/api/client.gen";
import {
  AircraftTypeEditorDialog,
  RegistrationEditorDialog,
} from "@/components/profiles/aircraft-forms";
import { PersonalMinimaPanel } from "@/components/profiles/minima-panel";
import { PilotProfilePanel } from "@/components/profiles/pilot-panel";
import { Toaster } from "@/components/ui/toast";
import { PERSONAL_MINIMA_QUERY_KEY, PILOT_PROFILE_QUERY_KEY } from "@/lib/query-keys";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeMinima(revNo: number, ceilingFt: number): PersonalMinimaResponse {
  return {
    current: {
      id: `minima-rev-${revNo}`,
      rev_no: revNo,
      data: {
        personal_minima: {
          ceiling_aal_green_min_ft: ceilingFt,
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
      data_hash: `minima-hash-${revNo}`,
      created_at: "2026-12-18T10:00:00Z",
    },
    diff_from_previous: [],
    messages: [],
  };
}

function makePilot(revNo: number, homeBase: string): PilotProfileResponse {
  return {
    id: `pilot-rev-${revNo}`,
    rev_no: revNo,
    data: {
      home_base: homeBase,
      night_vfr_privilege: false,
    },
    data_hash: `pilot-hash-${revNo}`,
    created_at: "2026-12-18T10:00:00Z",
    messages: [],
  };
}

describe("Stale draft base_rev_no protection", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("PersonalMinimaPanel sends the rev_no captured when the draft started even after background refetch", async () => {
    const user = userEvent.setup({ delay: null });
    let currentServerRev = 1;
    const submissions: PersonalMinimaUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/profiles/minima" && req.method === "GET") {
          return jsonResponse(currentServerRev === 1 ? makeMinima(1, 2500) : makeMinima(2, 2800));
        }
        if (url.pathname === "/api/profiles/minima" && req.method === "PUT") {
          submissions.push(JSON.parse(await req.text()));
          return jsonResponse({ message: "revision conflict", code: "stale_revision" }, 409);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <Toaster>
          <PersonalMinimaPanel timeDisplay="utc" />
        </Toaster>
      </QueryClientProvider>,
    );

    const ceilingInput = await screen.findByLabelText("Ceiling minimum (ft AAL)");
    await user.clear(ceilingInput);
    await user.type(ceilingInput, "3000");

    // Simulate a background refetch arriving with rev 2 while the user has a dirty draft
    currentServerRev = 2;
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: PERSONAL_MINIMA_QUERY_KEY });
    });
    await waitFor(() => {
      expect(screen.getByText("rev 2")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Save minima revision" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });
    expect(submissions[0]?.base_rev_no).toBe(1);
  });

  test("PilotProfilePanel sends the rev_no captured when the draft started even after background refetch", async () => {
    const user = userEvent.setup({ delay: null });
    let currentServerRev = 1;
    const submissions: PilotProfileUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/profiles/pilot" && req.method === "GET") {
          return jsonResponse(currentServerRev === 1 ? makePilot(1, "LZZ1") : makePilot(2, "LZZ9"));
        }
        if (url.pathname === "/api/profiles/pilot" && req.method === "PUT") {
          submissions.push(JSON.parse(await req.text()));
          return jsonResponse({ message: "revision conflict", code: "stale_revision" }, 409);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <Toaster>
          <PilotProfilePanel timeDisplay="utc" />
        </Toaster>
      </QueryClientProvider>,
    );

    const homeBaseInput = await screen.findByLabelText("Home base (ICAO)");
    await user.clear(homeBaseInput);
    await user.type(homeBaseInput, "LZZ2");

    // Simulate a background refetch arriving with rev 2 while the user has a dirty draft
    currentServerRev = 2;
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: PILOT_PROFILE_QUERY_KEY });
    });
    await waitFor(() => {
      expect(screen.getByText("rev 2")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Save pilot profile" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });
    expect(submissions[0]?.base_rev_no).toBe(1);
  });

  test("AircraftTypeEditorDialog keeps draft and original base_rev_no when editing prop updates to newer rev_no", async () => {
    const user = userEvent.setup({ delay: null });
    const submissions: AircraftTypeUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/aircraft/types/type-1" && req.method === "PUT") {
          submissions.push(JSON.parse(await req.text()));
          return jsonResponse({ message: "revision conflict", code: "stale_revision" }, 409);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const makeType = (revNo: number, name: string): AircraftTypeDetail => ({
      id: "type-1",
      code: "TST-100",
      name,
      current_revision: {
        id: `type-rev-${revNo}`,
        rev_no: revNo,
        status: "unverified",
        confirmed_at: null,
        code: "TST-100",
        name,
        data: {
          identity: { code: "TST-100", name },
          limitations: { max_demonstrated_crosswind_kt: 15, mtow_kg: 1000 },
          fuel: { total_l: 150, unusable_l: 5, usable_l: 145 },
          cruise_default: { tas_kt: 110, fuel_flow_l_h: 30 },
        },
        data_hash: `hash-${revNo}`,
        created_at: "2026-12-18T10:00:00Z",
      },
      diff_from_previous: [],
      diff_from_last_confirmed: [],
      messages: [],
    });

    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <AircraftTypeEditorDialog
          open={true}
          editing={makeType(1, "Original Type")}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Wait for Base UI dialog initialFocus rAF to settle before focusing Display name
    await waitFor(() => {
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    });
    const nameInput = screen.getByLabelText("Display name");
    await user.clear(nameInput);
    await user.type(nameInput, "Draft Edited Type");

    rerender(
      <QueryClientProvider client={queryClient}>
        <AircraftTypeEditorDialog
          open={true}
          editing={makeType(2, "Server Updated Type")}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByLabelText("Display name")).toHaveValue("Draft Edited Type");
    await user.click(screen.getByRole("button", { name: "Save aircraft type" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });
    expect(submissions[0]?.base_rev_no).toBe(1);
    expect(submissions[0]?.name).toBe("Draft Edited Type");
  });

  test("RegistrationEditorDialog keeps draft and original base_rev_no when editing prop updates to newer rev_no", async () => {
    const user = userEvent.setup({ delay: null });
    const submissions: RegistrationUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        const url = new URL(req.url, window.location.origin);
        if (url.pathname === "/api/aircraft/registrations/reg-1" && req.method === "PUT") {
          submissions.push(JSON.parse(await req.text()));
          return jsonResponse({ message: "revision conflict", code: "stale_revision" }, 409);
        }
        return jsonResponse({ message: "not found" }, 404);
      }),
    });

    const typeItem: AircraftTypeDetail = {
      id: "type-1",
      code: "TST-100",
      name: "Test Type",
      current_revision: {
        id: "type-rev-1",
        rev_no: 1,
        status: "confirmed",
        confirmed_at: "2026-12-18T10:00:00Z",
        code: "TST-100",
        name: "Test Type",
        data: {
          identity: { code: "TST-100", name: "Test Type" },
          limitations: { max_demonstrated_crosswind_kt: 15, mtow_kg: 1000 },
          fuel: { total_l: 150, unusable_l: 5, usable_l: 145 },
          cruise_default: { tas_kt: 110, fuel_flow_l_h: 30 },
        },
        data_hash: "type-hash-1",
        created_at: "2026-12-18T10:00:00Z",
      },
      diff_from_previous: [],
      diff_from_last_confirmed: [],
      messages: [],
    };

    const makeReg = (revNo: number, emptyMassKg: number): RegistrationDetail => ({
      id: "reg-1",
      registration: "OE-TST1",
      type_id: "type-1",
      type_code: "TST-100",
      type_name: "Test Type",
      active: true,
      is_preferred: false,
      preferred_perf_options: null,
      current_revision: {
        id: `reg-rev-${revNo}`,
        rev_no: revNo,
        status: "unverified",
        confirmed_at: null,
        registration: "OE-TST1",
        type_id: "type-1",
        type_code: "TST-100",
        active: true,
        data: {
          weight_and_balance: {
            empty_mass_kg: emptyMassKg,
            empty_arm_m: 2.2,
          },
        },
        data_hash: `reg-hash-${revNo}`,
        created_at: "2026-12-18T10:00:00Z",
      },
      diff_from_previous: [],
      diff_from_last_confirmed: [],
      messages: [],
    });

    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <RegistrationEditorDialog
          open={true}
          editing={makeReg(1, 700)}
          types={[typeItem]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const massInput = screen.getByLabelText("Empty mass (kg)");
    fireEvent.change(massInput, { target: { value: "715" } });

    rerender(
      <QueryClientProvider client={queryClient}>
        <RegistrationEditorDialog
          open={true}
          editing={makeReg(2, 730)}
          types={[typeItem]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByLabelText("Empty mass (kg)")).toHaveValue(715);
    await user.click(screen.getByRole("button", { name: "Save registration" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });
    expect(submissions[0]?.base_rev_no).toBe(1);
    expect(submissions[0]?.data?.weight_and_balance?.empty_mass_kg).toBe(715);
  });
});
