import { expect, test } from "./fixtures.ts";

test("the form, its data, the fonts and the map work offline", async ({
  page,
  context,
  findings,
}) => {
  await page.goto("/form");
  await page.getByRole("combobox", { name: "Departure" }).fill("Alp");
  await page.getByRole("option", { name: "Alpha Field" }).click();
  await page.getByRole("textbox", { name: "Fuel (liters)" }).fill("60");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Alpha Field, Local, 60 l")).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  await context.setOffline(true);
  await page.reload();

  await expect(page.getByText("Alpha Field, Local, 60 l")).toBeVisible();
  const loaded = await page.evaluate(async () => {
    const fonts = await Promise.all([
      document.fonts.load('16px "Inter Variable"'),
      document.fonts.load('16px "Maple Mono"'),
    ]);
    return fonts.map(
      (faces) => faces.length > 0 && faces.every((face) => face.status === "loaded"),
    );
  });
  expect(loaded).toEqual([true, true]);
  await page.goto("/map");
  await expect(page.getByText("Map: ready")).toBeVisible({ timeout: 15_000 });
  expect(findings.violations).toEqual([]);
  expect(findings.styles).toEqual([]);
});
