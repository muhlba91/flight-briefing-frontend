import type { Locator, Page } from "@playwright/test";

import { expect, STUB_MINIMA, test } from "./fixtures.ts";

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
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
}

test("keeps the message of a failed save after a tab change until it is closed", async ({
  page,
}) => {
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
  await page.getByRole("button", { name: "Close toast" }).click();
  await expect(message).toHaveCount(0);
});

test("gives the focus back to the field after a failed save", async ({ page }) => {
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

  test("keeps the navigation usable below a message", async ({ page }) => {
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

  test("fits the page which could not be loaded", async ({ page }) => {
    await page.route("**/assets/profiles-*.js", (route) => route.abort());

    await page.goto("/profiles");

    await expect(page.getByRole("heading", { name: "This page could not be shown" })).toBeVisible();
    await expectOnScreen(page, [
      page.getByRole("button", { name: "Reload" }),
      page.getByRole("link", { name: "Home" }),
      page.getByRole("link", { name: "Austro Control Flugwetter" }),
    ]);
  });

  test("fits the login page of an unreachable server", async ({ page }) => {
    await page.route("**/api/me", (route) =>
      route.fulfill({ status: 503, json: { message: "Service Unavailable" } }),
    );

    await page.goto("/login");

    await expect(page.getByText("Could not reach the briefing server.")).toBeVisible();
    await expectOnScreen(page, [
      page.getByRole("button", { name: "Retry" }),
      page.getByRole("button", { name: /sign in/i }),
      page.getByRole("link", { name: "Austro Control Flugwetter" }),
    ]);
  });
});
