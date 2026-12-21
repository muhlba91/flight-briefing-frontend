import { expect, STUB_CSRF_TOKEN, test } from "./fixtures.ts";

const clean = { violations: [], styles: [], errors: [] };

test("unauthenticated visitors see the login screen within the policy", async ({
  page,
  findings,
}) => {
  await page.route("**/api/me", (route) =>
    route.fulfill({ status: 401, json: { message: "unauthorized" } }),
  );

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Flight Briefing" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText(/Advisory only/i)).toBeVisible();

  expect(findings.violations).toEqual([]);
  expect(findings.styles).toEqual([]);
});

test("authenticated shell navigates across home, quick check, settings, and profiles cleanly", async ({
  page,
  findings,
}) => {
  let lastSettingsCsrf: string | null = null;
  page.on("request", (request) => {
    if (request.url().includes("/api/settings") && request.method() === "PATCH") {
      lastSettingsCsrf = request.headers()["x-csrf-token"] ?? null;
    }
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Flights", exact: true })).toBeVisible();
  await expect(page.getByText("2026-12-01-stub")).toBeVisible();
  await expect(page.getByText(/Aircraft profile unverified/i)).toBeVisible();

  await page.getByRole("button", { name: "Theme: System" }).first().click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Theme: Light" }).first().click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Quick Check" })
    .click();
  await expect(page.getByRole("heading", { name: "Quick Check", exact: true })).toBeVisible();
  await expect(page.getByText("Alpha Test Field")).toBeVisible();

  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Settings" })
    .click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByTestId("time-display-preview")).toHaveText("1200Z");
  await page.getByRole("button", { name: "UTC + Local (Vienna)" }).click();
  await expect(page.getByTestId("time-display-preview")).toHaveText("1200Z (1300 LT)");
  await expect(page.getByText(/Station pins are currently read-only/i)).toBeVisible();
  await expect(page.getByText("LZZ2")).toBeVisible();

  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(lastSettingsCsrf).toBe(STUB_CSRF_TOKEN);

  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Aircraft & Profiles" })
    .click();
  await expect(page.getByRole("heading", { name: "Aircraft & Profiles" })).toBeVisible();

  await page.getByRole("button", { name: "Review" }).first().click();
  const confirmDialog = page.getByRole("dialog", { name: /Review & confirm OE-TST1/i });
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "Confirm against POH" }).click();
  await expect(confirmDialog).toHaveCount(0);

  await page.getByRole("tab", { name: "Personal Minima" }).click();
  const ceiling = page.getByLabel("Ceiling minimum (ft AAL)");
  await ceiling.fill("3000");
  await expect(page.getByRole("region", { name: "Diff before saving" })).toContainText("3000");

  expect(findings).toEqual(clean);
});

test("mobile viewport displays bottom navigation and hides desktop sidebar", async ({
  page,
  findings,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Flights", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Desktop sidebar" })).toBeHidden();

  await page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByRole("link", { name: "Settings" })
    .click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  expect(findings).toEqual(clean);
});
