import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { AircraftTypeDetail, RegistrationDetail } from "@/api";
import { client } from "@/api/client.gen";
import type { ConfirmTarget } from "@/components/profiles/aircraft-status";
import { ConfirmAircraftDialog } from "@/components/profiles/confirm-dialog";
import { Toaster, toast } from "@/components/ui/toast";

function renderConfirmDialog(target: ConfirmTarget) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ConfirmAircraftDialog
        target={target}
        onClose={vi.fn()}
        onConfirmed={vi.fn()}
        onReload={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

function makeRegistration(overrides?: Partial<RegistrationDetail>): RegistrationDetail {
  return {
    id: "reg-1",
    registration: "OE-TST1",
    type_id: "type-b",
    type_code: "TYPE-B",
    type_name: "Test Type Bravo",
    active: false,
    is_preferred: false,
    preferred_perf_options: null,
    current_revision: {
      id: "reg-rev-2",
      rev_no: 2,
      registration: "OE-TST1",
      type_id: "type-b",
      type_code: "TYPE-B",
      active: false,
      data: {
        weight_and_balance: {
          empty_mass_kg: 725,
          empty_arm_m: 2.21,
          weighing_date: null,
        },
      },
      data_hash: "reg-hash-2",
      status: "unverified",
      confirmed_at: null,
      created_at: "2026-12-19T10:00:00Z",
    },
    last_confirmed_revision: {
      id: "reg-rev-1",
      rev_no: 1,
      registration: "OE-TST1",
      type_id: "type-a",
      type_code: "TYPE-A",
      active: true,
      data: {
        weight_and_balance: {
          empty_mass_kg: 725,
          empty_arm_m: 2.21,
          weighing_date: null,
        },
      },
      data_hash: "reg-hash-1",
      status: "confirmed",
      confirmed_at: "2026-12-18T10:05:00Z",
      created_at: "2026-12-18T10:00:00Z",
    },
    diff_from_previous: [],
    diff_from_last_confirmed: [
      { path: "type_code", old_value: "TYPE-A", new_value: "TYPE-B" },
      { path: "active", old_value: true, new_value: false },
    ],
    messages: [],
    ...overrides,
  };
}

function makeAircraftType(overrides?: Partial<AircraftTypeDetail>): AircraftTypeDetail {
  return {
    id: "type-1",
    code: "TST-200",
    name: "Test 200 Updated",
    current_revision: {
      id: "type-rev-2",
      rev_no: 2,
      code: "TST-200",
      name: "Test 200 Updated",
      data: {
        limitations: {
          max_demonstrated_crosswind_kt: 15,
          mtow_kg: 1150,
        },
        fuel: {
          total_l: 180,
          unusable_l: 8,
          usable_l: 172,
          landing_allowance_l: null,
        },
        cruise_default: {
          tas_kt: 110,
          fuel_flow_l_h: 32,
        },
      },
      data_hash: "type-hash-2",
      status: "unverified",
      confirmed_at: null,
      created_at: "2026-12-19T10:00:00Z",
    },
    last_confirmed_revision: {
      id: "type-rev-1",
      rev_no: 1,
      code: "TST-100",
      name: "Test 100 Original",
      data: {
        limitations: {
          max_demonstrated_crosswind_kt: 15,
          mtow_kg: 1150,
        },
        fuel: {
          total_l: 180,
          unusable_l: 8,
          usable_l: 172,
          landing_allowance_l: null,
        },
        cruise_default: {
          tas_kt: 110,
          fuel_flow_l_h: 32,
        },
      },
      data_hash: "type-hash-1",
      status: "confirmed",
      confirmed_at: "2026-12-18T10:05:00Z",
      created_at: "2026-12-18T10:00:00Z",
    },
    diff_from_previous: [],
    diff_from_last_confirmed: [
      { path: "code", old_value: "TST-100", new_value: "TST-200" },
      { path: "name", old_value: "Test 100 Original", new_value: "Test 200 Updated" },
    ],
    messages: [],
    ...overrides,
  };
}

describe("ConfirmAircraftDialog", () => {
  test("displays registration identity fields and highlights type_code and active changes from diff_from_last_confirmed", () => {
    const reg = makeRegistration();
    renderConfirmDialog({ kind: "registration", item: reg });

    const dialog = screen.getByRole("dialog", { name: /Review & confirm OE-TST1/i });
    expect(
      within(dialog).getByText(/Highlighting 2 changes since last confirmed revision \(rev 1\)/i),
    ).toBeInTheDocument();

    const rowOf = (label: string) => within(dialog).getAllByText(label)[0]?.closest("li");

    expect(rowOf("Registration")).toHaveTextContent("OE-TST1");
    expect(rowOf("Aircraft type")).toHaveAttribute("data-confirm-kind", "changed");
    expect(rowOf("Aircraft type")).toHaveTextContent("was TYPE-A → now TYPE-B (Test Type Bravo)");
    expect(rowOf("Active")).toHaveAttribute("data-confirm-kind", "changed");
    expect(rowOf("Active")).toHaveTextContent("was Active → now Inactive");
    expect(within(dialog).queryByText("type_code")).not.toBeInTheDocument();
  });

  test("displays aircraft type code and name from revision snapshot and highlights identity changes", () => {
    const type = makeAircraftType({
      code: "PARENT-CODE",
      name: "Parent Name",
    });
    renderConfirmDialog({ kind: "type", item: type });

    const dialog = screen.getByRole("dialog", { name: /Review & confirm TST-200/i });
    expect(
      within(dialog).getByText(/Highlighting 2 changes since last confirmed revision \(rev 1\)/i),
    ).toBeInTheDocument();

    const rowOf = (label: string) => within(dialog).getByText(label).closest("li");

    expect(rowOf("Type code")).toHaveAttribute("data-confirm-kind", "changed");
    expect(rowOf("Type code")).toHaveTextContent("was TST-100 → now TST-200");
    expect(rowOf("Display name")).toHaveAttribute("data-confirm-kind", "changed");
    expect(rowOf("Display name")).toHaveTextContent("was Test 100 Original → now Test 200 Updated");
  });

  test("lists set values first, then what a check lacks, and collapses other unset ones", () => {
    const reg = makeRegistration({ last_confirmed_revision: undefined });
    reg.current_revision.data = {
      ...reg.current_revision.data,
      operator: null,
      variant: null,
    };
    renderConfirmDialog({ kind: "registration", item: reg });

    const dialog = screen.getByRole("dialog", { name: /Review & confirm OE-TST1/i });
    const headings = within(dialog)
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent)
      .filter((text) => text?.includes("·"));
    const collapsed = within(dialog).getByText("Not set · 2").closest("details");

    expect(headings).toEqual([
      expect.stringMatching(/^Values · \d+$/),
      "Not set, needed for a check · 3",
    ]);
    expect(collapsed).not.toHaveAttribute("open");
    expect(collapsed).toHaveTextContent("Operator");
    expect(collapsed).toHaveTextContent("Variant");
    expect(within(dialog).queryByRole("table")).not.toBeInTheDocument();
  });

  const EVERY_AIRCRAFT = "Confirming means these values fit every aircraft you put on this type.";

  test("says for a type that its values hold for every aircraft on it", () => {
    renderConfirmDialog({ kind: "type", item: makeAircraftType() });

    expect(screen.getByText(EVERY_AIRCRAFT)).toBeInTheDocument();
  });

  test("says nothing of other aircraft for a registration", () => {
    renderConfirmDialog({ kind: "registration", item: makeRegistration() });

    expect(screen.queryByText(EVERY_AIRCRAFT)).not.toBeInTheDocument();
  });

  test("renders null values and omitted safety-relevant optional fields as 'not set' for aircraft types", () => {
    const type = makeAircraftType({
      last_confirmed_revision: undefined,
      diff_from_last_confirmed: [],
    });
    renderConfirmDialog({ kind: "type", item: type });

    const dialog = screen.getByRole("dialog", { name: /Review & confirm TST-200/i });
    const requiredTypePaths = [
      "ICAO type designator",
      "Wake turbulence category",
      "Max ramp mass (kg)",
      "Max baggage (kg)",
      "Taxi fuel (l)",
      "Landing allowance (l)",
      "Fuel density (kg/l)",
    ];

    for (const path of requiredTypePaths) {
      const row = within(dialog).getByText(path).closest("li");
      expect(row).not.toBeNull();
      if (row) {
        expect(within(row).getAllByText("not set").length).toBeGreaterThanOrEqual(1);
      }
    }
  });

  test("renders null values and omitted safety-relevant optional fields as 'not set' for registrations", () => {
    const reg = makeRegistration();
    renderConfirmDialog({ kind: "registration", item: reg });

    const dialog = screen.getByRole("dialog", { name: /Review & confirm OE-TST1/i });
    const requiredRegPaths = ["Empty moment (kg m)", "Weighing date", "Fuel-flow factor (%)"];

    for (const path of requiredRegPaths) {
      const row = within(dialog).getByText(path).closest("li");
      expect(row).not.toBeNull();
      if (row) {
        expect(within(row).getAllByText("not set").length).toBeGreaterThanOrEqual(1);
      }
    }

    const header = dialog.querySelector('[data-slot="dialog-header"]');
    const body = dialog.querySelector('[data-slot="dialog-body"]');
    const footer = dialog.querySelector('[data-slot="dialog-footer"]');
    expect(header).not.toBeNull();
    expect(body).not.toBeNull();
    expect(footer).not.toBeNull();
    expect(body?.contains(footer)).toBe(false);
    expect(body?.contains(header)).toBe(false);
  });
});

