import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { LockedFields } from "@/components/locked-fields";

describe("LockedFields", () => {
  test("locks its fields and gives the focus back with the entry", () => {
    const view = (isLocked: boolean) => (
      <LockedFields isLocked={isLocked}>
        <input aria-label="Name" defaultValue="Entry" />
      </LockedFields>
    );
    const { rerender } = render(view(false));
    const field = screen.getByRole("textbox", { name: "Name" });
    field.focus();

    rerender(view(true));
    expect(field).toBeDisabled();
    field.blur();

    rerender(view(false));
    expect(field).toBeEnabled();
    expect(field).toHaveFocus();
    expect(field).toHaveValue("Entry");
  });
});
