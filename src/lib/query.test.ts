import { QueryObserver } from "@tanstack/react-query";
import { describe, expect, test, vi } from "vitest";

import { getListFailureState, recordListOnlineFailure } from "@/lib/briefing-trust";
import { attachOnlineReconnectRefetch, createQueryClient, shouldRetryQuery } from "@/lib/query";

describe("shouldRetryQuery", () => {
  test("stops retrying after two failures", () => {
    expect(shouldRetryQuery(0, { status: 500 })).toBe(true);
    expect(shouldRetryQuery(1, { status: 503 })).toBe(true);
    expect(shouldRetryQuery(2, { status: 500 })).toBe(false);
    expect(shouldRetryQuery(3, new Error("network"))).toBe(false);
  });

  test.each([400, 401, 403, 404, 409, 422])(
    "does not retry client error status %i on direct or response objects",
    (status) => {
      expect(shouldRetryQuery(0, { status })).toBe(false);
      expect(shouldRetryQuery(0, { response: { status } })).toBe(false);
    },
  );

  test.each([408, 429, 500, 502, 503, 504])("retries transient HTTP status %i", (status) => {
    expect(shouldRetryQuery(0, { status })).toBe(true);
    expect(shouldRetryQuery(1, { response: { status } })).toBe(true);
  });

  test("retries network and non-HTTP errors below the retry cap", () => {
    expect(shouldRetryQuery(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetryQuery(1, null)).toBe(true);
    expect(shouldRetryQuery(1, "unknown")).toBe(true);
  });
});

describe("attachOnlineReconnectRefetch", () => {
  test("refetches active queries when the browser transitions offline to online", async () => {
    const queryClient = createQueryClient();
    const refetchSpy = vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
    const detach = attachOnlineReconnectRefetch(queryClient);

    try {
      window.dispatchEvent(new Event("offline"));
      expect(refetchSpy).not.toHaveBeenCalled();

      window.dispatchEvent(new Event("online"));
      expect(refetchSpy).toHaveBeenCalledWith({ type: "active" });
    } finally {
      detach();
      refetchSpy.mockRestore();
    }
  });

  test("marks listFailure retrying on reconnect only when the flights list query is active", () => {
    const queryClient = createQueryClient();
    const refetchSpy = vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
    const detach = attachOnlineReconnectRefetch(queryClient);

    try {
      recordListOnlineFailure("list error");
      expect(getListFailureState()?.retrying).toBe(false);

      // no active ["flights"] query: listFailure.retrying must stay false
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      expect(getListFailureState()?.retrying).toBe(false);

      // subscribe an active ["flights"] observer: reconnect marks listFailure retrying
      queryClient.setQueryData(["flights"], { has_more: false, items: [] });
      const observer = new QueryObserver(queryClient, {
        queryKey: ["flights"],
        queryFn: async () => ({ items: [] }),
        staleTime: Number.POSITIVE_INFINITY,
      });
      const unsubscribe = observer.subscribe(() => {});
      try {
        window.dispatchEvent(new Event("offline"));
        window.dispatchEvent(new Event("online"));
        expect(getListFailureState()?.retrying).toBe(true);
      } finally {
        unsubscribe();
      }
    } finally {
      detach();
      refetchSpy.mockRestore();
    }
  });
});
