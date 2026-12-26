import { act, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, test } from "vitest";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

function DialogScrollHarness() {
  const [active, setActive] = useState<"first" | "second" | null>("first");

  return (
    <div>
      <button type="button" onClick={() => setActive("first")}>
        Open first
      </button>
      <button type="button" onClick={() => setActive("second")}>
        Open second
      </button>
      <button type="button" onClick={() => setActive(null)}>
        Close active
      </button>

      <Dialog open={active === "first"} onOpenChange={(open) => (!open ? setActive(null) : null)}>
        <DialogContent className="max-h-[85dvh] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>First dialog</DialogTitle>
            <DialogDescription>Pinned header description.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <p>Scrollable first body content</p>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={() => setActive(null)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={active === "second"} onOpenChange={(open) => (!open ? setActive(null) : null)}>
        <DialogContent className="max-h-[85dvh] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Second dialog</DialogTitle>
            <DialogDescription>Pinned header for second dialog.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <p>Scrollable second body content</p>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={() => setActive(null)}>
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

describe("Dialog layout and scroll reset", () => {
  test("pins header and footer around a scrollable DialogBody", () => {
    render(<DialogScrollHarness />);

    const dialog = screen.getByRole("dialog", { name: "First dialog" });
    expect(dialog.className).toContain("flex");
    expect(dialog.className).toContain("flex-col");
    expect(dialog.className).toContain("overflow-hidden");
    expect(dialog.className).toContain("max-h-[85dvh]");

    const header = dialog.querySelector('[data-slot="dialog-header"]');
    const body = dialog.querySelector('[data-slot="dialog-body"]');
    const footer = dialog.querySelector('[data-slot="dialog-footer"]');

    expect(header).not.toBeNull();
    expect(body).not.toBeNull();
    expect(footer).not.toBeNull();

    expect(header?.className).toContain("shrink-0");
    expect(footer?.className).toContain("shrink-0");
    expect(body?.className).toContain("min-h-0");
    expect(body?.className).toContain("flex-1");
    expect(body?.className).toContain("overflow-y-auto");
    expect(within(footer as HTMLElement).getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  test("resets DialogBody scrollTop to 0 on reopen and when switching dialogs", () => {
    const { rerender } = render(
      <Dialog open={true}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p>Long body</p>
          </DialogBody>
          <DialogFooter>
            <Button type="button">Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    const firstDialog = screen.getByRole("dialog", { name: "Import" });
    const firstBody = firstDialog.querySelector<HTMLElement>('[data-slot="dialog-body"]');
    expect(firstBody).not.toBeNull();
    if (firstBody) {
      firstBody.scrollTop = 420;
      expect(firstBody.scrollTop).toBe(420);
    }

    rerender(
      <Dialog open={false}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p>Long body</p>
          </DialogBody>
          <DialogFooter>
            <Button type="button">Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    rerender(
      <Dialog open={true}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Review</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p>Another long body</p>
          </DialogBody>
          <DialogFooter>
            <Button type="button">Confirm</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    const reopenedDialog = screen.getByRole("dialog", { name: "Review" });
    const reopenedBody = reopenedDialog.querySelector<HTMLElement>('[data-slot="dialog-body"]');
    expect(reopenedBody).not.toBeNull();
    expect(reopenedBody?.scrollTop).toBe(0);
    expect(reopenedDialog.scrollTop).toBe(0);
  });
});

function Held({ state = "ready" }: { state?: "ready" | "disabled" | "busy" | "gone" | "hidden" }) {
  return (
    <>
      <button type="button">Outside</button>
      <Dialog open={true}>
        <DialogContent showCloseButton={false}>
          <DialogTitle>Held</DialogTitle>
          {state === "gone" ? null : (
            <Button
              disabled={state === "disabled" || state === "busy"}
              focusableWhenDisabled={state === "busy"}
              hidden={state === "hidden"}
            >
              Send
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

describe("Dialog focus", () => {
  async function focusSend() {
    const view = render(<Held />);
    const send = await screen.findByRole("button", { name: "Send" });
    // after the dialog has placed its first focus
    await waitFor(() => expect(screen.getByRole("dialog")).toContainElement(focused()));
    act(() => send.focus());
    return view;
  }

  const focused = () => document.activeElement as HTMLElement;

  test.each(["disabled", "gone", "hidden"] as const)(
    "takes the focus of a button which is %s",
    async (state) => {
      const view = await focusSend();

      view.rerender(<Held state={state} />);

      await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
    },
  );

  test("leaves the focus on a disabled button which stays focusable", async () => {
    const view = await focusSend();

    view.rerender(<Held state="busy" />);
    // the observer reports before the next task
    await act(async () => {});

    expect(screen.getByRole("button", { name: "Send" })).toHaveFocus();
  });

  test("leaves the focus where it was moved outside, as into the list of a select", async () => {
    const view = await focusSend();
    // hidden from screen readers while the dialog is open
    const outside = screen.getByRole("button", { name: "Outside", hidden: true });
    act(() => outside.focus());

    view.rerender(<Held state="gone" />);
    await act(async () => {});

    expect(outside).toHaveFocus();
  });
});
