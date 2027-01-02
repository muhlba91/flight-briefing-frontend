import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type {
  AircraftTypeDetail,
  AircraftTypeUpdate,
  RegistrationDetail,
  RegistrationUpdate,
} from "@/api";
import { client } from "@/api/client.gen";
import {
  AircraftTypeEditorDialog,
  isValidIsoCalendarDate,
  RegistrationEditorDialog,
  reconcileAircraftTypeCompanions,
} from "@/components/profiles/aircraft-forms";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeTypeWithCompanions(): AircraftTypeDetail {
  return {
    id: "type-1",
    code: "PA-28-TST",
    name: "PA-28 Test Trainer",
    current_revision: {
      id: "type-rev-1",
      rev_no: 1,
      code: "PA-28-TST",
      name: "PA-28 Test Trainer",
      data: {
        limitations: {
          max_demonstrated_crosswind_kt: 17,
          mtow_kg: 1150,
          mtow_native_lb: 2535,
          mtow_native_kg: 1150,
          max_ramp_kg: 1157,
          max_ramp_native_lb: 2550,
          max_baggage_kg: 90,
          max_baggage_native_lb: 200,
        },
        fuel: {
          total_l: 180,
          total_native_gal: 47.6,
          total_per_tank_l: 90,
          usable_l: 172,
          usable_native_gal: 45.4,
          usable_per_tank_l: 86,
          unusable_l: 8,
          unusable_native_gal: 2.1,
          unusable_per_tank_l: 4,
          taxi_fuel_l: 4,
          taxi_fuel_native_lb: 6.3,
        },
        cruise_default: {
          tas_kt: 112,
          fuel_flow_l_h: 34,
          fuel_flow_gph: 9.0,
        },
      },
      data_hash: "type-hash-1",
      status: "confirmed",
      confirmed_at: "2026-12-18T10:05:00Z",
      created_at: "2026-12-18T10:00:00Z",
    },
    diff_from_previous: [],
    diff_from_last_confirmed: [],
    messages: [],
  };
}

function makeRegistrationWithCompanions(): RegistrationDetail {
  return {
    id: "reg-1",
    registration: "OE-TST1",
    type_id: "type-1",
    type_code: "PA-28-TST",
    type_name: "PA-28 Test Trainer",
    active: true,
    is_preferred: false,
    preferred_perf_options: null,
    current_revision: {
      id: "reg-rev-1",
      rev_no: 1,
      registration: "OE-TST1",
      type_id: "type-1",
      type_code: "PA-28-TST",
      active: true,
      data: {
        fuel_flow_factor_pct: 5,
        weight_and_balance: {
          empty_mass_kg: 725,
          empty_arm_m: 2.21,
          empty_mass_lb: 1598.3,
          empty_arm_in: 87.0,
          empty_arm_computed_m: 2.21,
          empty_arm_computed_in: 87.0,
          empty_moment_kg_m: 1602.25,
          empty_moment_in_lb: 139052,
          weighing_date: "2024-06-15",
        },
      },
      data_hash: "reg-hash-1",
      status: "confirmed",
      confirmed_at: "2026-12-18T10:05:00Z",
      created_at: "2026-12-18T10:00:00Z",
    },
    diff_from_previous: [],
    diff_from_last_confirmed: [],
    messages: [],
  };
}

function renderWithQueryClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("AircraftTypeEditorDialog stale companion handling", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("warns before saving and omits stale companion fields when SI fields change", async () => {
    const user = userEvent.setup();
    const editing = makeTypeWithCompanions();
    const submissions: AircraftTypeUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        submissions.push(JSON.parse(await req.text()));
        return jsonResponse(editing);
      }),
    });

    renderWithQueryClient(
      <AircraftTypeEditorDialog
        open={true}
        editing={editing}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onReload={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Edit PA-28-TST" });

    const mtowInput = within(dialog).getByLabelText("MTOW (kg)");
    const totalFuelInput = within(dialog).getByLabelText("Total fuel (l)");
    const cruiseFlowInput = within(dialog).getByLabelText("Cruise fuel flow (l/h)");

    await user.clear(mtowInput);
    await user.type(mtowInput, "1200");
    await user.clear(totalFuelInput);
    await user.type(totalFuelInput, "190");
    await user.clear(cruiseFlowInput);
    await user.type(cruiseFlowInput, "36");

    const notice = within(dialog).getByRole("status");
    expect(notice).toHaveTextContent("limitations.mtow_native_lb");
    expect(notice).toHaveTextContent("limitations.mtow_native_kg");
    expect(notice).toHaveTextContent("fuel.total_native_gal");
    expect(notice).toHaveTextContent("fuel.total_per_tank_l");
    expect(notice).toHaveTextContent("cruise_default.fuel_flow_gph");

    await user.click(within(dialog).getByRole("button", { name: "Save aircraft type" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });

    const submitted = submissions[0];
    expect(submitted?.data.limitations.mtow_kg).toBe(1200);
    expect("mtow_native_lb" in (submitted?.data.limitations ?? {})).toBe(false);
    expect("mtow_native_kg" in (submitted?.data.limitations ?? {})).toBe(false);

    expect(submitted?.data.fuel.total_l).toBe(190);
    expect("total_native_gal" in (submitted?.data.fuel ?? {})).toBe(false);
    expect("total_per_tank_l" in (submitted?.data.fuel ?? {})).toBe(false);

    expect(submitted?.data.cruise_default.fuel_flow_l_h).toBe(36);
    expect("fuel_flow_gph" in (submitted?.data.cruise_default ?? {})).toBe(false);

    // Untouched SI fields keep their companions
    expect(submitted?.data.fuel.usable_native_gal).toBe(45.4);
    expect(submitted?.data.fuel.unusable_native_gal).toBe(2.1);
  });
});

