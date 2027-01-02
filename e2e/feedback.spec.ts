import type { Locator, Page } from "@playwright/test";

import {
  expect,
  makeStubFlightDetail,
  makeStubRegistrations,
  STUB_AIRCRAFT_TYPES,
  STUB_FLIGHT_ID,
  STUB_MINIMA,
  STUB_STATION_PINS,
  test,
} from "./fixtures.ts";
import { cutTexts, overflow } from "./layout.ts";

const PHONE = { width: 375, height: 812 };

async function holdMinimaSave(page: Page) {
  let fail = () => {};
  await page.route("**/api/profiles/minima", async (route) => {
    if (route.request().method() !== "PUT") {
      return route.fallback();
    }
    await new Promise<void>((resolve) => {
      fail = resolve;
    });
    await route.fulfill({ status: 500, json: { message: "Internal Server Error" } });
  });
  return () => fail();
}

async function openMinima(page: Page) {
  await page.goto("/profiles");
  await page.getByRole("tab", { name: "Personal Minima" }).click();
  const field = page.getByLabel("Crosswind max (kt)");
  await field.fill(String(STUB_MINIMA.current.data.personal_minima.crosswind_green_max_kt - 1));
  return field;
}

async function expectOnScreen(page: Page, targets: Locator[]) {
  for (const target of targets) {
    await target.click({ trial: true });
  }
  expect(await overflow(page)).toBe(0);
}

test("keeps the message of a failed save after a tab change until it is closed", async ({
  page,
  expectedErrors,
}) => {
  expectedErrors.push(/status of 500/);
  await page.clock.install();
  const fail = await holdMinimaSave(page);
  await openMinima(page);
  const save = page.waitForRequest((request) => request.method() === "PUT");
  await page.getByRole("button", { name: "Save minima revision" }).click();
  await save;
  await page.getByRole("tab", { name: "Pilot Profile" }).click();

  fail();

  const message = page.getByText(/Your new personal minima were not saved/);
  await expect(message).toBeVisible();
  await page.clock.runFor(30_000);
  await expect(message).toBeVisible();
  const close = page.getByRole("button", { name: "Close toast" });
  const box = await close.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await close.click();
  await expect(message).toHaveCount(0);
});

test("gives the focus back to the field after a failed save", async ({ page, expectedErrors }) => {
  expectedErrors.push(/status of 500/);
  const fail = await holdMinimaSave(page);
  const field = await openMinima(page);

  await field.press("Enter");
  await expect(field).toBeDisabled();
  fail();

  await expect(field).toBeEnabled();
  await expect(field).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(field).toHaveValue(
    String(STUB_MINIMA.current.data.personal_minima.crosswind_green_max_kt),
  );
});

