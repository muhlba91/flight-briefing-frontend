import { describe, expect, test } from "vitest";

import { shouldRetryQuery } from "@/lib/query";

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
