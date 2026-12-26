import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, test, vi } from "vitest";

import type { FlightSummary } from "@/api";
import { client } from "@/api/client.gen";
import { endSession } from "@/lib/api-client";
import { SessionEndedError, withoutReplaced } from "@/lib/briefing-runs";
import { getListFailureState, recordListOnlineFailure } from "@/lib/briefing-trust";
import { flightsQueryOptions, saveSettings } from "@/lib/queries";
import { attachOnlineReconnectRefetch, createQueryClient, shouldRetryQuery } from "@/lib/query";
import { jsonResponse } from "@/test/runs";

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

describe("an aborted read of the flight list", () => {
  test("writes nothing to the stores when its answer still comes", async () => {
    let answer = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            answer = () =>
              resolve(
                jsonResponse({
                  has_more: false,
                  items: [
                    { id: "f", version_floor: 5, briefing_sequence: 5, changed_profiles: [] },
                  ],
                }),
              );
          }),
      ),
    });
    const queryClient = new QueryClient();
    const read = queryClient.fetchQuery(flightsQueryOptions(queryClient)).catch(() => {});
    await vi.waitFor(() => expect(client.getConfig().fetch).toHaveBeenCalled());

    await queryClient.cancelQueries();
    answer();
    await read;
    await new Promise((resolve) => setTimeout(resolve, 20));

    const cached = { id: "f", version_floor: 0 } as FlightSummary;
    expect(withoutReplaced(cached)).toBe(cached);
  });
});

describe("a save of the settings", () => {
  test.each(["the request", "the cancel"])(
    "whose session ends during %s fails, and ends no read of the next one",
    async (during) => {
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async () => {
          if (during === "the request") {
            endSession();
          }
          return jsonResponse({ theme: "dark" });
        }),
      });
      const queryClient = new QueryClient();
      const cancel = vi.spyOn(queryClient, "cancelQueries").mockImplementation(async () => {
        await Promise.resolve();
        endSession();
      });

      await expect(saveSettings({ theme: "dark" }, queryClient)).rejects.toBeInstanceOf(
        SessionEndedError,
      );

      expect(cancel).toHaveBeenCalledTimes(during === "the request" ? 0 : 1);
    },
  );

  test("ends no read of the next session, whenever the session ends", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ theme: "dark" })),
    });
    const read = Response.prototype.text;
    let hasEnded = false;
    let turns = 0;
    const endLater = async () => {
      for (let turn = 0; turn < turns; turn += 1) {
        await null;
      }
      hasEnded = true;
      endSession();
    };
    const text = vi.spyOn(Response.prototype, "text").mockImplementation(async function (
      this: Response,
    ) {
      const body = await read.call(this);
      void endLater();
      return body;
    });
    let endedFirst = 0;

    for (; turns < 40; turns += 1) {
      hasEnded = false;
      const queryClient = new QueryClient();
      const cancel = vi.spyOn(queryClient, "cancelQueries").mockImplementation(async () => {
        expect(hasEnded).toBe(false);
      });

      await saveSettings({ theme: "dark" }, queryClient).catch((error) => {
        expect(error).toBeInstanceOf(SessionEndedError);
      });
      endedFirst += cancel.mock.calls.length ? 0 : 1;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    // the session ended before and after the cancel
    expect(endedFirst).toBeGreaterThan(0);
    expect(endedFirst).toBeLessThan(40);
    text.mockRestore();
  });
});