describe("a confirmation which fails", () => {
  afterEach(() => {
    act(() => toast.close());
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  function open(answer: () => Response | Promise<Response>, item = makeRegistration()) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const writes: string[] = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        writes.push((input as Request).url);
        return answer();
      }),
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const onReload = vi.fn<() => void>();
    const view = (isOpen: boolean) => (
      <QueryClientProvider client={queryClient}>
        <Toaster>
          {isOpen ? (
            <ConfirmAircraftDialog
              target={{ kind: "registration", item }}
              onClose={vi.fn()}
              onConfirmed={vi.fn()}
              onReload={onReload}
            />
          ) : null}
        </Toaster>
      </QueryClientProvider>
    );
    const { rerender } = render(view(true));
    const confirm = () =>
      userEvent.click(screen.getByRole("button", { name: "Confirm against POH" }));
    return { writes, onReload, confirm, leave: () => rerender(view(false)) };
  }

  const failure = (status: number) =>
    new Response(JSON.stringify({ message: "no" }), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  test("shows a refused confirm and Reload latest above the buttons", async () => {
    const { confirm } = open(
      () =>
        new Response(JSON.stringify({ message: "no", code: "revision_not_confirmable" }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        }),
    );

    await confirm();

    const alert = await screen.findByRole("alert");
    expect(alert.closest('[data-slot="dialog-body"]')).toBeNull();
    expect(within(alert).getByRole("button", { name: "Reload latest" })).toBeInTheDocument();
  });

  test("says that the aircraft no longer exists", async () => {
    const { confirm, onReload } = open(() => failure(404));

    await confirm();

    expect(
      await screen.findByText("OE-TST1 no longer exists, so it was not confirmed."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm against POH" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Reload latest" })).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("alert")).getByRole("button", { name: "Close" }),
    ).toBeInTheDocument();
    expect(onReload).toHaveBeenCalled();
  });

  test("is reported after the dialog was left", async () => {
    let answer: (response: Response) => void = () => {};
    const view = open(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    await view.confirm();
    await waitFor(() => expect(view.writes).toHaveLength(1));
    view.leave();

    await act(async () => answer(failure(500)));

    expect(
      await screen.findByText("Could not confirm OE-TST1. Review it again to confirm it."),
    ).toBeInTheDocument();
  });

  test("closes off a name from right to left in a late message", async () => {
    let answer: (response: Response) => void = () => {};
    const item = makeRegistration();
    item.registration = "\u05D0\u05D1";
    const view = open(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
      item,
    );
    await view.confirm();
    await waitFor(() => expect(view.writes).toHaveLength(1));
    view.leave();

    await act(async () => answer(failure(401)));

    expect(
      await screen.findByText(/^\u2068\u05D0\u05D1\u2069 was not confirmed/),
    ).toBeInTheDocument();
  });
});
