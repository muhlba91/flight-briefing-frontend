import { describe, expect, test } from "vitest";

import {
  ApiRequestError,
  describeLoadFailure,
  extractErrorMessage,
  isUnanswered,
  saveFailureMessage,
} from "@/lib/api-client";
import {
  cancelFailureMessage,
  canRetryRefresh,
  lateRefreshFailureMessage,
  refreshFailureMessage,
} from "@/lib/briefing-runs";
import { describeAircraftOption, describeAlternateOption } from "@/lib/flight-fields";

const failure = (status: number, code: string | null = null, message?: string) =>
  new ApiRequestError("failed", status, { code, message });

describe("failure texts", () => {
  test("close off a name from right to left, so that it does not reorder the sentence", () => {
    const name = "\u05D0\u05D1";

    expect(cancelFailureMessage(new ApiRequestError("gone", 404), name)).toContain(
      `\u2068${name}\u2069`,
    );
  });

  test("close off the name of a flight which is gone", () => {
    expect(lateRefreshFailureMessage(failure(404), "\u05D0\u05D1")).toBe(
      "\u2068\u05D0\u05D1\u2069 no longer exists.",
    );
  });

  test("close off the names in the options of a form", () => {
    const name = "\u05D0\u05D1";

    expect(describeAircraftOption({ registration: name, type_code: name })).toBe(
      `\u2068${name}\u2069 · \u2068${name}\u2069`,
    );
    expect(describeAlternateOption({ name, reference_data: false })).toBe(
      `\u2068${name}\u2069 (no aerodrome data)`,
    );
    expect(describeAlternateOption({ icao: "LZA1", name, reference_data: true })).toBe(
      `LZA1 \u2068${name}\u2069`,
    );
  });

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

test("a cancel of a check which is gone names the check and the flight", () => {
  expect(cancelFailureMessage(new ApiRequestError("gone", 404), "Morning hop")).toBe(
    "The check of Morning hop was not canceled, as the check or the flight no longer exists.",
  );
});

test.each([
  ["no answer", new ApiRequestError("x", 0), false, "Please try again.", true],
  ["an expired session", new ApiRequestError("x", 401), false, "your session expired", false],
  ["a session known to be expired", new TypeError("x"), true, "your session expired", false],
  [
    "a refused account",
    new ApiRequestError("x", 403, { code: "account_not_allowed" }),
    false,
    "no longer allowed",
    false,
  ],
  [
    "missing reference data",
    new ApiRequestError("x", 503, { code: "reference_data_missing" }),
    false,
    "no aerodrome reference data",
    true,
  ],
])("a first load which got %s says why", (_name, error, isExpired, text, canRetry) => {
  const failure = describeLoadFailure(error, "your flights", isExpired);

  expect(failure.text).toMatch(/^Could not load your flights/);
  expect(failure.text).toContain(text);
  expect(failure.canRetry).toBe(canRetry);
});
