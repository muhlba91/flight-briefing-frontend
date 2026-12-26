import { describe, expect, test } from "vitest";

import { isolate } from "@/lib/bidi";

describe("isolate", () => {
  test.each([
    ["Hebrew", "\u05D0\u05D1"],
    ["Arabic", "\u0627\u0628"],
    ["a direction override", "abc\u202Edef"],
  ])("closes off a name with %s", (_case, name) => {
    expect(isolate(name)).toBe(`\u2068${name}\u2069`);
  });

  // a closing character without an opening one is dropped, and what is left open is closed
  test.each([
    ["closes the added isolate early", "abc\u2069\u202Edef", "abc\u202Edef"],
    ["leaves its own isolate open", "abc\u2068def", "abc\u2068def\u2069"],
    ["closes before it opens", "\u2069abc\u2067", "abc\u2067\u2069"],
  ])("keeps a name which %s inside its isolate", (_case, name, kept) => {
    expect(isolate(name)).toBe(`\u2068${kept}\u2069`);
  });

  test("keeps the isolates of the names which a text holds", () => {
    const title = `${isolate("\u05D0")} \u2192 ${isolate("\u05D1")}`;

    expect(isolate(title)).toBe(`\u2068${title}\u2069`);
  });

  test("leaves a name written from left to right as it is", () => {
    expect(isolate("Test Field 7")).toBe("Test Field 7");
  });
});
