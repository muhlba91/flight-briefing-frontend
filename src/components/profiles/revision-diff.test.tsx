import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import {
  computeConfirmationRows,
  computeRevisionDiff,
  diffEntriesFromItems,
  flattenRecord,
  formatLeafValue,
  MAX_DIFF_DEPTH,
  RevisionDiff,
  valuesEqual,
} from "@/components/profiles/revision-diff";

function requireHtmlElement(node: Element | undefined, label: string): HTMLElement {
  if (!(node instanceof HTMLElement)) {
    throw new Error(`expected HTMLElement for ${label}`);
  }
  return node;
}

describe("computeRevisionDiff", () => {
  test("marks all fields as added when previous is null", () => {
    const diff = computeRevisionDiff(null, {
      registration: "OE-TST1",
      weight_and_balance: { empty_mass_kg: 725, empty_arm_m: 2.21 },
    });

    expect(diff).toEqual([
      { path: "registration", kind: "added", previous: undefined, next: "OE-TST1" },
      { path: "weight_and_balance.empty_arm_m", kind: "added", previous: undefined, next: 2.21 },
      { path: "weight_and_balance.empty_mass_kg", kind: "added", previous: undefined, next: 725 },
    ]);
  });

  test("detects added, removed, and changed nested fields while ignoring unchanged fields", () => {
    const previous = {
      personal_minima: {
        ceiling_aal_green_min_ft: 2500,
        visibility_green_min_km: 8,
        deprecated_field: true,
      },
      fuel_margins: { contingency_pct: 5, final_reserve_min: 30 },
    };
    const next = {
      personal_minima: {
        ceiling_aal_green_min_ft: 3000,
        visibility_green_min_km: 8,
        gust_spread_green_max_kt: 10,
      },
      fuel_margins: { contingency_pct: 10, final_reserve_min: 30 },
    };

    const diff = computeRevisionDiff(previous, next);
    expect(diff).toEqual([
      { path: "fuel_margins.contingency_pct", kind: "changed", previous: 5, next: 10 },
      {
        path: "personal_minima.ceiling_aal_green_min_ft",
        kind: "changed",
        previous: 2500,
        next: 3000,
      },
      {
        path: "personal_minima.deprecated_field",
        kind: "removed",
        previous: true,
        next: undefined,
      },
      {
        path: "personal_minima.gust_spread_green_max_kt",
        kind: "added",
        previous: undefined,
        next: 10,
      },
    ]);
  });

  test("caps recursion depth in flattenRecord at MAX_DIFF_DEPTH", () => {
    let deep: Record<string, unknown> = { leaf: 42 };
    for (let i = 0; i < MAX_DIFF_DEPTH + 10; i += 1) {
      deep = { n: deep };
    }
    const flattened = flattenRecord(deep);
    expect(flattened.size).toBe(1);
    const [key] = flattened.keys();
    expect(key?.split(".").length).toBe(MAX_DIFF_DEPTH);
  });
});

describe("diffEntriesFromItems, valuesEqual, and formatLeafValue", () => {
  test("classifies null old_value as added and null new_value as removed", () => {
    const entries = diffEntriesFromItems([
      { path: "fuel.taxi_fuel_l", old_value: null, new_value: 5 },
      { path: "legacy_note", old_value: "old", new_value: null },
      { path: "limitations.mtow_kg", old_value: 1100, new_value: 1150 },
    ]);

    expect(entries).toEqual([
      { path: "fuel.taxi_fuel_l", kind: "added", previous: undefined, next: 5 },
      { path: "legacy_note", kind: "removed", previous: "old", next: undefined },
      { path: "limitations.mtow_kg", kind: "changed", previous: 1100, next: 1150 },
    ]);
  });

  test("caps valuesEqual recursion depth and fails closed on deep or cyclic objects", () => {
    let deepA: Record<string, unknown> = { leaf: 1 };
    let deepB: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < MAX_DIFF_DEPTH + 2; i += 1) {
      deepA = { n: deepA };
      deepB = { n: deepB };
    }
    expect(valuesEqual(deepA, deepB)).toBe(false);

    const cyclicA: Record<string, unknown> = {};
    cyclicA.self = cyclicA;
    const cyclicB: Record<string, unknown> = {};
    cyclicB.self = cyclicB;
    expect(valuesEqual(cyclicA, cyclicB)).toBe(false);
    expect(formatLeafValue(cyclicA)).toBe("[nested value]");
  });
});

