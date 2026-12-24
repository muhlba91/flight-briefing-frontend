import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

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

test("a save made offline says so and is not sent later", async ({ page, context, findings }) => {
  let saves = 0;
  page.on("request", (request) => {
    if (request.method() === "PATCH") saves += 1;
  });
  await page.goto("/settings");
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(save).toBeVisible();

  await context.setOffline(true);
  await save.click();
  await expect(page.getByRole("alert")).toContainText(
    "The app is offline, so nothing was changed.",
  );

  const reread = page.waitForResponse("**/api/me");
  await context.setOffline(false);
  await reread;
  expect(saves).toBe(0);
  expect(findings.violations).toEqual([]);
});

test("an answer whose body stalls ends at the 30 s limit", async ({ page }) => {
  // the headers and a part of the body, which never ends
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.write('{"theme":');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    let reads = 0;
    await page.route("**/api/settings", (route) => {
      reads += 1;
      return reads === 1
        ? route.continue({ url: `http://127.0.0.1:${port}/api/settings` })
        : route.fallback();
    });
    await page.clock.install();

    const headers = page.waitForResponse("**/api/settings");
    await page.goto("/settings");
    await headers;
    await expect(page.getByText("Loading settings...")).toBeVisible();
    await page.clock.runFor(32_000);

    await expect(page.getByRole("button", { name: "Save settings" })).toBeVisible();
    expect(reads).toBe(2);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
