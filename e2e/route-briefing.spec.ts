import type { Page } from "@playwright/test";

import type { Direction } from "../src/api/types.gen.ts";
import {
  makeAerodrome,
  makeRoute,
  makeRouteFinding,
  makeRouteFlight,
  makeRouteSnapshot,
  ROUTE_FLIGHT_ID,
} from "../src/test/route.ts";
import { expect, test } from "./fixtures.ts";
import { cutTexts, overflow } from "./layout.ts";

const clean = { violations: [], styles: [], errors: [] };

const VIEWPORTS = [
  { name: "phone", viewport: { width: 375, height: 812 } },
  { name: "desktop", viewport: { width: 1280, height: 900 } },
];

async function open(page: Page, flight: ReturnType<typeof makeRouteFlight>) {
  await page.clock.setFixedTime(new Date("2026-12-26T09:15:00Z"));
  await page.route(`**/api/flights/${ROUTE_FLIGHT_ID}`, (route) => route.fulfill({ json: flight }));
  await page.goto(`/flights/${ROUTE_FLIGHT_ID}`);
  await expect(page.getByRole("heading", { level: 1, name: "Alpha - Bravo" })).toBeVisible();
}

function rated(direction: Direction) {
  return makeRouteFlight({
    latest_snapshot: makeRouteSnapshot({
      overall: direction,
      auto_direction: direction,
      aerodromes: [
        makeAerodrome("departure"),
        makeAerodrome("destination", { rating: direction }),
        makeAerodrome("alternate"),
      ],
      deciding: { role: "destination", subject: "LZB2" },
      findings: [
        makeRouteFinding("departure", "LZA1"),
        makeRouteFinding("destination", "LZB2", {
          rating: direction.rating,
          sub_type: direction.sub_type,
        }),
        makeRouteFinding("alternate", "LZC3"),
      ],
    }),
  });
}

for (const { name, viewport } of VIEWPORTS) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`shows a route briefing on the ${name} in the ${colorScheme} theme`, async ({
      page,
      findings,
    }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      await open(page, rated({ rating: "amber" }));

      const line = page.getByRole("button", { name: /^Destination LZB2 0945Z/ });
      await expect(line).toContainText("▲ AMBER");
      expect((await line.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      const block = page.getByRole("button", { name: "Destination LZB2 Bravo" });
      await expect(block).toHaveAttribute("aria-expanded", "true");
      const departure = page.getByRole("button", { name: "Departure LZA1 Alpha" });
      await expect(departure).toHaveAttribute("aria-expanded", "false");

      await page.getByRole("button", { name: /^Departure LZA1 0945Z/ }).click();
      await expect(departure).toHaveAttribute("aria-expanded", "true");
      await expect(departure).toBeFocused();
      await expect(departure).toBeInViewport();
      const header = await page
        .locator("header.sticky")
        .filter({ has: page.getByRole("heading", { level: 1 }) })
        .boundingBox();
      const head = await departure.boundingBox();
      expect(head?.y).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0));

      await page.getByRole("button", { name: "Legs" }).click();
      await expect(page.getByRole("cell", { name: "Midtown" })).toBeVisible();
      expect(await overflow(page)).toBe(0);

      const summary = await page.getByRole("region", { name: "Briefing summary" }).boundingBox();
      const route = await page.getByRole("region", { name: "Route" }).boundingBox();
      const isBeside = (route?.x ?? 0) >= (summary?.x ?? 0) + (summary?.width ?? 0);
      expect(isBeside).toBe(name === "desktop");
      expect(findings).toEqual(clean);
    });
  }
}

const RATINGS: [Direction, string][] = [
  [{ rating: "green" }, "● GREEN"],
  [{ rating: "red" }, "■ RED"],
  [{ rating: "purple", sub_type: "incomplete" }, "◆ PURPLE · incomplete"],
  [{ rating: "purple", sub_type: "judgement" }, "◆ PURPLE · judgement"],
  [{ rating: "unknown" }, "? UNKNOWN"],
];

