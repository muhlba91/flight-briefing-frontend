import type { BrowserContext, Page } from "@playwright/test";

import { expect, installDefaultApiStubs, STUB_ME, STUB_SETTINGS, test } from "./fixtures.ts";

const OTHER_USER = {
  ...STUB_ME,
  user_id: "00000000-0000-4000-8000-000000000002",
  email: "other@example.test",
  csrf_token: "other-csrf-token",
  settings: { ...STUB_SETTINGS, display_name: "Other Pilot" },
};

// both tabs ask the same server, whose session cookie they share
async function openSecondTab(context: BrowserContext, me: object): Promise<Page> {
  const second = await context.newPage();
  await installDefaultApiStubs(second);
  await second.route("**/api/me", (route) => route.fulfill({ json: me }));
  await second.goto("/");
  return second;
}

test("a sign-out in one tab clears the other", async ({ page, context }) => {
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Save settings" })).toBeVisible();
  const second = await openSecondTab(context, STUB_ME);
  await expect(second.getByRole("heading", { name: "Flights", exact: true })).toBeVisible();

  await second.getByRole("button", { name: "Sign out" }).first().click();

  await expect(page.getByRole("alert")).toHaveText("You signed out in another tab.");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Save settings" })).toHaveCount(0);
});

test("a sign-in of another user in a second tab replaces the first one", async ({
  page,
  context,
}) => {
  await page.goto("/settings");
  const name = page.getByRole("textbox", { name: "Display name" });
  await name.fill("Draft of the first user");

  await page.route("**/api/me", (route) => route.fulfill({ json: OTHER_USER }));
  await openSecondTab(context, OTHER_USER);

  await expect(page.getByText("You are now signed in as Other Pilot.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Flights", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Display name" })).toHaveCount(0);
});
