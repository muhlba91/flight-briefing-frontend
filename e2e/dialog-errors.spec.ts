import type { Locator, Page } from "@playwright/test";

import { expect, STUB_FLIGHT_ID, test } from "./fixtures.ts";

// a phone with and without its keyboard, and a small one
const VIEWPORTS = [
  { width: 390, height: 360 },
  { width: 390, height: 450 },
  { width: 320, height: 568 },
  { width: 390, height: 844 },
];

function refuse(page: Page, url: string, status: number, json: object) {
  return page.route(url, (route) =>
    route.request().method() === "GET" ? route.fallback() : route.fulfill({ status, json }),
  );
}

const fieldRefusal = (field: string) => ({
  message: "validation failed",
  messages: [{ severity: "error", code: "x", field, message: "The server says why." }],
});

interface RefusedDialog {
  name: string;
  // opens the dialog and lets the server refuse it
  open: (page: Page) => Promise<unknown>;
  // the field which the refusal names
  field?: string;
  footerButton: string;
}

const DIALOGS: RefusedDialog[] = [
  {
    name: "edit flight",
    open: async (page) => {
      await refuse(page, "**/api/flights/*", 422, fieldRefusal("etd_utc"));
      await page.goto(`/flights/${STUB_FLIGHT_ID}`);
      await page.getByRole("button", { name: /^Edit / }).click();
      await page.getByRole("textbox", { name: "Name" }).fill("Evening hop");
      await page.getByRole("button", { name: /^Save/ }).click();
    },
    field: "Departure date (UTC)",
    footerButton: "Cancel",
  },
  {
    name: "aircraft type",
    open: async (page) => {
      await refuse(page, "**/api/aircraft/types/*", 422, fieldRefusal("fuel.usable_l"));
      await page.goto("/profiles");
      await page.getByRole("button", { name: "Edit PA-28-TST" }).click();
      await page.getByRole("button", { name: "Save aircraft type" }).click();
    },
    field: "Usable fuel (l)",
    footerButton: "Cancel",
  },
  {
    name: "registration",
    open: async (page) => {
      const field = "weight_and_balance.empty_mass_kg";
      await refuse(page, "**/api/aircraft/registrations/*", 422, fieldRefusal(field));
      await page.goto("/profiles");
      await page.getByRole("button", { name: "Edit OE-TST1" }).click();
      await page.getByRole("button", { name: "Save registration" }).click();
    },
    field: "Empty mass (kg)",
    footerButton: "Cancel",
  },
  {
    name: "confirm",
    open: async (page) => {
      const conflict = { message: "no", code: "revision_not_confirmable" };
      await refuse(page, "**/api/aircraft/**/confirm", 409, conflict);
      await page.goto("/profiles");
      await page.getByRole("button", { name: "Review" }).first().click();
      await page.getByRole("button", { name: "Confirm against POH" }).click();
    },
    footerButton: "Cancel",
  },
  {
    name: "import",
    open: async (page) => {
      await refuse(page, "**/api/imports", 200, {
        result: "rejected",
        kind: "aircraft_type",
        file_sha256: "0123456789abcdef",
        messages: fieldRefusal("mtow_kg").messages,
        diff_from_previous: [],
      });
      await page.goto("/profiles");
      await page.getByRole("button", { name: "Import YAML / JSON" }).click();
      await page.getByLabel("Document text").fill("format_version: 1");
      await page.getByRole("button", { name: "Validate and import" }).click();
    },
    footerButton: "Close",
  },
];

const height = async (locator: Locator) => (await locator.boundingBox())?.height ?? 0;

for (const viewport of VIEWPORTS) {
  for (const { name, open, field, footerButton } of DIALOGS) {
    const size = `${viewport.width}x${viewport.height}`;
    test(`keeps a refused ${name} dialog usable at ${size}`, async ({ page, expectedErrors }) => {
      expectedErrors.push(/status of (409|422)/, /failed to save the flight/);
      await page.setViewportSize(viewport);

      await open(page);

      const dialog = page.getByRole("dialog");
      // enough of the refusal to read it, and of the body for a field
      await expect.poll(() => height(dialog.getByRole("alert"))).toBeGreaterThanOrEqual(60);
      const body = dialog.locator('[data-slot="dialog-body"]');
      await expect.poll(() => height(body)).toBeGreaterThanOrEqual(96);
      if (field) {
        await expect(dialog.getByLabel(field, { exact: true })).toBeFocused();
        await expect(dialog.getByLabel(field, { exact: true })).toBeInViewport({ ratio: 0.9 });
      }
      if (viewport.height > 600) {
        // header, refusal and footer stay where they are while the body scrolls
        expect(await dialog.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0);
      }
      // by the wheel, as a user cannot scroll what only hides its overflow
      await dialog.locator('[data-slot="dialog-header"]').hover();
      await page.mouse.wheel(0, 2000);
      const button = dialog.locator('[data-slot="dialog-footer"]').getByText(footerButton);
      await expect(button).toBeInViewport({ ratio: 1 });
    });
  }
}

test("shows a rejected import from its top", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const [message] = fieldRefusal("mtow_kg").messages;
  await refuse(page, "**/api/imports", 200, {
    result: "rejected",
    kind: "aircraft_type",
    file_sha256: "0123456789abcdef",
    messages: Array.from({ length: 12 }, () => message),
    diff_from_previous: [],
  });
  await page.goto("/profiles");
  await page.getByRole("button", { name: "Import YAML / JSON" }).click();
  await page.getByLabel("Document text").fill("format_version: 1");
  await page.getByRole("button", { name: "Validate and import" }).click();

  await page.getByRole("button", { name: "Show the errors" }).click();

  const body = page.getByRole("dialog").locator('[data-slot="dialog-body"]');
  const top = async (locator: Locator) => (await locator.boundingBox())?.y ?? 0;
  const outcome = page.locator(":focus");
  await expect(outcome).toContainText("sha256: 0123456789ab");
  await expect.poll(async () => Math.abs((await top(outcome)) - (await top(body)))).toBeLessThan(2);
});