for (const [direction, label] of RATINGS) {
  test(`shows a destination rated ${label}`, async ({ page, findings }) => {
    await open(page, rated(direction));

    await expect(page.getByRole("button", { name: /^Destination LZB2 0945Z/ })).toContainText(
      label.slice(2),
    );
    await expect(page.getByRole("button", { name: "Destination LZB2 Bravo" })).toContainText(
      label.slice(2),
    );
    expect(findings).toEqual(clean);
  });
}

test("opens the last block below the sticky header on the phone", async ({ page, findings }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, rated({ rating: "amber" }));
  const last = page.getByRole("button", { name: "Alternate LZC3 Charlie" });
  await expect(last).toHaveAttribute("aria-expanded", "false");

  await page.getByRole("button", { name: /^Alternate LZC3 0945Z/ }).click();

  await expect(last).toBeFocused();
  const header = await page.locator('[data-slot="flight-header"]').boundingBox();
  expect(header).not.toBeNull();
  const block = await page.locator('[data-slot="aerodrome-block"]').last().boundingBox();
  const below = (block?.y ?? 0) - ((header?.y ?? 0) + (header?.height ?? 0));
  expect(below).toBeGreaterThanOrEqual(4);
  await expect(last).toBeInViewport();
  expect(findings).toEqual(clean);
});

const PHONE_STATES = [
  { name: "a stale briefing", label: "PURPLE · stale", exceedsRed: false },
  { name: "a value beyond the red limit", label: "▲ AMBER", exceedsRed: true },
];

for (const { name, label, exceedsRed } of PHONE_STATES) {
  test(`shows ${name} on the phone`, async ({ page, findings }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const flight = rated({ rating: "amber" });
    const snapshot = flight.latest_snapshot;
    for (const finding of snapshot?.findings ?? []) {
      if (finding.subject_role !== "destination") continue;
      finding.exceeds_red = exceedsRed;
      if (!exceedsRed) {
        finding.rating = "green";
        finding.stale_at = "2026-12-26T09:10:00Z";
      }
    }
    await open(page, flight);

    await expect(page.getByRole("list", { name: "Aerodromes" })).toContainText(label);
    const split = page
      .getByRole("list", { name: "Aerodromes" })
      .locator('[data-split="judgement"]');
    await expect(split).toHaveCount(exceedsRed ? 1 : 0);
    expect(await overflow(page)).toBe(0);
    expect(findings).toEqual(clean);
  });
}

test("shows an aerodrome without data on the phone", async ({ page, findings }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const flight = makeRouteFlight();
  flight.latest_snapshot = makeRouteSnapshot({
    overall: { rating: "unknown" },
    auto_direction: { rating: "unknown" },
    aerodromes: [
      makeAerodrome("departure"),
      makeAerodrome("destination", {
        subject: "46.4800, 15.6820",
        name: null,
        reference_data: false,
        rating: { rating: "unknown" },
      }),
    ],
    deciding: { role: "destination", subject: "46.4800, 15.6820" },
    findings: [makeRouteFinding("departure", "LZA1")],
    not_checked: [
      {
        item: "Destination aerodrome: outside verified reference data",
        reason: "missing",
        subject: "46.4800, 15.6820",
        subject_role: "destination",
      },
    ],
  });
  await open(page, flight);

  await expect(page.getByText("The destination cannot be checked.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Aerodromes" })).toContainText("no data");
  await expect(page.getByRole("region", { name: "Not checked" })).toContainText(
    "46.480 N 15.682 E",
  );
  await expect(page.locator('[data-slot="aerodrome-block"]')).toHaveCount(1);
  expect(await overflow(page)).toBe(0);
  expect(findings).toEqual(clean);
});

test("shows both ends of a round trip", async ({ page, findings }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const flight = makeRouteFlight();
  if (flight.route) {
    flight.route.alternate = null;
  }
  flight.latest_snapshot = makeRouteSnapshot({
    aerodromes: [makeAerodrome("departure"), makeAerodrome("destination", { subject: "LZA1" })],
    findings: [makeRouteFinding("departure", "LZA1"), makeRouteFinding("destination", "LZA1")],
  });
  await open(page, flight);

  await expect(page.locator('[data-slot="aerodrome-block"]')).toHaveCount(2);
  await expect(page.getByRole("list", { name: "Aerodromes" })).toContainText(
    "Alternate nonenot set",
  );
  expect(await overflow(page)).toBe(0);
  expect(findings).toEqual(clean);
});

