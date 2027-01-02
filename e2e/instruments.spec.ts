import type { Page } from "@playwright/test";

import {
  makeRouteFinding,
  makeRouteFlight,
  makeRouteSnapshot,
  ROUTE_FLIGHT_ID,
} from "../src/test/route.ts";
import { expect, test } from "./fixtures.ts";
import { cutTexts, overflow } from "./layout.ts";

// the clock of the page and of the stubs
const NOW = "2026-12-26T09:15:00Z";
test.use({ stubNow: NOW });

function findings(role: "departure" | "quick_check") {
  return [
    makeRouteFinding(role, "LZA1", {
      check_code: "crosswind",
      rating: "amber",
      reason: "Steady crosswind 9 kt exceeds 8 kt personal limit on RWY 27",
      values: {
        chosen_designator: "27",
        heading_true_deg: 270,
        steady_crosswind_kt: 9,
        steady_crosswind_display_kt: 9,
        gust_crosswind_kt: 12,
        gust_crosswind_display_kt: 12,
        personal_limit_kt: 8,
        red_limit_kt: 16,
        wind_dir_true_deg: 320,
        wind_speed_kt: 12,
      },
    }),
    makeRouteFinding(role, "LZA1", {
      check_code: "ceiling",
      reason: "Ceiling 4,500 ft",
      values: {
        ceiling_state: "measured",
        ceiling_at_field_ft: 4500,
        cloud_label: "BKN045",
        personal_limit_ft: 2000,
        red_limit_ft: 1000,
      },
    }),
  ];
}

// a route has a column of its own beside the aerodromes on a wide window, a quick check has not
async function open(page: Page, kind: "route" | "quick check" = "route") {
  const isRoute = kind === "route";
  const flight = makeRouteFlight({
    ...(isRoute ? {} : { route: null, target_aerodrome: "LZA1" }),
    latest_snapshot: makeRouteSnapshot({
      overall: { rating: "amber" },
      auto_direction: { rating: "amber" },
      // a quick check has no aerodromes of its own
      ...(isRoute ? {} : { aerodromes: undefined }),
      deciding: { role: isRoute ? "departure" : "quick_check", subject: "LZA1" },
      findings: findings(isRoute ? "departure" : "quick_check"),
      not_checked: [
        { item: "LZC3: Daylight", reason: "missing" },
        { item: "Weather between the aerodromes", reason: "later_phase" },
      ],
    }),
  });
  await page.clock.setFixedTime(new Date(NOW));
  await page.route(`**/api/flights/${ROUTE_FLIGHT_ID}`, (route) => route.fulfill({ json: flight }));
  await page.goto(`/flights/${ROUTE_FLIGHT_ID}`);
  await expect(page.getByRole("img", { name: /^Crosswind scale/ })).toBeVisible();
}

async function instruments(page: Page) {
  const box = async (name: RegExp) => {
    const found = await page.getByRole("img", { name }).boundingBox();
    return found ?? { x: 0, y: 0, width: 0, height: 0 };
  };
  return {
    dial: await box(/^Wind dial/),
    scale: await box(/^Crosswind scale/),
    ceiling: await box(/^Ceiling/),
  };
}

// one column until both instruments can be read, the dial above the scale while its column is narrow
for (const { kind, width, columns, isDialAbove } of [
  { kind: "quick check", width: 820, columns: 1, isDialAbove: false },
  { kind: "quick check", width: 1050, columns: 2, isDialAbove: true },
  { kind: "quick check", width: 1280, columns: 2, isDialAbove: false },
  { kind: "route", width: 1050, columns: 1, isDialAbove: true },
] as const) {
  test(`draws readable instruments of a ${kind} at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, kind);

    const { dial, scale, ceiling } = await instruments(page);
    expect(scale.width).toBeGreaterThanOrEqual(220);
    expect(ceiling.width).toBeGreaterThanOrEqual(300);
    // beside the scale in two columns
    expect(ceiling.x >= scale.x + scale.width).toBe(columns === 2);
    expect(scale.y >= dial.y + dial.height).toBe(isDialAbove);
    expect(await overflow(page)).toBe(0);
  });
}

test("jumps to what was not checked below the headers at 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  expect(await overflow(page)).toBe(0);

  await page.getByRole("link", { name: /not checked/ }).click();

  const heading = page.getByRole("heading", { name: /^Not checked/ });
  await expect(heading).toBeInViewport();
  const header = await page.locator('[data-slot="flight-header"]').boundingBox();
  const box = await heading.boundingBox();
  expect(box?.y).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0));
  expect(await overflow(page)).toBe(0);
  expect(await cutTexts(page, "main")).toEqual([]);
});
