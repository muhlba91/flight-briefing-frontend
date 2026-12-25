import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { client } from "@/api/client.gen";
import {
  ApiRequestError,
  configureApiClient,
  DEFAULT_REQUEST_TIMEOUT_MS,
  endSession,
  isImportResponse,
  isOfflineAbortError,
  isTimeoutError,
  isUnanswered,
  resetRequestTimeoutMs,
  resolveSameOriginApiUrl,
  setCsrfToken,
  setRequestTimeoutMs,
  subscribeAccountRefused,
  subscribeUnauthorized,
  toServerTimeMs,
  unwrapAccepted,
  unwrapApiResult,
} from "@/lib/api-client";
import {
  getQuickCheckSubmitState,
  resetQuickCheckSubmit,
  startQuickCheckSubmit,
} from "@/lib/quick-check-submit";
import { setOnline } from "@/test/online";

const isCallerAbort = (listener: unknown) =>
  typeof listener === "function" && listener.name === "onCallerAbort";

test.each([
  [0, true],
  [502, true],
  [504, true],
  [503, true],
  [409, false],
  [500, false],
])("takes the result after status %s as unknown: %s", (status, expected) => {
  expect(isUnanswered(new ApiRequestError("no", status))).toBe(expected);
});

test("takes a 503 with a code as a refusal", () => {
  const refused = new ApiRequestError("full", 503, { code: "briefing_queue_full" });
  expect(isUnanswered(refused)).toBe(false);
});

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

  test.each([
    ["account_not_allowed", false, 1],
    ["csrf_rejected", false, 0],
    ["account_not_allowed", true, 0],
  ])("hears of a refused change: %s, of an earlier session %s", async (code, isLate, calls) => {
    const listener = vi.fn();
    const unsubscribe = subscribeAccountRefused(listener);
    let answer: (response: Response) => void = () => {};
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      ),
    });
    configureApiClient();

    try {
      const sent = client.post({ url: "/api/flights" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (isLate) {
        endSession();
      }
      answer(
        new Response(JSON.stringify({ message: "no", code }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await sent;

      expect(listener).toHaveBeenCalledTimes(calls);
    } finally {
      unsubscribe();
    }
  });

  test("ignores a late 401 of an earlier session", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeUnauthorized(listener);
    let answer: (response: Response) => void = () => {};
    const fetch = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    client.setConfig({ baseUrl: window.location.origin, fetch });
    try {
      const late = client.get({ url: "/api/settings" });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      endSession();
      answer(new Response(null, { status: 401 }));
      await late;
      expect(listener).not.toHaveBeenCalled();

      const present = client.get({ url: "/api/settings" });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
      answer(new Response(null, { status: 401 }));
      await present;
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  test("leaves no abort listener behind for a save which is not sent offline", async () => {
    setOnline(false, { notify: false });
    const added = vi.spyOn(AbortSignal.prototype, "addEventListener");
    const removed = vi.spyOn(AbortSignal.prototype, "removeEventListener");
    const fetch = vi.fn();
    client.setConfig({ baseUrl: window.location.origin, fetch });
    try {
      await client.post({ url: "/api/settings", signal: new AbortController().signal });
      const ours = added.mock.calls.map((call) => call[1]).find(isCallerAbort);
      expect(ours).toBeDefined();
      expect(removed.mock.calls.map((call) => call[1])).toContain(ours);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      added.mockRestore();
      removed.mockRestore();
      setOnline(true, { notify: false });
    }
  });

  test("aborts hanging requests after configured timeout and composes cleanly with caller signal", async () => {
    vi.useFakeTimers();
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(30_000);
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

  test("uses the 30 s default timeout also for create and refresh", async () => {
    vi.useFakeTimers();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(() => new Promise<Response>(() => {})),
    });
    const settled: unknown[] = [];
    for (const url of ["/api/flights", "/api/flights/123/refresh"]) {
      void client.post({ url }).then((result) => settled.push(result.error));
    }

    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS - 1);
    expect(settled).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveLength(2);
    expect(settled.every((error) => isTimeoutError(error))).toBe(true);
    vi.useRealTimers();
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

describe("an accepted create or refresh", () => {
  const flight = { id: "flight" };
  const answer = (status: number, data: unknown) => ({
    data: data as { flight: object },
    response: new Response(null, { status }),
  });

  test("needs a 202 and a flight", () => {
    expect(unwrapAccepted(answer(202, { flight }))).toEqual({ flight });
    for (const other of [
      answer(200, { flight }),
      answer(201, { flight }),
      answer(202, {}),
      answer(202, "<html>"),
    ]) {
      expect(() => unwrapAccepted(other)).toThrow(ApiRequestError);
    }
  });

  test("cannot tell the result of a quick check which was answered with 200", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => Response.json({ flight }, { status: 200 })),
    });

    startQuickCheckSubmit({
      targetAerodrome: "LZA1",
      etdUtc: "2026-12-26T10:00:00Z",
      etdBeforeMin: 15,
      etdAfterMin: 60,
      registrationId: null,
      queryClient: new QueryClient(),
    });

    await vi.waitFor(() => expect(getQuickCheckSubmitState().status).toBe("unanswered"));
    resetQuickCheckSubmit();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });
});

describe("the limit and the aborts while the body is read", () => {
  afterEach(() => {
    setOnline(true, { notify: false });
    resetRequestTimeoutMs();
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  // headers arrive, the body never ends; it errors with the request, as in a browser
  function stallBody(status: number) {
    let sent = () => {};
    const headersSent = new Promise<void>((resolve) => {
      sent = resolve;
    });
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const { signal } = input as Request;
        const body = new ReadableStream({
          start(controller) {
            signal.addEventListener("abort", () => controller.error(signal.reason));
          },
        });
        sent();
        return new Response(body, { status });
      }),
    });
    return headersSent;
  }

  async function failureOf(request: Promise<{ error?: unknown }>) {
    const settled = await Promise.race([
      request,
      new Promise<"hangs">((resolve) => setTimeout(() => resolve("hangs"), 500)),
    ]);
    return settled === "hangs" ? "hangs" : (settled.error as Error).name;
  }

  describe.each([200, 500])("a stalled %i", (status) => {
    test("ends at the limit", async () => {
      setRequestTimeoutMs(30);
      void stallBody(status);
      expect(await failureOf(client.get({ url: "/api/settings" }))).toBe("TimeoutError");
    });

    test("ends when the browser goes offline", async () => {
      const headersSent = stallBody(status);
      const request = client.get({ url: "/api/settings" });
      await headersSent;
      await new Promise((resolve) => setTimeout(resolve, 10));
      window.dispatchEvent(new Event("offline"));
      expect(await failureOf(request)).toBe("OfflineError");
    });

    test("ends when the caller aborts", async () => {
      const headersSent = stallBody(status);
      const caller = new AbortController();
      const request = client.get({ url: "/api/settings", signal: caller.signal });
      await headersSent;
      await new Promise((resolve) => setTimeout(resolve, 10));
      caller.abort();
      expect(await failureOf(request)).toBe("AbortError");
    });
  });

  test.each([204, 304])("passes a %i without a body through", async (status) => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => new Response(null, { status, headers: { ETag: '"a"' } })),
    });

    const result = await client.get({ url: "/api/settings" });

    expect(result.response?.status).toBe(status);
    expect(result.response?.headers.get("ETag")).toBe('"a"');
  });

  test("passes on a 204 whose body is an empty stream", async () => {
    const response = new Response(null, { status: 204 });
    const body = new ReadableStream({
      start(controller) {
        controller.close();
      },
    });
    Object.defineProperties(response, {
      body: { value: body },
      arrayBuffer: { value: () => new Response(body).arrayBuffer() },
    });
    client.setConfig({ baseUrl: window.location.origin, fetch: vi.fn(async () => response) });

    const result = await client.delete({ url: "/api/flights/1" });

    expect(result.response?.status).toBe(204);
  });

  test("measures the server's clock when the headers arrive", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const arrived = Date.parse("2026-12-26T09:00:00Z");
      vi.setSystemTime(arrived);
      // 20 s pass until the body has been read
      const body = new ReadableStream(
        {
          pull(controller) {
            vi.setSystemTime(arrived + 20_000);
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      const headers = { Date: new Date(arrived + 60_000).toUTCString() };
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async () => new Response(body, { headers })),
      });

      await client.get({ url: "/api/settings" });

      expect(toServerTimeMs(0)).toBe(60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    ["takes a late answer to a read as a timeout", "get", undefined],
    ["keeps a late answer to a save, but not its time", "put", 200],
  ] as const)("%s", async (_, method, status) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const sent = Date.parse("2026-12-26T09:00:00Z");
      vi.setSystemTime(sent);
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async () => {
          // the device slept, so that the timer of the request has not fired
          vi.setSystemTime(sent + 600_000);
          return new Response("{}", { headers: { Date: new Date(sent).toUTCString() } });
        }),
      });

      const result = await client[method]({ url: "/api/settings" });

      expect(result.response?.status).toBe(status);
      expect(isTimeoutError(result.error)).toBe(status === undefined);
      expect(toServerTimeMs(0)).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  // the device clock can be set back, and the elapsed one can stand still while the device sleeps
  test.each([
    ["a read by the device clock", "get", "device"],
    ["a read by the elapsed time", "get", "elapsed"],
    ["a save by the elapsed time", "put", "elapsed"],
  ] as const)("finds %s late", async (_, method, clock) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let sleptMs = 0;
    const now = performance.now.bind(performance);
    const elapsed = vi.spyOn(performance, "now").mockImplementation(() => now() + sleptMs);
    try {
      const sent = Date.parse("2026-12-26T09:00:00Z");
      vi.setSystemTime(sent);
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async () => {
          if (clock === "device") {
            vi.setSystemTime(sent + 600_000);
          } else {
            sleptMs = 600_000;
          }
          return new Response("{}", { headers: { Date: new Date(sent).toUTCString() } });
        }),
      });

      const result = await client[method]({ url: "/api/settings" });

      expect(isTimeoutError(result.error)).toBe(method === "get");
      expect(toServerTimeMs(0)).toBe(0);
    } finally {
      elapsed.mockRestore();
      vi.useRealTimers();
    }
  });

  test("takes a read whose body ends late as a timeout and ends the request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let signal: AbortSignal | undefined;
      // not pulled before the body is read
      const body = new ReadableStream(
        {
          pull(controller) {
            vi.setSystemTime(Date.now() + 600_000);
            controller.enqueue(new TextEncoder().encode("{}"));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(async (input: RequestInfo | URL) => {
          signal = (input as Request).signal;
          return new Response(body);
        }),
      });

      const result = await client.get({ url: "/api/settings" });

      expect(isTimeoutError(result.error)).toBe(true);
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("does not send a save while offline, but still reads", async () => {
    const mockFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    client.setConfig({ baseUrl: window.location.origin, fetch: mockFetch });
    setOnline(false, { notify: false });

    const saved = await client.put({ url: "/api/profiles/pilot", body: {} });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(isOfflineAbortError(saved.error)).toBe(true);
    expect((saved.error as Error).message).toBe("The app is offline, so nothing was changed.");

    await client.get({ url: "/api/profiles/pilot" });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