test("wraps long names without spaces on the phone", async ({ page, findings }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const long = "Ynventedaerodromewithoutasinglespaceinitsveryverylongname";
  const route = makeRoute();
  const points = route.points.map((point) => ({ ...point, name: `${long}${point.seq}` }));
  const end = { icao: null, name: long, lat: 48, lon: 17 };
  const flight = makeRouteFlight({
    title: long,
    departure: end,
    destination: end,
    route: { ...route, points },
    latest_snapshot: makeRouteSnapshot({
      aerodromes: [makeAerodrome("departure", { name: long }), makeAerodrome("destination")],
      not_checked: [{ item: `Weather at ${long}`, reason: "missing" }],
    }),
  });
  await page.clock.setFixedTime(new Date("2026-12-26T09:15:00Z"));
  await page.route("**/api/flights", (request) =>
    request.fulfill({ json: { has_more: false, items: [flight] } }),
  );
  await page.route("**/api/briefing-jobs*", (request) =>
    request.fulfill({
      json: {
        has_more: false,
        items: [
          {
            flight,
            job: {
              id: "00000000-0000-4000-8000-000000000901",
              state: "succeeded",
              trigger: "create",
              enqueued_at: "2026-12-26T09:05:00Z",
              finished_at: "2026-12-26T09:05:10Z",
              progress: { stations: [] },
            },
            attempt: 1,
            retain_until: "2026-12-26T12:00:00Z",
          },
        ],
      },
    }),
  );
  await page.route(`**/api/flights/${ROUTE_FLIGHT_ID}`, (request) =>
    request.fulfill({ json: flight }),
  );

  await page.goto("/");
  await expect(page.getByRole("link", { name: new RegExp(long) }).first()).toBeVisible();
  expect(await cutTexts(page, 'section[aria-label^="Recent"]'), "flight list").toEqual([]);

  await page.getByRole("link", { name: "Activity" }).click();
  await expect(page.getByRole("list", { name: "Recent checks" })).toContainText(long);
  expect(await cutTexts(page, "main"), "activity").toEqual([]);

  await page.goto(`/flights/${ROUTE_FLIGHT_ID}`);
  await page.getByRole("button", { name: "Legs" }).click();
  await expect(page.getByRole("cell", { name: `${long}1` }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Not checked" })).toContainText(long);
  expect(await cutTexts(page, "main"), "briefing").toEqual([]);
  expect(await overflow(page)).toBe(0);
  expect(findings).toEqual(clean);
});

test("shows long texts of what was not checked in full on the phone", async ({
  page,
  findings,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const report =
    "TAF LZA1 260500Z 2606/2712 31006KT 9999 SCT030 BKN045 TEMPO 2610/2614 31012G24KT 4000 SHRA BKN014CB PROB40 2614/2618 TSRA=";
  const flight = makeRouteFlight();
  flight.latest_snapshot = makeRouteSnapshot({
    not_checked: [
      { item: `LZA1: conflicting TAF line: ${report}`, reason: "unknown_group" },
      { item: "pinned station LZZ9 not found in active reference seed", reason: "missing" },
      {
        item: "Destination and alternate for a departure more than 60 min before or after ETD",
        reason: "not_provided",
      },
    ],
  });
  await open(page, flight);

  const card = page.getByRole("region", { name: "Not checked" });
  await expect(card).toContainText(report);
  await expect(card).toContainText("Not provided");
  // the report is read in lines of the width of the card, not of a narrow column
  const width = (await card.boundingBox())?.width ?? 0;
  const text = await card.getByText(report).boundingBox();
  expect(text?.width).toBeGreaterThan(width * 0.8);
  expect(await overflow(page)).toBe(0);
  expect(await cutTexts(page, "#not-checked")).toEqual([]);
  expect(findings).toEqual(clean);
});
