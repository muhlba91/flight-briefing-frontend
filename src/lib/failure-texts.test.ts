import { describe, expect, test } from "vitest";

import {
  ApiRequestError,
  extractErrorMessage,
  isUnanswered,
  saveFailureMessage,
} from "@/lib/api-client";
import { cancelFailureMessage, canRetryRefresh, refreshFailureMessage } from "@/lib/briefing-runs";

const failure = (status: number, code: string | null = null, message?: string) =>
  new ApiRequestError("failed", status, { code, message });

describe("failure texts", () => {
  test.each([
    ["Internal Server Error", 500],
    ["Service Unavailable", 503],
  ])("replace the status text %s", (message, status) => {
    expect(extractErrorMessage(failure(status, null, message), "Could not read it.")).toBe(
      "Could not read it.",
    );
  });

  test("replace the text of the browser", () => {
    expect(extractErrorMessage(new TypeError("Failed to fetch"), "Could not read it.")).toBe(
      "Could not read it.",
    );
  });

  test.each([
    ["account_not_allowed", 403, /no longer allowed/i],
    ["csrf_rejected", 403, /nothing was changed.*once your session is confirmed/i],
    ["request_timeout", 408, /took too long/i],
    ["reference_data_missing", 503, /reference data/i],
    ["aerodrome_not_found", 404, /aerodrome/i],
    ["registration_not_found", 404, /aircraft/i],
    ["aircraft_type_not_found", 404, /type/i],
    ["snapshot_not_found", 404, /briefing/i],
  ])("have their own one for %s", (code, status, text) => {
    expect(extractErrorMessage(failure(status, code), "general")).toMatch(text);
  });

  test("do not answer an expired session with try again", () => {
    expect(saveFailureMessage(failure(401), "general")).toBe(
      "Your session expired, so nothing was changed. Sign in again, then try again.",
    );
  });

  test("tell an answer with a code from one of a gateway", () => {
    expect(isUnanswered(failure(503))).toBe(true);
    expect(isUnanswered(failure(503, "reference_data_missing"))).toBe(false);
    expect(isUnanswered(failure(408))).toBe(true);
    expect(isUnanswered(failure(408, "request_timeout"))).toBe(false);
  });

  test.each([
    ["is not answered", new TypeError("Failed to fetch")],
    ["is answered unexpectedly", failure(200)],
  ])("say that a check may have started when a refresh %s", (_name, error) => {
    expect(refreshFailureMessage(error)).toMatch(/a check may have started/);
  });

  test("say that a flight is gone, without offering to try again", () => {
    expect(refreshFailureMessage(failure(404))).toBe("This flight no longer exists.");
    expect(canRetryRefresh(failure(404))).toBe(false);
    expect(canRetryRefresh(failure(500))).toBe(true);
  });

  test("say neither busy nor started without reference data", () => {
    const message = refreshFailureMessage(failure(503, "reference_data_missing"));

    expect(message).toMatch(/reference data/);
    expect(message).not.toMatch(/busy|queue is full|may have started/);
  });

  test("name the flight whose check was not canceled", () => {
    expect(cancelFailureMessage(failure(500), "Morning hop")).toContain("Morning hop");
  });

  test("say once that nothing was saved", () => {
    const message = saveFailureMessage(failure(408, "request_timeout"), "Could not save settings.");

    expect(message).toBe(
      "Could not save settings. Sending the request took too long. Check your connection and try again.",
    );
  });

  test("offer no second try which cannot help", () => {
    expect(canRetryRefresh(failure(403, "account_not_allowed"))).toBe(false);
    expect(canRetryRefresh(failure(403, "csrf_rejected"))).toBe(true);
  });
});
