import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import type { PlausibilityMessage } from "@/api";
import { useRefusedField } from "@/lib/use-refused-field";

const REFUSALS: PlausibilityMessage[] = [
  { severity: "error", code: "x", field: "name", message: "of the backend" },
];
const FIELD_IDS = { name: "refused" };

function Form() {
  useRefusedField(REFUSALS, FIELD_IDS);
  return (
    <>
      <input id="refused" aria-label="Refused" />
      <input aria-label="Other" />
    </>
  );
}

test("moves to the refused field once, and not again with a later render", () => {
  const { rerender } = render(<Form />);
  expect(screen.getByLabelText("Refused")).toHaveFocus();
  screen.getByLabelText("Other").focus();

  rerender(<Form />);

  expect(screen.getByLabelText("Other")).toHaveFocus();
});

function Group({ hasEnabledControl }: { hasEnabledControl: boolean }) {
  useRefusedField(REFUSALS, FIELD_IDS);
  return (
    <fieldset id="refused" aria-label="Refused">
      <input aria-label="Locked" disabled />
      {hasEnabledControl ? <button type="button">Change</button> : null}
    </fieldset>
  );
}

test("passes over disabled controls", () => {
  render(<Group hasEnabledControl={true} />);

  expect(screen.getByRole("button", { name: "Change" })).toHaveFocus();
});

test("focuses the group itself when it has no control to take the focus", () => {
  render(<Group hasEnabledControl={false} />);

  expect(screen.getByRole("group", { name: "Refused" })).toHaveFocus();
});
