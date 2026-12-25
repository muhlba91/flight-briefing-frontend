import { act, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { Toaster, toast } from "@/components/ui/toast";
import { SessionEndedError } from "@/lib/briefing-runs";
import { useLateFailure } from "@/lib/use-dialog-request";

describe("useLateFailure", () => {
  test("stays silent after a sign-out or a change of user", async () => {
    render(<Toaster />);
    const { result } = renderHook(() => useLateFailure(true));

    act(() => {
      result.current("save:a", new SessionEndedError(), () => "Of the previous user.");
    });

    expect(screen.queryByText("Of the previous user.")).toBeNull();
    act(() => toast.close());
  });
});
