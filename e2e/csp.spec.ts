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

test("overlays and tabs stay within the policy", async ({ page, findings }) => {
  await page.goto("/profiles");
  await expect(page.getByRole("heading", { name: "Aircraft & Profiles" })).toBeVisible();

  await page.getByRole("button", { name: "Import YAML / JSON" }).click();
  await expect(page.getByRole("dialog", { name: "Import Profile YAML / JSON" })).toBeVisible();
  await close(page);

  await page.getByRole("button", { name: "Review" }).first().click();
  await expect(page.getByRole("dialog", { name: /Review & confirm OE-TST1/i })).toBeVisible();
  await close(page);

  await page.getByRole("tab", { name: "Personal Minima" }).click();
  await expect(page.getByLabel("Ceiling minimum (ft AAL)")).toBeVisible();

  await page.getByRole("tab", { name: "Pilot Profile" }).click();
  await expect(page.getByLabel("Home base (ICAO)")).toBeVisible();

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
