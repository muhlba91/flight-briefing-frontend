import { expect, test } from "vitest";

import { ApiRequestError, NotSentError } from "@/lib/api-client";

import { deleteFailureMessage } from "./delete-flight-dialog";

const UNKNOWN =
  "The server did not answer, so the flight may have been deleted. Check your flights before you try again.";

test.each([
  ["not sent", 0, new NotSentError(), "The app is offline, so nothing was changed."],
  ["dropped", 0, new TypeError("Failed to fetch"), UNKNOWN],
  ["given up by a gateway", 503, { message: "no" }, UNKNOWN],
  [
    "refused by name",
    503,
    { message: "internal", code: "briefing_queue_full" },
    "Could not delete the flight. Please try again.",
  ],
  ["refused", 500, { message: "internal" }, "Could not delete the flight. Please try again."],
])("a delete which was %s says what happened to the flight", (_name, status, payload, message) => {
  const text = payload instanceof Error ? payload.message : "internal";
  expect(deleteFailureMessage(new ApiRequestError(text, status, payload))).toBe(message);
});
