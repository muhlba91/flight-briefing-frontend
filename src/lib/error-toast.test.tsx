import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "vitest";

import { Toaster, toast } from "@/components/ui/toast";
import { resetSessionStores } from "@/lib/auth";
import { closeErrorToast, showErrorToast } from "@/lib/error-toast";

const toasts = () => document.querySelectorAll('[data-slot="toast"]');

afterEach(() => {
  act(() => toast.close());
});

describe("error messages", () => {
  test("stay, and give way to the next one of the same action", async () => {
    render(<Toaster />);

    act(() => showErrorToast("save:a", "The first one."));
    act(() => showErrorToast("save:a", "The second one."));

    expect(await screen.findByText("The second one.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("The first one.")).not.toBeInTheDocument());
    act(() => closeErrorToast("save:a"));
    await waitFor(() => expect(toasts()).toHaveLength(0));
  });

  test("are closed for the next user, other messages not", async () => {
    render(<Toaster />);
    act(() => {
      showErrorToast("save:a", "A failure of one user.");
      toast.add({ title: "Kept", timeout: 0 });
    });
    await screen.findByText("A failure of one user.");

    act(() => resetSessionStores());

    await waitFor(() =>
      expect(screen.queryByText("A failure of one user.")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Kept")).toBeInTheDocument();
  });

  test("can be closed by keyboard, and by name without pointer or focus on them", async () => {
    const user = userEvent.setup();
    render(<Toaster />);
    act(() => showErrorToast("save:a", "The only one."));
    await screen.findByText("The only one.");

    // what a screen reader offers when it is swiped through
    const close = screen.getByRole("button", { name: "Close toast" });
    for (let presses = 0; presses < 5 && document.activeElement !== close; presses += 1) {
      await user.tab();
    }
    expect(close).toHaveFocus();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(toasts()).toHaveLength(0));
  });
});