test.describe("on a phone", () => {
  // the service worker would answer for the chunk which is made to fail
  test.use({ viewport: PHONE, serviceWorkers: "block" });

  test("keeps the navigation usable below a message", async ({ page, expectedErrors }) => {
    expectedErrors.push(/status of 500/);
    const fail = await holdMinimaSave(page);
    await openMinima(page);
    const save = page.waitForRequest((request) => request.method() === "PUT");
    await page.getByRole("button", { name: "Save minima revision" }).click();
    await save;
    await page.getByRole("tab", { name: "Pilot Profile" }).click();
    fail();
    await expect(page.getByText(/Your new personal minima were not saved/)).toBeVisible();

    // the message slides in from below: only where it comes to rest counts
    await page
      .locator('[data-slot="toast"]')
      .evaluate((toast) =>
        Promise.all(toast.getAnimations().map((animation) => animation.finished)),
      );

    // a covered link fails the click
    await page
      .getByRole("navigation", { name: "Mobile navigation" })
      .getByRole("link", { name: "Settings" })
      .click({ timeout: 3_000 });

    await expect(page).toHaveURL(/\/settings$/);
  });

  test("offers the official briefing and says at its field why a link is refused", async ({
    page,
    expectedErrors,
  }) => {
    expectedErrors.push(/status of 422/);
    await page.route("**/api/settings", (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({
            status: 422,
            json: {
              message: "Unprocessable Entity",
              messages: [
                {
                  severity: "error",
                  code: "invalid_official_briefing_url",
                  field: "official_briefing_url",
                  message: "official_briefing_url must be an https address of at most 2048 bytes",
                },
              ],
            },
          })
        : route.fallback(),
    );
    await page.goto(`/flights/${STUB_FLIGHT_ID}`);

    const button = page.getByRole("link", { name: "Official briefing" });
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expectOnScreen(page, [button]);

    await page.goto("/settings");
    const field = page.getByLabel("Official briefing link");
    await field.fill("http://briefing.example.org");
    await page.getByRole("button", { name: "Save settings" }).click();

    await expect(page.getByText(/Enter an https:\/\/ address/)).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    expect(await overflow(page)).toBe(0);
  });

  test("fits the page which could not be loaded", async ({ page, expectedErrors }) => {
    expectedErrors.push(/net::ERR_FAILED/, /dynamically imported module/);
    await page.route("**/assets/profiles-*.js", (route) => route.abort());

    await page.goto("/profiles");

    await expect(page.getByRole("heading", { name: "This page could not be shown" })).toBeVisible();
    await expectOnScreen(page, [
      page.getByRole("button", { name: "Reload" }),
      page.getByRole("link", { name: "Home" }),
    ]);
  });

  test("fits the login page of an unreachable server", async ({ page, expectedErrors }) => {
    expectedErrors.push(/status of 503/);
    await page.route("**/api/me", (route) =>
      route.fulfill({ status: 503, json: { message: "Service Unavailable" } }),
    );

    await page.goto("/login");

    await expect(page.getByText("Could not reach the briefing server.")).toBeVisible();
    await expectOnScreen(page, [
      page.getByRole("button", { name: "Retry" }),
      page.getByRole("button", { name: /sign in/i }),
    ]);
  });

  test("wraps a long aircraft name in the delete dialog, which keeps the focus", async ({
    page,
  }) => {
    const registrations = makeStubRegistrations();
    const [first] = registrations.items;
    const registration = `OE-${"X".repeat(60)}`;
    await page.route("**/api/aircraft/registrations", (route) =>
      route.fulfill({ json: { ...registrations, items: [{ ...first, registration }] } }),
    );
    // never answered
    await page.route("**/api/aircraft/registrations/*", (route) =>
      route.request().method() === "DELETE" ? undefined : route.fallback(),
    );
    await page.goto("/profiles");
    await page.getByRole("tab", { name: /Aircraft/ }).click();
    await expect(page.getByRole("button", { name: `Delete ${registration}` })).toBeVisible();
    expect(await overflow(page)).toBe(0);

    await page.getByRole("button", { name: `Delete ${registration}` }).click();

    const dialog = page.getByRole("dialog", { name: `Delete ${registration}` });
    await expect(dialog).toBeVisible();
    expect(await cutTexts(page, "[role=dialog]")).toEqual([]);
    await dialog.getByRole("button", { name: "Delete registration" }).press("Enter");
    await expect(dialog.getByRole("button", { name: "Deleting..." })).toBeDisabled();
    await expect(dialog).toBeFocused();
  });

  test("keeps the focus in a dialog whose focused button is hidden", async ({ page }) => {
    await page.goto("/profiles");
    await page.getByRole("tab", { name: /Aircraft/ }).click();
    await page
      .getByRole("button", { name: /^Delete / })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    const button = dialog.getByRole("button", { name: /^Delete / });
    await button.focus();
    await expect(button).toBeFocused();

    await button.evaluate((element) => element.setAttribute("hidden", ""));

    await expect(dialog).toBeFocused();
  });

  test("wraps a long aircraft name in selects, buttons and the briefing", async ({ page }) => {
    const registrations = makeStubRegistrations();
    const [first] = registrations.items;
    const registration = `OE-${"X".repeat(60)}`;
    await page.route("**/api/aircraft/registrations", (route) =>
      route.fulfill({ json: { ...registrations, items: [{ ...first, registration }] } }),
    );
    const [type] = STUB_AIRCRAFT_TYPES.items;
    const code = `PA-${"Y".repeat(60)}`;
    await page.route("**/api/aircraft/types", (route) =>
      route.fulfill({ json: { items: [{ ...type, code }] } }),
    );
    await page.route(`**/api/flights/${STUB_FLIGHT_ID}`, (route) =>
      route.fulfill({ json: makeStubFlightDetail({ registration }) }),
    );
    const expectWrapped = async (area: string) => {
      expect(await overflow(page)).toBe(0);
      expect(await cutTexts(page, area)).toEqual([]);
    };

    await page.goto("/settings");
    await expect(page.locator("#preferred-aircraft")).toContainText(registration);
    await expectWrapped("main");

    await page.goto("/quick-check");
    await expect(page.getByRole("button", { name: new RegExp(registration) })).toBeVisible();
    await expectWrapped("main");

    await page.goto(`/flights/${STUB_FLIGHT_ID}`);
    await expect(page.locator("main bdi", { hasText: registration }).first()).toBeVisible();
    await expectWrapped("main");

    await page.goto("/profiles");
    await page.getByRole("button", { name: "Add registration" }).click();
    await page.locator("#reg-type").click();
    await page.getByRole("option", { name: new RegExp(code) }).click();
    await expect(page.locator("#reg-type")).toContainText(code);
    await expectWrapped("[role=dialog]");
  });

  test("wraps a long pin note", async ({ page }) => {
    const note = "N".repeat(120);
    await page.route("**/api/station-pins**", (route) =>
      route.fulfill({
        json: { items: STUB_STATION_PINS.items.map((pin) => ({ ...pin, note })) },
      }),
    );

    await page.goto("/settings");

    await expect(page.getByText(note)).toBeVisible();
    expect(await overflow(page)).toBe(0);
    expect(await cutTexts(page, "main")).toEqual([]);
  });
});