describe("RegistrationEditorDialog companion handling and input validation", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("warns before saving and omits stale companion fields including empty_moment_kg_m when empty mass or arm changes", async () => {
    const user = userEvent.setup();
    const type = makeTypeWithCompanions();
    const editing = makeRegistrationWithCompanions();
    const submissions: RegistrationUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        submissions.push(JSON.parse(await req.text()));
        return jsonResponse(editing);
      }),
    });

    renderWithQueryClient(
      <RegistrationEditorDialog
        open={true}
        editing={editing}
        types={[type]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onReload={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Edit OE-TST1" });
    const massInput = within(dialog).getByLabelText("Empty mass (kg)");
    const armInput = within(dialog).getByLabelText("Empty arm (m)");

    await user.clear(massInput);
    await user.type(massInput, "740");
    await user.clear(armInput);
    await user.type(armInput, "2.25");

    const notice = within(dialog).getByRole("status");
    expect(notice).toHaveTextContent(
      /remove stale companion fields because their base values changed/i,
    );
    expect(notice).not.toHaveTextContent(/recompute/i);
    expect(notice).not.toHaveTextContent("1665");
    expect(notice).toHaveTextContent("weight_and_balance.empty_moment_kg_m");
    expect(notice).toHaveTextContent("weight_and_balance.empty_mass_lb");
    expect(notice).toHaveTextContent("weight_and_balance.empty_arm_in");
    expect(notice).toHaveTextContent("weight_and_balance.empty_arm_computed_m");
    expect(notice).toHaveTextContent("weight_and_balance.empty_arm_computed_in");
    expect(notice).toHaveTextContent("weight_and_balance.empty_moment_in_lb");

    await user.click(within(dialog).getByRole("button", { name: "Save registration" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });

    const wb = submissions[0]?.data.weight_and_balance;
    expect(wb?.empty_mass_kg).toBe(740);
    expect(wb?.empty_arm_m).toBe(2.25);
    expect("empty_moment_kg_m" in (wb ?? {})).toBe(false);
    expect("empty_mass_lb" in (wb ?? {})).toBe(false);
    expect("empty_arm_in" in (wb ?? {})).toBe(false);
    expect("empty_arm_computed_m" in (wb ?? {})).toBe(false);
    expect("empty_arm_computed_in" in (wb ?? {})).toBe(false);
    expect("empty_moment_in_lb" in (wb ?? {})).toBe(false);
  });

  test("drops empty_moment_kg_m and computed empty arm companions when only empty mass changes", async () => {
    const user = userEvent.setup();
    const type = makeTypeWithCompanions();
    const editing = makeRegistrationWithCompanions();
    const submissions: RegistrationUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        submissions.push(JSON.parse(await req.text()));
        return jsonResponse(editing);
      }),
    });

    renderWithQueryClient(
      <RegistrationEditorDialog
        open={true}
        editing={editing}
        types={[type]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onReload={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Edit OE-TST1" });
    const massInput = within(dialog).getByLabelText("Empty mass (kg)");

    await user.clear(massInput);
    await user.type(massInput, "740");

    const notice = within(dialog).getByRole("status");
    expect(notice).not.toHaveTextContent(/recompute/i);
    expect(notice).not.toHaveTextContent("1635.4");
    expect(notice).toHaveTextContent("weight_and_balance.empty_moment_kg_m");
    expect(notice).toHaveTextContent("weight_and_balance.empty_mass_lb");
    expect(notice).toHaveTextContent("weight_and_balance.empty_arm_computed_m");
    expect(notice).toHaveTextContent("weight_and_balance.empty_arm_computed_in");
    expect(notice).toHaveTextContent("weight_and_balance.empty_moment_in_lb");
    expect(notice).not.toHaveTextContent("weight_and_balance.empty_arm_in");

    await user.click(within(dialog).getByRole("button", { name: "Save registration" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });

    const wb = submissions[0]?.data.weight_and_balance;
    expect(wb?.empty_mass_kg).toBe(740);
    expect(wb?.empty_arm_m).toBe(2.21);
    expect(wb?.empty_arm_in).toBe(87.0);
    expect("empty_moment_kg_m" in (wb ?? {})).toBe(false);
    expect("empty_mass_lb" in (wb ?? {})).toBe(false);
    expect("empty_arm_computed_m" in (wb ?? {})).toBe(false);
    expect("empty_arm_computed_in" in (wb ?? {})).toBe(false);
    expect("empty_moment_in_lb" in (wb ?? {})).toBe(false);
  });

  test("preserves empty_moment_kg_m and companion fields untouched when only unrelated fields change", async () => {
    const user = userEvent.setup();
    const type = makeTypeWithCompanions();
    const editing = makeRegistrationWithCompanions();
    const submissions: RegistrationUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        submissions.push(JSON.parse(await req.text()));
        return jsonResponse(editing);
      }),
    });

    renderWithQueryClient(
      <RegistrationEditorDialog
        open={true}
        editing={editing}
        types={[type]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onReload={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Edit OE-TST1" });
    const factorInput = within(dialog).getByLabelText("Fuel-flow factor (%, optional)");

    await user.clear(factorInput);
    await user.type(factorInput, "8");

    expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Save registration" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });

    const wb = submissions[0]?.data.weight_and_balance;
    expect(submissions[0]?.data.fuel_flow_factor_pct).toBe(8);
    expect(wb?.empty_mass_kg).toBe(725);
    expect(wb?.empty_arm_m).toBe(2.21);
    expect(wb?.empty_moment_kg_m).toBe(1602.25);
    expect(wb?.empty_mass_lb).toBe(1598.3);
    expect(wb?.empty_arm_in).toBe(87.0);
    expect(wb?.empty_arm_computed_m).toBe(2.21);
    expect(wb?.empty_arm_computed_in).toBe(87.0);
    expect(wb?.empty_moment_in_lb).toBe(139052);
  });

  test("rejects hex, binary, octal, and scientific fuel_flow_factor_pct literals while accepting plain decimals", async () => {
    const user = userEvent.setup();
    const type = makeTypeWithCompanions();
    const editing = makeRegistrationWithCompanions();
    const submissions: RegistrationUpdate[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(input);
      submissions.push(JSON.parse(await req.text()));
      return jsonResponse(editing);
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: fetchMock,
    });

    renderWithQueryClient(
      <RegistrationEditorDialog
        open={true}
        editing={editing}
        types={[type]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onReload={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Edit OE-TST1" });
    const factorInput = within(dialog).getByLabelText("Fuel-flow factor (%, optional)");
    const saveButton = within(dialog).getByRole("button", { name: "Save registration" });

    for (const nonDecimal of ["0x10", "0X10", "0b10", "0o10", "1e2", "1E2", "Infinity", "NaN"]) {
      await user.clear(factorInput);
      await user.type(factorInput, nonDecimal);
      await user.click(saveButton);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(within(dialog).getAllByText(/non-negative number/i).length).toBeGreaterThanOrEqual(1);
      expect(factorInput).toHaveAttribute("aria-invalid", "true");
    }

    for (const validFactor of ["0", "5", "4.5"]) {
      await user.clear(factorInput);
      await user.type(factorInput, validFactor);
      await user.click(saveButton);

      await waitFor(() => {
        expect(submissions).toHaveLength(1);
      });
      expect(submissions[0]?.data.fuel_flow_factor_pct).toBe(Number(validFactor));
      submissions.length = 0;
    }
  });

  test("rejects unreadable fuel_flow_factor_pct and invalid weighing_date instead of clearing stored values", async () => {
    const user = userEvent.setup();
    const type = makeTypeWithCompanions();
    const editing = makeRegistrationWithCompanions();
    const fetchMock = vi.fn(async () => jsonResponse(editing));

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: fetchMock,
    });

    renderWithQueryClient(
      <RegistrationEditorDialog
        open={true}
        editing={editing}
        types={[type]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onReload={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Edit OE-TST1" });
    const factorInput = within(dialog).getByLabelText("Fuel-flow factor (%, optional)");
    const dateInput = within(dialog).getByLabelText("Weighing date (YYYY-MM-DD, optional)");
    const saveButton = within(dialog).getByRole("button", { name: "Save registration" });

    for (const invalidFactor of ["abc", "10%", "-5"]) {
      await user.clear(factorInput);
      await user.type(factorInput, invalidFactor);
      await user.click(saveButton);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(within(dialog).getAllByText(/non-negative number/i).length).toBeGreaterThanOrEqual(1);
      expect(factorInput).toHaveAttribute("aria-invalid", "true");
    }

    await user.clear(factorInput);
    await user.type(factorInput, "5");

    for (const invalidDate of ["2026-13-45", "2026-02-30", "not-a-date"]) {
      await user.clear(dateInput);
      await user.type(dateInput, invalidDate);
      await user.click(saveButton);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(within(dialog).getAllByText(/YYYY-MM-DD/i).length).toBeGreaterThanOrEqual(1);
      expect(dateInput).toHaveAttribute("aria-invalid", "true");
    }
  });

  test("allows intentionally clearing optional fuel_flow_factor_pct and weighing_date to empty", async () => {
    const user = userEvent.setup();
    const type = makeTypeWithCompanions();
    const editing = makeRegistrationWithCompanions();
    const submissions: RegistrationUpdate[] = [];

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(input);
        submissions.push(JSON.parse(await req.text()));
        return jsonResponse(editing);
      }),
    });

    renderWithQueryClient(
      <RegistrationEditorDialog
        open={true}
        editing={editing}
        types={[type]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onReload={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Edit OE-TST1" });
    await user.clear(within(dialog).getByLabelText("Fuel-flow factor (%, optional)"));
    await user.clear(within(dialog).getByLabelText("Weighing date (YYYY-MM-DD, optional)"));
    await user.click(within(dialog).getByRole("button", { name: "Save registration" }));

    await waitFor(() => {
      expect(submissions).toHaveLength(1);
    });
    expect(submissions[0]?.data.fuel_flow_factor_pct).toBeNull();
    expect(submissions[0]?.data.weight_and_balance.weighing_date).toBeNull();
  });
});

describe("aircraft form helpers", () => {
  test("reconcileAircraftTypeCompanions drops all stale native and per-tank companions when SI fields change", () => {
    const existing = makeTypeWithCompanions().current_revision.data;
    const { data, dropped } = reconcileAircraftTypeCompanions(existing, {
      ...existing,
      limitations: {
        ...existing.limitations,
        max_ramp_kg: 1160,
        max_baggage_kg: 80,
      },
      fuel: {
        ...existing.fuel,
        usable_l: 170,
        unusable_l: 10,
        taxi_fuel_l: 5,
      },
    });

    expect(dropped).toEqual([
      "limitations.max_ramp_native_lb",
      "limitations.max_baggage_native_lb",
      "fuel.usable_native_gal",
      "fuel.usable_per_tank_l",
      "fuel.unusable_native_gal",
      "fuel.unusable_per_tank_l",
      "fuel.taxi_fuel_native_lb",
    ]);
    expect("max_ramp_native_lb" in data.limitations).toBe(false);
    expect("max_baggage_native_lb" in data.limitations).toBe(false);
    expect("usable_native_gal" in data.fuel).toBe(false);
    expect("usable_per_tank_l" in data.fuel).toBe(false);
    expect("unusable_native_gal" in data.fuel).toBe(false);
    expect("unusable_per_tank_l" in data.fuel).toBe(false);
    expect("taxi_fuel_native_lb" in data.fuel).toBe(false);
  });

  test("isValidIsoCalendarDate validates real calendar dates including leap years", () => {
    expect(isValidIsoCalendarDate("2024-02-29")).toBe(true);
    expect(isValidIsoCalendarDate("2024-06-15")).toBe(true);
    expect(isValidIsoCalendarDate("2026-02-29")).toBe(false);
    expect(isValidIsoCalendarDate("2026-02-30")).toBe(false);
    expect(isValidIsoCalendarDate("2026-13-45")).toBe(false);
    expect(isValidIsoCalendarDate("not-a-date")).toBe(false);
  });
});

describe("an edit of an aircraft which is gone", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  function open(dialog: (onReload: () => void) => ReactNode) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "not found" }, 404)),
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const onReload = vi.fn<() => void>();
    render(<QueryClientProvider client={queryClient}>{dialog(onReload)}</QueryClientProvider>);
    return onReload;
  }

  test("closes off the names of a type in its options", async () => {
    const type = { ...makeTypeWithCompanions(), name: "\u05D0\u05D1" };
    open(() => (
      <RegistrationEditorDialog
        open={true}
        editing={null}
        types={[type]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onReload={vi.fn()}
      />
    ));

    await userEvent.click(screen.getByRole("combobox", { name: /type/i }));

    expect(
      await screen.findByRole("option", { name: `${type.code} (\u2068${type.name}\u2069)` }),
    ).toBeInTheDocument();
  });

  test.each([
    [
      "PA-28-TST",
      "Save aircraft type",
      (onReload: () => void) => (
        <AircraftTypeEditorDialog
          open={true}
          editing={makeTypeWithCompanions()}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={onReload}
        />
      ),
    ],
    [
      "OE-TST1",
      "Save registration",
      (onReload: () => void) => (
        <RegistrationEditorDialog
          open={true}
          editing={makeRegistrationWithCompanions()}
          types={[makeTypeWithCompanions()]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={onReload}
        />
      ),
    ],
    [
      "\u2068\u05D0\u05D1\u2069",
      "Save registration",
      (onReload: () => void) => (
        <RegistrationEditorDialog
          open={true}
          editing={{ ...makeRegistrationWithCompanions(), registration: "\u05D0\u05D1" }}
          types={[makeTypeWithCompanions()]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={onReload}
        />
      ),
    ],
  ])("says that %s no longer exists and reads the list again", async (name, button, dialog) => {
    const onReload = open(dialog);
    const save = screen.getByRole("button", { name: button });

    await userEvent.click(save);

    expect(
      await screen.findByText(`${name} no longer exists, so your changes were not saved.`),
    ).toBeInTheDocument();
    expect(save).toBeDisabled();
    expect(onReload).toHaveBeenCalled();
  });
});

describe("a save which the server refuses", () => {
  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test.each([
    [
      "fuel.usable_l",
      "Save aircraft type",
      "Usable fuel (l)",
      "Type code",
      () => (
        <AircraftTypeEditorDialog
          open={true}
          editing={makeTypeWithCompanions()}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={vi.fn()}
        />
      ),
    ],
    [
      "weight_and_balance.empty_mass_kg",
      "Save registration",
      "Empty mass (kg)",
      "Registration",
      () => (
        <RegistrationEditorDialog
          open={true}
          editing={makeRegistrationWithCompanions()}
          types={[makeTypeWithCompanions()]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onReload={vi.fn()}
        />
      ),
    ],
  ])(
    "shows it above the buttons and moves to the field of %s",
    async (field, button, label, other, ui) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async () =>
          jsonResponse(
            {
              message: "validation failed",
              messages: [{ severity: "error", code: "x", field, message: "of the backend" }],
            },
            422,
          ),
        ),
      });
      renderWithQueryClient(ui());

      await userEvent.click(screen.getByRole("button", { name: button }));

      const alert = await screen.findByRole("alert");
      expect(alert.closest('[data-slot="dialog-body"]')).toBeNull();
      await waitFor(() => expect(screen.getByLabelText(label)).toHaveFocus());
      expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true");

      await userEvent.type(screen.getByLabelText(other), "X");

      expect(screen.getByLabelText(other)).toHaveFocus();
    },
  );
});
