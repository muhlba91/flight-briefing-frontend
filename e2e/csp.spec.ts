import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";

import { contentSecurityPolicy } from "../csp.ts";
import { expect, STUB_FLIGHT_ID, test } from "./fixtures.ts";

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

test("comboboxes, a form and a toast stay within the policy", async ({ page, findings }) => {
  await page.goto("/settings");
  await page.getByRole("combobox", { name: "Distance" }).click();
  await page.getByRole("option").first().click();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved")).toBeVisible();

  await page.goto("/quick-check");
  await page.getByRole("button", { name: "LZA1", exact: true }).click();
  await page.getByLabel("ETD (UTC)").fill("");
  await page.getByRole("button", { name: "Run quick check" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();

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

test("quick check and briefing view stay within the policy", async ({ page, findings }) => {
  await page.goto("/quick-check");
  await expect(page.getByRole("heading", { name: "Quick Check", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "LZA1", exact: true }).click();
  await expect(page.getByText("RWY 31L")).toBeVisible();

  await page.goto(`/flights/${STUB_FLIGHT_ID}`);
  await expect(page.getByRole("heading", { name: "Quick check: LZA1" })).toBeVisible();

  const trigger = page.getByRole("button", { name: "LZA1 Synthetic Alpha Airfield" });
  await trigger.click();
  await trigger.click();
  await page.getByRole("button", { name: "Raw & limits ›" }).first().click();
  await expect(page.getByText("Verbatim source text")).toBeVisible();
  await close(page);

  await page.getByRole("button", { name: "Delete Quick check: LZA1" }).click();
  await expect(page.getByRole("dialog", { name: "Delete Quick check: LZA1?" })).toBeVisible();
  await close(page);

  expect(findings).toEqual(clean);
});

test("the activity view stays within the policy", async ({ page, findings }) => {
  await page.goto("/activity");
  await page
    .getByRole("button", { name: /stations finished/ })
    .first()
    .click();
  await expect(page.getByRole("list", { name: "Weather stations" })).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).first().click();
  await expect(page.getByRole("dialog", { name: "Check the weather again?" })).toBeVisible();
  await close(page);

  expect(findings).toEqual(clean);
});

test("mobile briefing drawer stays within the policy", async ({ page, findings }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/flights/${STUB_FLIGHT_ID}`);
  await expect(page.getByRole("heading", { name: "Quick check: LZA1" })).toBeVisible();

  await page.getByRole("button", { name: "Raw & limits ›" }).first().click();
  await expect(page.locator('[data-slot="drawer-popup"]')).toBeVisible();
  await expect(page.getByText("Verbatim source text")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.locator('[data-slot="drawer-popup"]')).toHaveCount(0);

  expect(findings).toEqual(clean);
});

test("the About page stays within the policy", async ({ page, findings }) => {
  await page.route("**/api/about", (route) =>
    route.fulfill({ json: { operator_text: "Run for tests.\nContact: nobody@example.test" } }),
  );
  await page.goto("/about");
  await expect(page.getByRole("heading", { name: "Operator" })).toBeVisible();
  await page.getByRole("link", { name: "Privacy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy" })).toBeInViewport();

  expect(findings).toEqual(clean);
});
