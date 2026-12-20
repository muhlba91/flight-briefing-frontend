import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { client } from "@/api/client.gen";
import {
  ApiRequestError,
  isImportResponse,
  resolveSameOriginApiUrl,
  setCsrfToken,
  subscribeUnauthorized,
  unwrapApiResult,
} from "@/lib/api-client";

describe("api-client interceptors", () => {
  beforeEach(() => {
    setCsrfToken("secret-csrf-token");
  });

  afterEach(() => {
    setCsrfToken(null);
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

  test("accepts valid ImportResponse payloads", () => {
    expect(isImportResponse(validPayload)).toBe(true);
    expect(isImportResponse({ ...validPayload, revision: null })).toBe(true);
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
    expect(isImportResponse({ ...validPayload, file_sha256: undefined })).toBe(false);
    expect(isImportResponse({ ...validPayload, diff_from_previous: undefined })).toBe(false);
    expect(isImportResponse({ ...validPayload, kind: "unknown" })).toBe(false);
    expect(isImportResponse({ ...validPayload, messages: [{ severity: "info" }] })).toBe(false);
    expect(isImportResponse({ ...validPayload, diff_from_previous: [{}] })).toBe(false);
    expect(isImportResponse({ ...validPayload, revision: { id: "rev-1" } })).toBe(false);
  });
});
