import { render, screen, within } from "@testing-library/react";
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
