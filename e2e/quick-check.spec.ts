import {
  expect,
  FLIGHTS_URL,
  makeStubFlightDetail,
  STUB_FLIGHT_ID,
  summaryRating,
  test,
} from "./fixtures.ts";
import { cutTexts, overflow } from "./layout.ts";

// the day of the stub briefing
const NOW = "2026-12-26T09:15:00Z";
test.use({ stubNow: NOW });
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date(NOW)));

test("creates a quick check, inspects desktop detail sheet, marks, refreshes and deletes", async ({
  page,
}) => {
  await page.goto("/quick-check");
  await expect(page.getByRole("heading", { name: "Quick Check", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "LZA1", exact: true }).click();
  await expect(page.getByText("RWY 31L")).toBeVisible();

  await page.getByRole("button", { name: "Run quick check" }).click();
  await expect(page).toHaveURL(/\/flights\/00000000-0000-4000-8000-/);
  await expect(page.getByRole("heading", { name: "Quick check: LZA1" })).toBeVisible();

  await page.getByRole("button", { name: "Raw & limits ›" }).first().click();
  await expect(
    page.getByText("METAR LZA2 260900Z 04011G18KT 9999 BKN020 04/M02 Q1022"),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Briefed, going with this" }).click();
  await expect(page.getByText("Briefed at 0915Z")).toBeVisible();

  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("LZA1 crosswind: GREEN → AMBER")).toBeVisible();

  await page.getByRole("button", { name: "Delete Quick check: LZA1" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Quick check: LZA1?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Delete flight" }).click();
  await expect(page).toHaveURL(/\/quick-check$/);
});

test.describe("on a later day", () => {
  const LATER = "2026-12-27T10:20:00Z";
  test.use({ stubNow: LATER });

  test("marks the briefing at the time of the stub", async ({ page }) => {
    await page.clock.setFixedTime(new Date(LATER));
    await page.goto(`/flights/${STUB_FLIGHT_ID}`);
    await page.getByRole("button", { name: "Briefed, going with this" }).click();
    await expect(page.getByText("Briefed at 1020Z")).toBeVisible();
  });
});

test("phone viewport opens bottom Drawer for row detail within the policy", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/flights/${STUB_FLIGHT_ID}`);
  const titleHeading = page.getByRole("heading", { name: "Quick check: LZA1" });
  await expect(titleHeading).toBeVisible();
  const titleBox = await titleHeading.boundingBox();
  expect(titleBox?.width ?? 0).toBeGreaterThan(100);

  await expect(page.locator('[data-slot="daylight-row"]')).toHaveCount(1);
  await expect(
    page.locator('[data-slot="finding-rows"]').getByRole("button", { name: /Daylight/ }),
  ).toHaveCount(0);

  await expect(page.getByRole("region", { name: "Keep in mind, LZA1" })).toContainText(
    "LZB2 · 8 NMNot part of the rating",
  );
  await expect(page.getByRole("region", { name: "Latest reports" })).toContainText(
    "From LZD4 (12 NM)",
  );
  await expect(page.getByText("via LZE5 (37 NM, +1,500 ft)")).toBeVisible();
  expect(await overflow(page)).toBe(0);
  expect(await cutTexts(page, '[data-slot="aerodrome-block"]')).toEqual([]);
  expect(await cutTexts(page, '[data-slot="latest-reports-card"]')).toEqual([]);

  await page.getByRole("button", { name: "Raw & limits ›" }).first().click();
  await expect(page.locator('[data-slot="drawer-popup"]')).toBeVisible();
  await expect(
    page.getByText("METAR LZA2 260900Z 04011G18KT 9999 BKN020 04/M02 Q1022"),
  ).toBeVisible();
  await page.keyboard.press("Escape");
});

test("renders partial failure UNKNOWN and unverified aircraft banner cleanly", async ({ page }) => {
  await page.route(`**/api/flights/${STUB_FLIGHT_ID}`, (route) =>
    route.fulfill({
      json: makeStubFlightDetail({
        rating: "unknown",
        unverified: true,
      }),
    }),
  );

  await page.goto(`/flights/${STUB_FLIGHT_ID}`);
  await expect(page.getByText("? UNKNOWN").first()).toBeVisible();
  await expect(page.getByText(/Aircraft profile unverified/i)).toBeVisible();
  await expect(page.getByText("LZA2 METAR unavailable due to upstream timeout.")).toBeVisible();
  await expect(page.getByLabel("Not checked")).toBeVisible();
  await expect(page.getByText(/Advisory only/i)).toBeVisible();
});

test("degrades all-GREEN briefing to PURPLE stale and auto-expands block as device clock advances", async ({
  page,
}) => {
  await page.clock.install({ time: new Date(NOW) });
  await page.route(`**/api/flights/${STUB_FLIGHT_ID}`, (route) =>
    route.fulfill({
      json: makeStubFlightDetail({
        rating: "green",
        staleAt: "2026-12-26T09:45:00Z",
      }),
    }),
  );

  await page.goto(`/flights/${STUB_FLIGHT_ID}`);
  const trigger = page.getByRole("button", { name: "LZA1 Synthetic Alpha Airfield" });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  const summary = summaryRating(page);
  await expect(summary).toContainText("● GREEN");

  await page.clock.fastForward(40 * 60 * 1000);

  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(summary).toContainText("was GREEN");
});

test("shows Connection dropped wording when connection drops mid-Mark and mid-Unmark", async ({
  page,
  context,
  expectedErrors,
}) => {
  expectedErrors.push(/briefing mark: ApiRequestError: Network connection lost/);
  let hangPost = true;
  const hangDelete = true;
  let markStarted: (() => void) | null = null;
  let unmarkStarted: (() => void) | null = null;
  const markStartedPromise = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const unmarkStartedPromise = new Promise<void>((resolve) => {
    unmarkStarted = resolve;
  });

  await page.route(`**/api/flights/${STUB_FLIGHT_ID}/mark`, async (route) => {
    if (route.request().method() === "POST" && hangPost) {
      markStarted?.();
      await new Promise(() => {});
      return;
    }
    if (route.request().method() === "DELETE" && hangDelete) {
      unmarkStarted?.();
      await new Promise(() => {});
      return;
    }
    await route.fallback();
  });

  await page.goto(`/flights/${STUB_FLIGHT_ID}`);
  await expect(page.getByRole("button", { name: "Briefed, going with this" })).toBeVisible();

  await page.getByRole("button", { name: "Briefed, going with this" }).click();
  await markStartedPromise;
  await context.setOffline(true);

  const markCard = page.locator('[data-slot="your-mark-card"]');
  await expect(markCard.getByRole("alert")).toContainText(
    "Connection dropped while saving your briefing mark",
  );

  // Recover online, complete Mark via default stub, then drop connection mid-Unmark
  hangPost = false;
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Briefed, going with this" })).toBeEnabled();
  await page.getByRole("button", { name: "Briefed, going with this" }).click();
  await expect(page.getByRole("button", { name: "Unmark" })).toBeVisible();

  await page.getByRole("button", { name: "Unmark" }).click();
  await unmarkStartedPromise;
  await context.setOffline(true);

  await expect(markCard.getByRole("alert")).toContainText(
    "Connection dropped while removing your briefing mark",
  );

  await context.setOffline(false);
});

test("shows a refused field of the phone below the header, with the reason", async ({
  page,
  expectedErrors,
}) => {
  expectedErrors.push(/status of 422/, /failed to create the quick check/);
  await page.setViewportSize({ width: 375, height: 640 });
  const reason = "The server says why this is refused.";
  await page.route(FLIGHTS_URL, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 422,
          json: {
            message: "validation failed",
            messages: [{ severity: "error", code: "x", field: "etd_before_min", message: reason }],
          },
        })
      : route.fallback(),
  );
  await page.goto("/quick-check");
  await page.getByLabel("Target aerodrome (ICAO)").fill("LZA1");
  await page.getByRole("button", { name: "Run quick check" }).click();

  const field = page.getByLabel("Before ETD (min)");
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(`Window before ETD (minutes): ${reason}`);
  const header = await page.getByRole("banner").boundingBox();
  await expect
    .poll(async () => (await field.boundingBox())?.y)
    .toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0));
});
