import { expect, test } from "vitest";

import { planSchema } from "@/lib/plan";

const plan = { departure: "Alpha Field", flightType: "local", fuelLiters: 80, note: "" };

test("accepts a complete plan", () => {
  expect(planSchema.safeParse(plan).success).toBe(true);
});

test.each([
  ["a missing departure", { departure: "" }],
  ["a missing fuel value", { fuelLiters: null }],
  ["no fuel", { fuelLiters: 0 }],
])("rejects %s", (_, change) => {
  expect(planSchema.safeParse({ ...plan, ...change }).success).toBe(false);
});
