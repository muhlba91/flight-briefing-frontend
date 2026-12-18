import { expect, test } from "./fixtures.ts";

test("the map reports a failure without webgl", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("/map");
  await expect(page.getByText("Map: failed")).toBeVisible();
});
