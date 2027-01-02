import { expect, STUB_FLIGHT_ID, test } from "./fixtures.ts";
import { cutTexts, overflow } from "./layout.ts";

test.use({ viewport: { width: 320, height: 700 } });

for (const colorScheme of ["light", "dark"] as const) {
  test(`fits About and the sources block at 320 px in the ${colorScheme} theme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/about");
    await expect(page.getByRole("heading", { level: 1, name: "About" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
    expect(await overflow(page)).toBe(0);
    expect(await cutTexts(page, "#privacy")).toEqual([]);

    await page.goto(`/flights/${STUB_FLIGHT_ID}`);
    await expect(page.getByRole("region", { name: "Sources" })).toBeVisible();
    expect(await overflow(page)).toBe(0);
  });
}

test("reaches the privacy section from the sign-in card", async ({ page, expectedErrors }) => {
  expectedErrors.push(/status of 401/);
  await page.route("**/api/me", (route) =>
    route.fulfill({ status: 401, json: { message: "unauthorized" } }),
  );
  await page.goto("/login");

  await page.getByRole("link", { name: "Privacy" }).click();

  await expect(page).toHaveURL("/about#privacy");
  await expect(page.getByRole("heading", { name: "Privacy" })).toBeInViewport();
});
