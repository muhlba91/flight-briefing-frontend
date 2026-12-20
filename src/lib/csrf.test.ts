import { describe, expect, test } from "vitest";

import { CSRF_HEADER_NAME, isMutatingMethod } from "@/lib/csrf";

describe("csrf", () => {
  test("exports the X-CSRF-Token header name", () => {
    expect(CSRF_HEADER_NAME).toBe("X-CSRF-Token");
  });

  test.each(["POST", "PUT", "PATCH", "DELETE", "post", "patch"])(
    "isMutatingMethod returns true for %s",
    (method) => {
      expect(isMutatingMethod(method)).toBe(true);
    },
  );

  test.each(["GET", "HEAD", "OPTIONS", "get", "", undefined])(
    "isMutatingMethod returns false for %s",
    (method) => {
      expect(isMutatingMethod(method)).toBe(false);
    },
  );
});
