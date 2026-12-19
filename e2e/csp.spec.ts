import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";

import { contentSecurityPolicy } from "../csp.ts";
import { expect, test } from "./fixtures.ts";

const clean = { violations: [], styles: [], errors: [] };

async function close(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("serves the policy", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toBe(contentSecurityPolicy);
  expect(contentSecurityPolicy).not.toContain("unsafe-");
});

// cached responses keep their headers: without the hash a new policy would not reach them
test("the precache entry of the app carries the hash of the policy", async ({ request }) => {
  const worker = await (await request.get("/sw.js")).text();
  const hash = createHash("sha256").update(contentSecurityPolicy).digest("hex").slice(0, 8);
  expect(worker).toMatch(new RegExp(`url:"index\\.html",revision:"[^"]*-${hash}"`));
});

test("the detectors catch an injected style element", async ({ page, findings }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "body { color: red }";
    document.head.append(style);
  });
  await expect.poll(() => findings.styles).toHaveLength(1);
  await expect.poll(() => findings.violations.join()).toContain("style-src");
});

test("overlays stay within the policy", async ({ page, findings }) => {
  await page.goto("/");
  await expect(page.getByText("API: ok")).toBeVisible();

  await page.getByRole("button", { name: "Open drawer" }).click();
  await page.getByRole("textbox", { name: "Drawer input" }).focus();
  await expect(page.getByRole("textbox", { name: "Drawer input" })).toBeFocused();

  // dragging the handle up moves the drawer to the full snap point
  const drawer = page.getByRole("dialog", { name: "Drawer" });
  const top = async () => (await drawer.boundingBox())?.y ?? Number.POSITIVE_INFINITY;
  const height = page.viewportSize()?.height ?? 0;
  // the opening transition has to end before the box is usable
  await expect.poll(top).toBe(height / 2);
  const half = await drawer.boundingBox();
  if (!half) throw new Error("drawer has no box");
  await page.mouse.move(half.x + half.width / 2, half.y + 8);
  await page.mouse.down();
  await page.mouse.move(half.x + half.width / 2, 0, { steps: 10 });
  await page.mouse.up();
  await expect.poll(top).toBeLessThan(height / 4);
  await close(page);

  await page.getByRole("button", { name: "Open sheet" }).click();
  await expect(page.getByRole("dialog", { name: "Sheet" })).toBeVisible();
  await close(page);

  await page.getByRole("button", { name: "Open dialog" }).click();
  await expect(page.getByRole("dialog", { name: "Dialog" })).toBeVisible();
  await close(page);

  await page.getByRole("button", { name: "Show details" }).click();
  await expect(page.getByText("Collapsible content")).toBeVisible();

  await page.getByRole("tab", { name: "Second tab" }).click();
  await expect(page.getByText("Second panel")).toBeVisible();

  expect(findings).toEqual(clean);
});

test("the form validates, saves and undoes within the policy", async ({ page, findings }) => {
  await page.goto("/form");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("select a departure")).toBeVisible();
  await expect(page.getByText("enter the fuel in liters")).toBeVisible();

  await page.getByRole("combobox", { name: "Departure" }).fill("Bra");
  await page.getByRole("option", { name: "Bravo Field" }).click();
  await page.getByRole("combobox", { name: "Flight type" }).click();
  await page.getByRole("option", { name: "Cross country" }).click();
  await page.getByRole("textbox", { name: "Fuel (liters)" }).fill("80");
  await page.getByRole("button", { name: "Save" }).click();

  const saved = page.getByRole("region", { name: "Saved plans" });
  await expect(saved.getByText("Bravo Field, Cross country, 80 l")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(saved.getByText("None yet")).toBeVisible();
  await expect(page.getByText("Saved on this device")).toHaveCount(0);

  expect(findings).toEqual(clean);
});

test("the map renders within the policy", async ({ page, findings, baseURL }) => {
  const external: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== new URL(baseURL ?? "").origin)
      external.push(url.href);
  });
  await page.goto("/map");
  await expect(page.getByText("Map: ready")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Zoom in" }).click();

  expect(external).toEqual([]);
  expect(findings).toEqual(clean);
});
