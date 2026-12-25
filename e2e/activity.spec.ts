import type { Page } from "@playwright/test";

import { expect, STUB_ME, STUB_SETTINGS, test } from "./fixtures.ts";

const PHONE = { width: 375, height: 812 };
const NARROW = { width: 320, height: 700 };
const DESKTOP = { width: 1240, height: 900 };

async function useLocalTime(page: Page) {
  await page.route("**/api/me", (route) =>
    route.fulfill({
      json: { ...STUB_ME, settings: { ...STUB_SETTINGS, time_display: "local" } },
    }),
  );
}

// what sticks out of the window, also where a parent cuts it off without a scroll bar
function overflowing(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const parts = document.querySelectorAll("main li p, main li button, main li a, main li span");
    return {
      page: document.documentElement.scrollWidth - width,
      parts: [...parts]
        .filter((part) => !part.closest(".truncate"))
        .filter((part) => part.getBoundingClientRect().right > width)
        .map((part) => part.textContent),
    };
  });
}

for (const [name, viewport] of [
  ["phone", PHONE],
  ["desktop", DESKTOP],
] as const) {
  test(`lists the runs and retries one on a ${name}`, async ({ page, findings }) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/flights/*/refresh", (route) =>
      route.fulfill({
        status: 503,
        headers: { "Retry-After": "30" },
        json: { message: "full", code: "briefing_queue_full" },
      }),
    );
    await page.goto("/");
    await page.getByRole("link", { name: "Activity" }).click();

    const list = page.getByRole("list", { name: "Recent checks" });
    await expect(list.getByRole("link")).toHaveCount(6);
    await expect(list.getByRole("button", { name: "Cancel" })).toHaveCount(2);
    await expect(list.getByRole("button", { name: "Retry" })).toHaveCount(3);
    for (const control of await list.getByRole("button").all()) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await list.getByRole("button", { name: "Retry" }).first().click();
    await page.getByRole("button", { name: "Start check" }).click();
    await expect(
      page.getByText(
        "The briefing queue is full, so the refresh was not started. Try again in 30 s.",
      ),
    ).toBeVisible();
    await expect(page.locator("[data-rating]")).toHaveCount(0);
    // the refused request is the only error: the browser logs its status and the app the refusal
    expect(findings.errors).toEqual([
      expect.stringContaining("503"),
      expect.stringContaining("failed to refresh the flight briefing:"),
    ]);
    expect(findings.violations).toEqual([]);
    expect(findings.styles).toEqual([]);
  });
}

test("puts Details next to the count on a desktop", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/activity");
  const trigger = page.getByRole("button", { name: /stations finished/ }).first();
  const count = await trigger.locator("span").first().boundingBox();
  const details = await trigger.getByText("Details").boundingBox();

  expect((details?.x ?? 0) - ((count?.x ?? 0) + (count?.width ?? 0))).toBeLessThan(24);
});

test("fits a narrow phone with local time, dates and durations", async ({ page, findings }) => {
  await page.setViewportSize(NARROW);
  await useLocalTime(page);
  await page.goto("/activity");

  await expect(page.getByText(/27 Sep 1230Z\s\(1430\sLT\) · 1\sh\s5\smin/)).toBeVisible();
  await page
    .getByRole("button", { name: /stations finished/ })
    .first()
    .click();
  expect(await overflowing(page)).toEqual({ page: 0, parts: [] });
  await page.getByRole("button", { name: "Retry" }).first().click();
  const dialog = await page.getByRole("dialog").boundingBox();
  expect((dialog?.x ?? 0) + (dialog?.width ?? 0)).toBeLessThanOrEqual(NARROW.width);
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});
