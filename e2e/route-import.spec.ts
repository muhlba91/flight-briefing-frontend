import type { Page } from "@playwright/test";

import type { RoutePreview } from "../src/api/types.gen.ts";
import { makePreview, makeRouteFlight, ROUTE_FLIGHT_ID } from "../src/test/route.ts";
import { expect, test } from "./fixtures.ts";
import { cutTexts, overflow } from "./layout.ts";

const clean = { violations: [], styles: [], errors: [] };

const VIEWPORTS = [
  { name: "phone", viewport: { width: 375, height: 812 } },
  { name: "desktop", viewport: { width: 1280, height: 900 } },
];

const preview = makePreview();

const upload = (name: string) => ({
  name,
  mimeType: "application/xml",
  buffer: Buffer.from("<invented/>"),
});

async function choose(page: Page, answer: RoutePreview) {
  await page.clock.setFixedTime(new Date("2026-12-26T09:15:00Z"));
  await page.route("**/api/routes/preview", (request) => request.fulfill({ json: answer }));
  await page.goto("/new-route");
  await page.getByLabel("Route file (.gpx)").setInputFiles(upload("route.gpx"));
  await expect(page.getByRole("region", { name: "Route" })).toBeVisible();
}

async function expectTouchTargets(page: Page, names: string[]) {
  for (const name of names) {
    const box = await page.getByRole("button", { name, exact: true }).boundingBox();
    expect(box?.height, name).toBeGreaterThanOrEqual(44);
  }
  for (const name of ["Aircraft", "Alternate (optional)"]) {
    expect(
      (await page.getByRole("combobox", { name }).boundingBox())?.height,
    ).toBeGreaterThanOrEqual(44);
  }
}

for (const { name, viewport } of VIEWPORTS) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`imports a route on the ${name} in the ${colorScheme} theme`, async ({
      page,
      findings,
    }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      await page.route("**/api/flights", (request) =>
        request.request().method() === "POST"
          ? request.fulfill({ status: 202, json: { flight: makeRouteFlight() } })
          : request.fallback(),
      );
      await page.route(`**/api/flights/${ROUTE_FLIGHT_ID}`, (request) =>
        request.fulfill({ json: makeRouteFlight() }),
      );
      await choose(page, preview);

      await expectTouchTargets(page, [
        "Replace the .gpx file",
        "Add the .flightplan file",
        "Today",
        "Tomorrow",
        "Legs",
        "Cancel",
        "Create briefing",
      ]);
      await page.getByRole("button", { name: "Legs" }).click();
      await expect(page.getByRole("cell", { name: "Midtown" })).toBeVisible();
      await page.getByRole("combobox", { name: "Alternate (optional)" }).click();
      await page.getByRole("option", { name: "None" }).click();
      expect(await overflow(page)).toBe(0);

      const form = await page.getByRole("region", { name: "Flight" }).boundingBox();
      const card = await page.getByRole("region", { name: "Route" }).boundingBox();
      const isBeside = (card?.x ?? 0) >= (form?.x ?? 0) + (form?.width ?? 0);
      expect(isBeside).toBe(name === "desktop");

      await page.getByRole("button", { name: "Create briefing" }).click();
      await expect(page).toHaveURL(new RegExp(`/flights/${ROUTE_FLIGHT_ID}$`));
      expect(findings).toEqual(clean);
    });
  }
}

test("previews a route with missing data on the phone", async ({ page, findings }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await choose(page, {
    ...preview,
    etd_utc: null,
    file_etd_utc: null,
    totals: { ...preview.totals, eta_utc: null, alternate_eta_utc: null },
    destination: { ...preview.destination, reference_data: false },
    warnings: [
      { code: "missing_etd", message: "no departure time is set" },
      { code: "unknown_aerodrome", message: "destination LZB2: no aerodrome data" },
    ],
  });

  await expect(page.getByText("No data for the destination")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create briefing" })).toBeDisabled();
  expect(await overflow(page)).toBe(0);
  expect(findings).toEqual(clean);
});

test("previews a round trip on the phone", async ({ page, findings }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const home = { ...preview.departure, seq: 2 };
  await choose(page, {
    ...preview,
    points: [preview.points[0], preview.points[1], home],
    destination: home,
    alternate: null,
  });

  await expect(page.getByRole("region", { name: "Route" })).toContainText("LZA1 to LZA1 · 2 legs");
  await expect(page.getByRole("region", { name: "Route" })).toContainText("Alternate none");
  expect(await overflow(page)).toBe(0);
  expect(findings).toEqual(clean);
});

test("shows a lone .flightplan file and both fields on the phone", async ({ page, findings }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.getByRole("link", { name: "New route" }).click();
  await page.getByLabel("Pre-fill file (.flightplan)").setInputFiles(upload("route.flightplan"));

  await expect(page.getByRole("alert")).toContainText("Choose the .gpx file of this route.");
  await expect(page.getByRole("button", { name: "Choose the .gpx file" })).toBeVisible();
  expect(await overflow(page)).toBe(0);
  expect(findings).toEqual(clean);
});

test("wraps long names of the import on the phone", async ({ page, findings }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const long = "Ynventedaerodromewithoutasinglespaceinitsveryverylongname";
  await page.route("**/api/aerodromes?*", (request) =>
    request.fulfill({ json: { items: [{ icao: "LZD4", name: long }] } }),
  );
  await page.route("**/api/aerodromes", (request) =>
    request.fulfill({ json: { items: [{ icao: "LZD4", name: long }] } }),
  );
  await choose(page, {
    ...preview,
    name: long,
    points: preview.points.map((point) => ({ ...point, name: `${long}${point.seq}` })),
    alternate: { icao: "LZC3", name: long, lat: 48.3, lon: 17.1, reference_data: true },
  });
  await page.getByRole("button", { name: "Legs" }).click();
  expect(await cutTexts(page, "main"), "import").toEqual([]);

  await page.getByRole("combobox", { name: "Alternate (optional)" }).click();
  const option = page.getByRole("option", { name: `LZD4 ${long}` });
  await expect(option).toBeVisible();
  expect(await cutTexts(page, '[role="listbox"]'), "alternate options").toEqual([]);
  expect(await overflow(page)).toBe(0);
  expect(findings).toEqual(clean);
});

test("asks for the last point and an altitude on a narrow phone", async ({ page, findings }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.clock.setFixedTime(new Date("2026-12-26T09:15:00Z"));
  const [first, second] = preview.legs;
  await page.route("**/api/routes/preview", (request) => {
    const { last_point } = request.request().postDataJSON();
    return request.fulfill({
      json: last_point
        ? { ...preview, legs: [first, { ...second, altitude_ft: null }] }
        : {
            ...preview,
            legs: [],
            totals: null,
            destination: null,
            alternate: null,
            last_point_required: true,
            last_point_hint: "alternate",
          },
    });
  });
  await page.goto("/new-route");
  await page.getByLabel("Route file (.gpx)").setInputFiles(upload("route.gpx"));

  const create = page.getByRole("button", { name: "Create briefing" });
  await expect(create).toHaveAccessibleDescription("Still missing: what the last point is.");
  expect(await overflow(page)).toBe(0);
  await page.getByRole("radio", { name: "The destination" }).check();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(create).toHaveAccessibleDescription("Still missing: the altitude.");
  await expect(page.getByLabel("Altitude for legs without one (ft)")).toBeVisible();
  expect(await overflow(page)).toBe(0);
  expect(findings).toEqual(clean);
});
