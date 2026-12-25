import { describe, expect, test } from "vitest";

import { resolveAuthErrorMessage } from "@/routes/login";

describe("resolveAuthErrorMessage", () => {
  test("returns expected copy for known auth error codes", () => {
    expect(resolveAuthErrorMessage("access_denied")).toContain("canceled");
    expect(resolveAuthErrorMessage("invalid_state")).toContain("expired");
    expect(resolveAuthErrorMessage("logout_failed")).toContain("could not be revoked");
    expect(resolveAuthErrorMessage("auth_failed")).toContain("could not be completed");
  });

  test("ignores prototype keys and falls back to generic auth_failed message", () => {
    expect(resolveAuthErrorMessage("toString")).toBe(resolveAuthErrorMessage("auth_failed"));
    expect(resolveAuthErrorMessage("constructor")).toBe(resolveAuthErrorMessage("auth_failed"));
    expect(resolveAuthErrorMessage("__proto__")).toBe(resolveAuthErrorMessage("auth_failed"));
    expect(resolveAuthErrorMessage(null)).toBeNull();
    expect(resolveAuthErrorMessage("")).toBeNull();
  });
});

describe("the login errors of the server", () => {
  test.each([
    ["account_not_allowed", /account is not allowed/i],
    ["rate_limited", /too many sign-in attempts/i],
  ])("has its own text for %s", (code, text) => {
    expect(resolveAuthErrorMessage(code)).toMatch(text);
  });
});
