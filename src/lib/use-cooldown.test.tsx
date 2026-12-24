import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { useCooldown } from "@/lib/use-cooldown";

const pass = (milliseconds: number) => act(() => vi.advanceTimersByTimeAsync(milliseconds));

describe("useCooldown", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    ["the server's wait", 2, 2],
    ["the backend's default", null, 15],
  ])("counts %s down to nothing", async (_name, retryAfter, seconds) => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useCooldown());

    act(() => result.current.startCooldown(retryAfter));
    expect(result.current.cooldown?.secondsLeft).toBe(seconds);
    await pass(1_000);
    expect(result.current.cooldown?.secondsLeft).toBe(seconds - 1);
    for (let left = seconds - 1; left > 0; left -= 1) {
      await pass(1_000);
    }
    expect(result.current.cooldown).toBeNull();
  });

  test("ends when it is cleared", () => {
    const { result } = renderHook(() => useCooldown());

    act(() => result.current.startCooldown(30));
    act(() => result.current.clearCooldown());

    expect(result.current.cooldown).toBeNull();
  });
});