describe("computeConfirmationRows", () => {
  test("includes unchanged values alongside changed, added, and removed values", () => {
    const rows = computeConfirmationRows(
      { limitations: { mtow_kg: 1150, max_demonstrated_crosswind_kt: 15 }, old_note: "x" },
      {
        limitations: { mtow_kg: 1150, max_demonstrated_crosswind_kt: 17 },
        fuel: { usable_l: 172 },
      },
    );

    expect(rows).toEqual([
      { path: "fuel.usable_l", kind: "added", previous: undefined, next: 172 },
      {
        path: "limitations.max_demonstrated_crosswind_kt",
        kind: "changed",
        previous: 15,
        next: 17,
      },
      { path: "limitations.mtow_kg", kind: "unchanged", previous: 1150, next: 1150 },
      { path: "old_note", kind: "removed", previous: "x", next: undefined },
    ]);
  });

  test("retains null values and formats unset values as 'not set'", () => {
    const rowsWithoutBaseline = computeConfirmationRows(null, {
      fuel: { landing_allowance_l: null, usable_l: 172 },
    });
    expect(rowsWithoutBaseline).toEqual([
      { path: "fuel.landing_allowance_l", kind: "added", previous: undefined, next: null },
      { path: "fuel.usable_l", kind: "added", previous: undefined, next: 172 },
    ]);

    const rowsWithBaseline = computeConfirmationRows(
      { fuel: { landing_allowance_l: null } },
      { fuel: { landing_allowance_l: null } },
    );
    expect(rowsWithBaseline).toEqual([
      { path: "fuel.landing_allowance_l", kind: "unchanged", previous: null, next: null },
    ]);

    expect(formatLeafValue(null)).toBe("not set");
    expect(formatLeafValue(undefined)).toBe("not set");
  });
});

describe("RevisionDiff", () => {
  test("renders added, changed, and removed rows with summary counts", () => {
    const { container } = render(
      <RevisionDiff
        previous={{
          identity: { code: "TST-180" },
          limitations: { max_demonstrated_crosswind_kt: 15, mtow_kg: 1150 },
          legacy_note: "draft",
        }}
        next={{
          identity: { code: "TST-180" },
          limitations: { max_demonstrated_crosswind_kt: 17, mtow_kg: 1150 },
          fuel: { taxi_fuel_l: 5 },
        }}
      />,
    );

    expect(screen.getByText("1 added")).toBeInTheDocument();
    expect(screen.getByText("1 changed")).toBeInTheDocument();
    expect(screen.getByText("1 removed")).toBeInTheDocument();

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(3);

    const addedRow = requireHtmlElement(
      rows.find((r) => r.getAttribute("data-diff-kind") === "added"),
      "added row",
    );
    expect(within(addedRow).getByText("Taxi fuel (l)")).toBeInTheDocument();
    expect(within(addedRow).getByText("5")).toBeInTheDocument();

    const changedRow = requireHtmlElement(
      rows.find((r) => r.getAttribute("data-diff-kind") === "changed"),
      "changed row",
    );
    expect(within(changedRow).getByText("Max crosswind (kt)")).toBeInTheDocument();
    expect(within(changedRow).getByText("15")).toBeInTheDocument();
    expect(within(changedRow).getByText("17")).toBeInTheDocument();
    // for a screen reader, which sees neither the line through the old value nor the arrow
    expect(changedRow).toHaveTextContent("was 15 → now 17");
    expect(within(changedRow).getByText("was")).toHaveClass("sr-only");
    expect(within(changedRow).getByText("now")).toHaveClass("sr-only");

    const removedRow = requireHtmlElement(
      rows.find((r) => r.getAttribute("data-diff-kind") === "removed"),
      "removed row",
    );
    expect(within(removedRow).getByText("Legacy note")).toBeInTheDocument();
    expect(within(removedRow).getByText("draft")).toBeInTheDocument();

    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  test("renders empty message when there are no differences", () => {
    render(<RevisionDiff previous={{ home_base: "LZZ1" }} next={{ home_base: "LZZ1" }} />);
    expect(screen.getByText("No changes detected.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
