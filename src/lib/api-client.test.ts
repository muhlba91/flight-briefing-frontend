import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { client } from "@/api/client.gen";
import {
  ApiRequestError,
  BRIEFING_ACTION_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  isImportResponse,
  isOfflineAbortError,
  isTimeoutError,
  resetRequestTimeoutMs,
  resolveSameOriginApiUrl,
  setBriefingActionTimeoutMs,
  setCsrfToken,
  setRequestTimeoutMs,
  subscribeUnauthorized,
  unwrapApiResult,
} from "@/lib/api-client";

describe("api-client interceptors", () => {
  beforeEach(() => {
    setCsrfToken("secret-csrf-token");
  });

  afterEach(() => {
    vi.useRealTimers();
    setCsrfToken(null);
    resetRequestTimeoutMs();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("attaches CSRF token only to same-origin /api/ mutating requests and never cross-origin", async () => {
    const seen: Request[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(input);
      seen.push(req);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    client.setConfig({ baseUrl: window.location.origin, fetch: mockFetch });
    await client.post({ url: "/api/settings", body: { theme: "dark" } });
    await client.post({ url: "/other/endpoint", body: { theme: "dark" } });

    client.setConfig({ baseUrl: "https://external.example", fetch: mockFetch });
    await client.post({ url: "/api/settings", body: { theme: "dark" } });

    expect(seen).toHaveLength(3);
    expect(seen[0]?.headers.get("X-CSRF-Token")).toBe("secret-csrf-token");
    expect(seen[0]?.credentials).toBe("same-origin");
    expect(seen[1]?.headers.get("X-CSRF-Token")).toBeNull();
    expect(seen[2]?.headers.get("X-CSRF-Token")).toBeNull();
  });

  test("resolveSameOriginApiUrl fails closed on opaque null origin and rejects cross-origin URLs without window", () => {
    const originalLocation = window.location;
    try {
      vi.stubGlobal("window", { location: { origin: "null" } });
      expect(resolveSameOriginApiUrl("/api/settings")).toBeNull();
      expect(resolveSameOriginApiUrl("https://other.example/api/settings")).toBeNull();

      vi.stubGlobal("window", undefined);
      expect(resolveSameOriginApiUrl("https://other.example/api/settings")).toBeNull();
      expect(resolveSameOriginApiUrl("/api/settings")?.pathname).toBe("/api/settings");
    } finally {
      vi.unstubAllGlobals();
      expect(window.location).toBe(originalLocation);
    }
  });

  test("fires unauthorized listeners only for same-origin /api/ 401 responses excluding logout", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeUnauthorized(listener);
    const mockFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: "unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
    );

    try {
      client.setConfig({ baseUrl: "https://external.example", fetch: mockFetch });
      await client.get({ url: "/api/settings" });
      expect(listener).not.toHaveBeenCalled();

      client.setConfig({ baseUrl: window.location.origin, fetch: mockFetch });
      await client.get({ url: "/public/resource" });
      expect(listener).not.toHaveBeenCalled();

      await client.post({ url: "/api/auth/logout" });
      expect(listener).not.toHaveBeenCalled();

      await client.get({ url: "/api/settings" });
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  test("aborts hanging requests after configured timeout and composes cleanly with caller signal", async () => {
    vi.useFakeTimers();
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(BRIEFING_ACTION_TIMEOUT_MS).toBe(65_000);
    setRequestTimeoutMs(500);

    let abortedByTimeout = false;
    const hangingFetch = vi.fn(
      (input: RequestInfo | URL) =>
        new Promise<Response>((_, reject) => {
          const req = input instanceof Request ? input : new Request(input);
          req.signal.addEventListener("abort", () => {
            abortedByTimeout = true;
            reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    client.setConfig({ baseUrl: window.location.origin, fetch: hangingFetch });

    const pending = client.post({ url: "/api/flights/123/mark" });
    await vi.advanceTimersByTimeAsync(500);
    const result = await pending;

    expect(abortedByTimeout).toBe(true);
    expect(() => unwrapApiResult(result)).toThrow(/timed out/i);

    // caller-supplied signal aborts an in-flight request before timeout
    let abortedByCaller = false;
    const callerController = new AbortController();
    let fetchStarted: (() => void) | null = null;
    const fetchStartedPromise = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });
    const callerFetch = vi.fn(
      (input: RequestInfo | URL) =>
        new Promise<Response>((_, reject) => {
          const req = input instanceof Request ? input : new Request(input);
          req.signal.addEventListener("abort", () => {
            abortedByCaller = true;
            reject(new DOMException("Caller aborted", "AbortError"));
          });
          fetchStarted?.();
        }),
    );

    client.setConfig({ baseUrl: window.location.origin, fetch: callerFetch });
    const callerPending = client.get({ url: "/api/flights", signal: callerController.signal });
    await fetchStartedPromise;
    callerController.abort();
    const callerResult = await callerPending;
    expect(abortedByCaller).toBe(true);
    expect(callerResult.error).toBeDefined();
  });

  test("uses 65s briefing action timeout for create and refresh and 30s default for mark, delete and reads", async () => {
    vi.useFakeTimers();
    const makeHangingFetch = () =>
      vi.fn(
        (input: RequestInfo | URL) =>
          new Promise<Response>((_, reject) => {
            const req = input instanceof Request ? input : new Request(input);
            req.signal.addEventListener("abort", () => {
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
          }),
      );

    client.setConfig({ baseUrl: window.location.origin, fetch: makeHangingFetch() });

    let createSettled = false;
    const createPromise = client.post({ url: "/api/flights", body: {} }).then((res) => {
      createSettled = true;
      return res;
    });
    let refreshSettled = false;
    const refreshPromise = client.post({ url: "/api/flights/123/refresh" }).then((res) => {
      refreshSettled = true;
      return res;
    });
    let markSettled = false;
    const markPromise = client.post({ url: "/api/flights/123/mark", body: {} }).then((res) => {
      markSettled = true;
      return res;
    });
    let deleteSettled = false;
    const deletePromise = client.delete({ url: "/api/flights/123" }).then((res) => {
      deleteSettled = true;
      return res;
    });

    await vi.advanceTimersByTimeAsync(30_000);
    expect(markSettled).toBe(true);
    expect(deleteSettled).toBe(true);
    expect(createSettled).toBe(false);
    expect(refreshSettled).toBe(false);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(createSettled).toBe(false);
    expect(refreshSettled).toBe(false);

    await vi.advanceTimersByTimeAsync(4_999);
    expect(createSettled).toBe(false);
    expect(refreshSettled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const [createResult, refreshResult, markResult, deleteResult] = await Promise.all([
      createPromise,
      refreshPromise,
      markPromise,
      deletePromise,
    ]);
    expect(createSettled).toBe(true);
    expect(refreshSettled).toBe(true);
    for (const res of [createResult, refreshResult, markResult, deleteResult]) {
      try {
        unwrapApiResult(res);
        expect.unreachable("should throw timeout error");
      } catch (err) {
        expect(isTimeoutError(err)).toBe(true);
      }
    }

    // setBriefingActionTimeoutMs overrides create/refresh and resetRequestTimeoutMs restores it
    setBriefingActionTimeoutMs(750);
    let customSettled = false;
    const customPromise = client.post({ url: "/api/flights/123/refresh" }).then((res) => {
      customSettled = true;
      return res;
    });
    await vi.advanceTimersByTimeAsync(750);
    await customPromise;
    expect(customSettled).toBe(true);

    resetRequestTimeoutMs();
    let restoredSettled = false;
    const restoredPromise = client.post({ url: "/api/flights/123/refresh" }).then((res) => {
      restoredSettled = true;
      return res;
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(restoredSettled).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    await restoredPromise;
    expect(restoredSettled).toBe(true);
  });

  test("aborts an in-flight request immediately when browser transitions offline", async () => {
    vi.useFakeTimers();
    let signalAborted = false;
    let fetchStarted: (() => void) | null = null;
    const started = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });

    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(
        (input: RequestInfo | URL) =>
          new Promise<Response>((_, reject) => {
            const req = input instanceof Request ? input : new Request(input);
            req.signal.addEventListener("abort", () => {
              signalAborted = true;
              reject(req.signal.reason ?? new DOMException("Aborted", "AbortError"));
            });
            fetchStarted?.();
          }),
      ),
    });

    const pending = client.post({ url: "/api/flights/123/refresh" });
    await started;

    window.dispatchEvent(new Event("offline"));
    const result = await pending;

    expect(signalAborted).toBe(true);
    try {
      unwrapApiResult(result);
      expect.unreachable("should throw offline abort error");
    } catch (err) {
      expect(isOfflineAbortError(err)).toBe(true);
      expect(isTimeoutError(err)).toBe(false);
    }
  });
});

describe("unwrapApiResult", () => {
  test("extracts structured JSON error messages and ignores raw HTML or text errors", () => {
    const jsonRes = new Response(null, { status: 422, statusText: "Unprocessable Entity" });
    expect(() =>
      unwrapApiResult({ error: { message: "invalid minima" }, response: jsonRes }),
    ).toThrow(new ApiRequestError("invalid minima", 422, { message: "invalid minima" }));

    const htmlRes = new Response(null, { status: 502, statusText: "Bad Gateway" });
    try {
      unwrapApiResult({ error: "<html><body>502 Bad Gateway</body></html>", response: htmlRes });
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiRequestError);
      if (err instanceof ApiRequestError) {
        expect(err.message).toBe("Bad Gateway");
        expect(err.message).not.toContain("<html>");
      }
    }
  });
});

describe("isImportResponse", () => {
  const validPayload = {
    import_id: "imp-1",
    kind: "aircraft_type",
    result: "rejected",
    file_sha256: "abc123",
    messages: [{ severity: "error", code: "bad_yaml", field: null, message: "syntax error" }],
    diff_from_previous: [{ path: "fuel.total_l", old_value: 100, new_value: 120 }],
  };

  test("accepts valid ImportResponse payloads including nullable import_id and kind on rejected responses", () => {
    expect(isImportResponse(validPayload)).toBe(true);
    expect(isImportResponse({ ...validPayload, revision: null })).toBe(true);
    expect(
      isImportResponse({
        ...validPayload,
        import_id: null,
        kind: null,
        result: "rejected",
      }),
    ).toBe(true);
    expect(
      isImportResponse({
        ...validPayload,
        import_id: undefined,
        kind: undefined,
        result: "rejected",
      }),
    ).toBe(true);
    expect(
      isImportResponse({
        ...validPayload,
        result: "ok",
        revision: {
          id: "rev-1",
          rev_no: 2,
          data_hash: "hash-2",
          status: "unverified",
          confirmed_at: null,
        },
      }),
    ).toBe(true);
  });

  test("rejects payloads missing required fields or containing invalid nested entries", () => {
    expect(isImportResponse({ ...validPayload, result: "ok", import_id: null })).toBe(false);
    expect(isImportResponse({ ...validPayload, result: "ok", kind: null })).toBe(false);
    expect(isImportResponse({ ...validPayload, file_sha256: undefined })).toBe(false);
    expect(isImportResponse({ ...validPayload, diff_from_previous: undefined })).toBe(false);
    expect(isImportResponse({ ...validPayload, kind: "unknown" })).toBe(false);
    expect(isImportResponse({ ...validPayload, messages: [{ severity: "info" }] })).toBe(false);
    expect(isImportResponse({ ...validPayload, diff_from_previous: [{}] })).toBe(false);
    expect(isImportResponse({ ...validPayload, revision: { id: "rev-1" } })).toBe(false);
  });
});
