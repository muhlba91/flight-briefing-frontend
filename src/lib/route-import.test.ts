import { describe, expect, test } from "vitest";

import { ApiRequestError, NotSentError } from "@/lib/api-client";
import {
  describePreviewFailure,
  describeRefusedRoute,
  MAX_ROUTE_FILE_BYTES,
  readRouteFiles,
} from "@/lib/route-import";

const file = (name: string, content = "<x/>") => new File([content], name);

const refusal = (code: string, field = "flightplan_xml", message = "of the backend") =>
  new ApiRequestError("Unprocessable Entity", 422, {
    message: "Unprocessable Entity",
    messages: [{ severity: "error", code, field, message }],
  });

// every code with which the backend refuses a preview or a creation
const MESSAGE_CODES = [
  "required",
  "invalid_nul_byte",
  "invalid_utf8",
  "file_too_large",
  "invalid_route_xml",
  "wrong_root_element",
  "dtd_not_allowed",
  "too_many_elements",
  "missing_route",
  "duplicate_element",
  "empty_route",
  "too_many_legs",
  "unsupported_leg",
  "missing_coordinates",
  "invalid_coordinates",
  "invalid_altitude",
  "unknown_altitude_type",
  "unsupported_flight_rules",
  "invalid_etd_filetime",
  "gpx_flightplan_mismatch",
  "gpx_required",
  "last_point_required",
  "invalid_last_point",
  "altitude_required",
  "etd_out_of_range",
  "departure_window_ended",
  "invalid_aerodrome_icao",
  "inactive_registration",
  "no_aircraft",
  "no_cruise_speed",
  "invalid_characters",
  "text_too_long",
  "target_and_route",
  "invalid_field_type",
  "unknown_field",
  "missing_required_field",
];

const ERROR_CODES = [
  "registration_not_found",
  "aerodrome_not_found",
  "reference_data_missing",
  "csrf_rejected",
  "account_not_allowed",
  "request_timeout",
];

describe("route files", () => {
  test("takes a .gpx file, a .flightplan file or both", async () => {
    await expect(readRouteFiles([file("a.GPX", "track")])).resolves.toEqual({
      gpx: { name: "a.GPX", xml: "track" },
    });
    await expect(readRouteFiles([file("a.FlightPlan", "plan")])).resolves.toEqual({
      plan: { name: "a.FlightPlan", xml: "plan" },
    });
    await expect(
      readRouteFiles([file("a.flightplan", "plan"), file("a.gpx", "track")]),
    ).resolves.toEqual({
      gpx: { name: "a.gpx", xml: "track" },
      plan: { name: "a.flightplan", xml: "plan" },
    });
  });

  const tooLarge = file("a.gpx", "x".repeat(MAX_ROUTE_FILE_BYTES + 1));
  test.each<[string, File[], string]>([
    ["another file", [file("a.gpx"), file("a.pdf")], "Not a SkyDemon route file"],
    [
      "two .flightplan files",
      [file("a.flightplan"), file("b.flightplan")],
      "More than one .flightplan file",
    ],
    ["two .gpx files", [file("a.gpx"), file("b.gpx")], "More than one .gpx file"],
    ["a file over 2 MiB", [tooLarge], "The file is too large"],
    ["an empty file", [file("a.gpx", "")], "A file is empty"],
  ])("refuses %s with its own text", async (_name, files, title) => {
    await expect(readRouteFiles(files)).resolves.toMatchObject({ title });
  });

  test("takes a file of exactly 2 MiB", async () => {
    await expect(
      readRouteFiles([file("a.gpx", "x".repeat(MAX_ROUTE_FILE_BYTES))]),
    ).resolves.toHaveProperty("gpx");
  });
});

describe("a refused route", () => {
  test("has its own text for every code, never the one of the backend", () => {
    const problems = MESSAGE_CODES.map((code) => describeRefusedRoute(refusal(code)));
    const coded = ERROR_CODES.map((code) =>
      describeRefusedRoute(new ApiRequestError("x", 503, { message: "x", code })),
    );
    const texts = [...problems, ...coded].map((problem) => problem?.text);

    expect(new Set(texts).size).toBe(texts.length);
    for (const text of texts) {
      expect(text).toBeTruthy();
      expect(text).not.toContain("of the backend");
      expect(text).not.toBe("Check the files and your entries.");
    }
  });

  test.each(["request_timeout", "reference_data_missing", "csrf_rejected", "account_not_allowed"])(
    "does not blame the route for %s",
    (code) => {
      const error = new ApiRequestError("x", 503, { message: "x", code });
      expect(describeRefusedRoute(error)?.title).not.toBe("The route was refused");
    },
  );

  test.each(["unknown_altitude_type", "invalid_altitude"])(
    "gives the point of %s and nothing else of the backend",
    (code) => {
      const problem = describeRefusedRoute(
        refusal(code, "gpx_xml", "the .gpx file has something at point 3; of the backend"),
      );

      expect(problem?.text).toContain("at point 3");
      expect(problem?.text).not.toContain("of the backend");
    },
  );

  test("says of a typed altitude nothing about the file", () => {
    expect(describeRefusedRoute(refusal("invalid_altitude", "missing_altitude_ft"))).toEqual({
      title: "The altitude is out of range",
      text: "Enter an altitude from 0 to 60000 ft.",
    });
  });

  test("names the refused file", () => {
    expect(describeRefusedRoute(refusal("missing_route", "gpx_xml"))?.text).toContain(
      "The .gpx file",
    );
    expect(describeRefusedRoute(refusal("missing_route"))?.text).toContain("The .flightplan file");
  });

  test.each(["something_new", "toString"])("has a general text for the unknown code %s", (code) => {
    expect(describeRefusedRoute(refusal(code))).toEqual({
      title: "The route was refused",
      text: "Check the files and your entries.",
    });
  });

  test("calls a 413 without a code too large", () => {
    expect(describeRefusedRoute(new ApiRequestError("x", 413, {}))?.title).toBe(
      "The file is too large",
    );
  });

  test.each<[string, unknown, string]>([
    [
      "offline",
      new ApiRequestError("x", 0, new NotSentError()),
      "The app is offline. Try again once you are online.",
    ],
    [
      "a timeout",
      new ApiRequestError("x", 0, Object.assign(new Error("late"), { name: "TimeoutError" })),
      "The server did not answer in time. Check your connection and try again.",
    ],
    ["a 502", new ApiRequestError("x", 502, {}), "Please try again."],
    ["a 500", new ApiRequestError("x", 500, {}), "Please try again."],
  ])("says why no preview came after %s", (_name, error, text) => {
    expect(describePreviewFailure(error).text).toBe(text);
  });
});
