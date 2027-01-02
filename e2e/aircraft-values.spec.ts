import { expect, test } from "./fixtures.ts";
import { cutTexts, overflow } from "./layout.ts";

test("names every value of a confirmation at 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/profiles?review=unverified");

  const dialog = page.getByRole("dialog", { name: /Review & confirm OE-TST1/ });
  await expect(dialog.getByText("Empty mass (kg)")).toBeVisible();
  await expect(dialog.getByText("Fuel-flow factor (%)")).toBeVisible();
  await expect(dialog).not.toContainText("_");

  expect(await overflow(page)).toBe(0);
  expect(await cutTexts(page, "[data-slot='dialog-body']")).toEqual([]);
});
