import { renderHook } from "@testing-library/react";
import { expect, test } from "vitest";

import { useLoadError } from "@/lib/use-load-error";

test("keeps the newer of two failures of the same millisecond while it is read again", () => {
  const read = (error: Error | null) => ({
    data: undefined,
    error,
    errorUpdatedAt: 1,
    isFetching: error === null,
  });
  const newer = new Error("newer");
  const { result, rerender } = renderHook(useLoadError, {
    initialProps: read(new Error("older")),
  });
  rerender(read(newer));

  rerender(read(null));

  expect(result.current).toBe(newer);
});
