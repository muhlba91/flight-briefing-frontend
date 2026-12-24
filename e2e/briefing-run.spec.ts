import type { Page } from "@playwright/test";

import {
  expect,
  makeStubFlightDetail,
  makeStubRun,
  makeStubStatus,
  STUB_FLIGHT_ID,
  test,
} from "./fixtures.ts";

const FLIGHT_URL = `/flights/${STUB_FLIGHT_ID}`;
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000801";

// fetched a minute ago by the clock of the test run, so that GREEN is current
function greenFlight() {
  const flight = makeStubFlightDetail({ rating: "green", staleAt: "2099-01-01T00:00:00Z" });
  const fetchedAt = new Date(Date.now() - 60_000).toISOString();
  return {
    ...flight,
    latest_snapshot: {
      ...flight.latest_snapshot,
      created_at: fetchedAt,
      oldest_input_at: fetchedAt,
      inputs: flight.latest_snapshot.inputs.map((input) => ({ ...input, fetched_at: fetchedAt })),
    },
  };
}

// a flight whose check has not produced a briefing
async function stubFirstCheck(page: Page, job: ReturnType<typeof makeStubRun>) {
  await page.route("**/api/flights/*", (route) =>
    route.fulfill({ json: { ...greenFlight(), latest_snapshot: undefined, briefing_job: job } }),
  );
}

test("creates a quick check and follows its progress to a result", async ({ page, findings }) => {
  let isFinished = false;
  const running = makeStubRun("running", [
    { icao: "LZA1", status: "done" },
    { icao: "LZA2", status: "partial" },
  ]);
  await page.route("**/api/flights/*/briefing-status", (route) =>
    isFinished
      ? route.fallback()
      : route.fulfill({ json: makeStubStatus(running, null, false, 2) }),
  );
  await page.goto("/quick-check");
  await page.getByRole("button", { name: "LZA1", exact: true }).click();
  await page.getByRole("button", { name: "Run quick check" }).click();

  await expect(page).toHaveURL(/\/flights\/00000000-0000-4000-8000-/);
  await expect(page.getByText("Checking weather")).toBeVisible();
  await expect(page.locator("[data-rating]")).toHaveCount(0);
  await page.getByRole("button", { name: /stations finished/ }).click();
  await expect(page.getByRole("list", { name: "Weather stations" })).toContainText("LZA2Partial");

  isFinished = true;
  await expect(page.getByRole("region", { name: "Briefing summary" })).toBeVisible({
    timeout: 15_000,
  });
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});

test("cancels a first check", async ({ page, findings }) => {
  const running = makeStubRun("running");
  await stubFirstCheck(page, running);
  await page.route("**/api/flights/*/briefing-status", (route) =>
    route.fulfill({ json: makeStubStatus(running, null) }),
  );
  await page.route("**/api/flights/*/briefing-jobs/*/cancel", (route) =>
    route.fulfill({
      json: makeStubStatus({ ...makeStubRun("canceled"), id: running.id }, null, false, 2),
    }),
  );
  await page.goto(FLIGHT_URL);

  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(page.getByText("Check canceled")).toBeVisible();
  await expect(page.getByRole("button", { name: "Check weather" })).toBeVisible();
  await expect(page.locator("[data-rating]")).toHaveCount(0);
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});

test("degrades a failed refresh, also after a reload", async ({ page, findings }) => {
  let flight = greenFlight();
  let isFinished = false;
  await page.route("**/api/flights/*", (route) => route.fulfill({ json: flight }));
  await page.route("**/api/flights/*/refresh", (route) => {
    flight = { ...flight, briefing_job: makeStubRun("queued"), briefing_sequence: 2 };
    return route.fulfill({ status: 202, json: { flight, already_running: false } });
  });
  await page.route("**/api/flights/*/briefing-status", (route) => {
    const id = flight.briefing_job?.id ?? "";
    if (!isFinished) {
      return route.fulfill({
        json: makeStubStatus({ ...makeStubRun("running"), id }, SNAPSHOT_ID, false, 2),
      });
    }
    const job = { ...makeStubRun("failed"), id };
    flight = { ...flight, briefing_job: job, refresh_failed: true, briefing_sequence: 3 };
    return route.fulfill({ json: makeStubStatus(job, SNAPSHOT_ID, true, 3) });
  });
  await page.goto(FLIGHT_URL);
  await expect(page.getByText("● GREEN").first()).toBeVisible();

  await page.getByRole("button", { name: "Refresh", exact: true }).click();

  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  isFinished = true;
  await expect(page.getByText(/Could not refresh the briefing\. Showing/)).toBeVisible();
  await expect(page.getByText("● GREEN")).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByText("● GREEN")).toHaveCount(0);
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});

test("shows the run of a listed flight and its failure", async ({ page, findings }) => {
  let job = makeStubRun("running");
  let isFinished = false;
  await page.route("**/api/flights", (route) => {
    const { latest_snapshot: _, change_since_mark: __, ...flight } = greenFlight();
    return route.fulfill({
      json: {
        items: [{ ...flight, briefing_job: job, latest_snapshot_id: null, has_exceeds_red: false }],
      },
    });
  });
  await page.route("**/api/flights/*/briefing-status", (route) => {
    if (!isFinished) {
      return route.fulfill({ json: makeStubStatus(job, null) });
    }
    job = { ...makeStubRun("failed"), id: job.id };
    return route.fulfill({ json: makeStubStatus(job, null, false, 2) });
  });
  await page.goto("/");

  await expect(page.getByText("Checking", { exact: true })).toBeVisible();
  isFinished = true;
  await expect(page.getByText("Could not check")).toBeVisible();
  await expect(page.locator("[data-rating]")).toHaveCount(0);
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});
