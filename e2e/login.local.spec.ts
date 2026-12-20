import { expect, test } from "@playwright/test";

const email = process.env.LOCAL_LOGIN_EMAIL ?? "pilot@example.test";
const password = process.env.LOCAL_LOGIN_PASSWORD ?? "pilot-local-dev";

test("signs in through local Dex OIDC, navigates the app, and signs out", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Flight Briefing" })).toBeVisible();
  await page.getByRole("button", { name: "Sign in" }).click();

  const emailConnector = page.getByRole("button", { name: /log in with email/i });
  const loginInput = page.locator('input[name="login"], input#login');
  await Promise.race([
    emailConnector.waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined),
    loginInput.waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined),
  ]);
  if (await emailConnector.isVisible()) {
    await emailConnector.click();
  }

  await expect(loginInput).toBeVisible({ timeout: 10_000 });
  await loginInput.fill(email);
  await page.locator('input[name="password"], input#password').fill(password);
  await page.locator('button[type="submit"], #submit-login').click();

  const grantButton = page.getByRole("button", { name: /grant access|allow/i });
  const flightsHeading = page.getByRole("heading", { name: "Flights" });
  await Promise.race([
    grantButton.waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined),
    flightsHeading.waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined),
  ]);
  if (await grantButton.isVisible()) {
    await grantButton.click();
  }

  await expect(flightsHeading).toBeVisible({ timeout: 15_000 });
  const sidebar = page.getByRole("complementary", { name: "Desktop sidebar" });
  await expect(sidebar.getByText(email, { exact: true })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Settings" })
    .click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Aircraft & Profiles" })
    .click();
  await expect(page.getByRole("heading", { name: "Aircraft & Profiles" })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible({ timeout: 10_000 });
});
