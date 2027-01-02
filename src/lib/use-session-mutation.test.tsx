import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";

import { useSessionMutation } from "@/lib/use-session-mutation";

test("sends one request for two taps, and another one after the answer", async () => {
  let answer: () => void = () => {};
  const send = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
  );
  const queryClient = new QueryClient();
  const { result } = renderHook(() => useSessionMutation<void, void>({ mutationFn: send }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });

  act(() => {
    result.current.mutate();
    result.current.mutate();
  });
  await waitFor(() => expect(result.current.isPending).toBe(true));
  expect(send).toHaveBeenCalledTimes(1);

  await act(async () => answer());
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  act(() => result.current.mutate());

  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
});

test("offers no argument which the guard would drop", () => {
  const queryClient = new QueryClient();
  const { result } = renderHook(
    () => useSessionMutation<void, void>({ mutationFn: async () => {} }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    },
  );

  // checked by the type check alone, so that nothing is called
  const check = () => {
    // @ts-expect-error no options for one call
    result.current.mutate(undefined, {});
    // @ts-expect-error it would pass the guard
    result.current.mutateAsync();
  };
  expect(check).toBeTypeOf("function");
});
