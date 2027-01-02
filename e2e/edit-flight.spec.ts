import {
  expect,
  makeStubActivity,
  makeStubFlightDetail,
  STUB_FLIGHT_ID,
  test,
  upcomingEtd,
} from "./fixtures.ts";
import { overflow } from "./layout.ts";

const PHONE = { width: 375, height: 812 };
const NAME = "Christmas flight to the synthetic alpha airfield";

test("shows a new name on the page, the list and the activity view", async ({ page }) => {
  // the stubbed runs belong to other flights
  const [run] = makeStubActivity().slice(-1);
  let title = "Quick check: LZA1";
  await page.route("**/api/briefing-jobs**", (route) =>
    route.fulfill({
      json: { items: [{ ...run, flight: { ...run?.flight, id: STUB_FLIGHT_ID, title } }] },
    }),
  );
  await page.goto("/activity");
  await expect(page.getByRole("link", { name: /Quick check: LZA1/ })).toBeVisible();
  await page.getByRole("link", { name: /Quick check: LZA1/ }).click();

  await page.getByRole("button", { name: /^Edit / }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Evening hop");
  await page.getByRole("textbox", { name: "Description (optional)" }).fill("Fuel first\nthen go");
  title = "Evening hop";
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Evening hop" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your description" })).toContainText("Fuel first");
  const navigation = page.getByRole("navigation", { name: "Primary navigation" });
  await navigation.getByRole("link", { name: "Flights" }).click();
  await expect(page.getByRole("link", { name: /Evening hop/ })).toBeVisible();
  await navigation.getByRole("link", { name: "Activity" }).click();
  await expect(page.getByRole("link", { name: /Evening hop/ })).toBeVisible();
});

test("drops the draft when it is opened again while closing", async ({ page }) => {
  await page.goto(`/flights/${STUB_FLIGHT_ID}`);
  const edit = page.getByRole("button", { name: /^Edit / });
  await edit.click();
  const name = page.getByRole("textbox", { name: "Name" });
  const stored = await name.inputValue();
  await name.fill("Dropped draft");

  const wasStillShown = await page.evaluate(async () => {
    const find = (label: RegExp) =>
      [...document.querySelectorAll("button")].find((button) =>
        label.test(button.getAttribute("aria-label") ?? button.textContent ?? ""),
      );
    find(/^Cancel$/)?.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const isShown = document.querySelector('[data-slot="dialog-content"]') !== null;
    find(/^Edit /)?.click();
    return isShown;
  });

  expect(wasStillShown).toBe(true);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(name).toHaveValue(stored);
});

for (const [name, direction, hasExceedsRed] of [
  ["PURPLE · incomplete", { rating: "purple", sub_type: "incomplete" }, false],
  ["the exceeds-red mark", { rating: "purple", sub_type: "judgement" }, true],
] as const) {
  test(`fits the header of a phone next to ${name}`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    const flight = makeStubFlightDetail({ staleAt: "2099-01-01T00:00:00Z" });
    const fetchedAt = new Date(Date.now() - 60_000).toISOString();
    const snapshot = flight.latest_snapshot;
    await page.route("**/api/flights/*", (route) =>
      route.fulfill({
        json: {
          ...flight,
          title: NAME,
          etd_utc: upcomingEtd(),
          description: "Fuel first\nthen go",
          latest_snapshot: {
            ...snapshot,
            created_at: fetchedAt,
            oldest_input_at: fetchedAt,
            auto_direction: direction,
            inputs: snapshot.inputs.map((input) => ({ ...input, fetched_at: fetchedAt })),
            findings: snapshot.findings.map((finding) =>
              "check_code" in finding && finding.check_code === "crosswind"
                ? { ...finding, exceeds_red: hasExceedsRed }
                : finding,
            ),
          },
        },
      }),
    );
    await page.goto(`/flights/${STUB_FLIGHT_ID}`);

    const header = page
      .locator("header")
      .filter({ has: page.getByRole("heading", { name: NAME }) });
    const chip = header.locator('[data-slot="rating-chip"], [data-slot="direction-chip"]');
    await expect(chip).toBeVisible();
    const chipBox = await chip.boundingBox();
    const boxes = [];
    for (const label of [/^Refresh$/, /^Edit /, /^Delete /]) {
      const box = await header.getByRole("button", { name: label }).boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(PHONE.width);
      boxes.push(box);
    }
    expect(new Set(boxes.map((box) => box?.y)).size).toBe(1);
    expect((chipBox?.x ?? 0) + (chipBox?.width ?? PHONE.width)).toBeLessThanOrEqual(
      boxes[0]?.x ?? 0,
    );
    expect(await overflow(page)).toBe(0);

    await header.getByRole("button", { name: /^Edit / }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    // measured once the dialog has stopped growing in
    await expect
      .poll(async () => {
        const close = page.getByRole("dialog").getByRole("button", { name: "Close" });
        const box = await close.boundingBox();
        return Math.min(box?.width ?? 0, box?.height ?? 0);
      })
      .toBeGreaterThanOrEqual(44);
  });
}
