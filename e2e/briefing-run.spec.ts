import type { Page } from "@playwright/test";

import {
  expect,
  makeStubFlightDetail,
  makeStubRun,
  makeStubStatus,
  STUB_FLIGHT_ID,
  summaryRating,
  test,
  upcomingEtd,
} from "./fixtures.ts";

const FLIGHT_URL = `/flights/${STUB_FLIGHT_ID}`;
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000801";

// fetched a minute ago by the clock of the test run, so that GREEN is current
function greenFlight() {
  const flight = makeStubFlightDetail({ rating: "green", staleAt: "2099-01-01T00:00:00Z" });
  const fetchedAt = new Date(Date.now() - 60_000).toISOString();
  return {
    ...flight,
    etd_utc: upcomingEtd(),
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

test("keeps GREEN and notes a failed refresh, also after a reload", async ({ page, findings }) => {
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
    const status = makeStubStatus(job, SNAPSHOT_ID, true, 3);
    const { refresh_failed, refresh_failure } = status;
    flight = {
      ...flight,
      briefing_job: job,
      refresh_failed,
      refresh_failure,
      briefing_sequence: 3,
    };
    return route.fulfill({ json: status });
  });
  await page.goto(FLIGHT_URL);
  await expect(summaryRating(page)).toContainText("● GREEN");

  await page.getByRole("button", { name: "Refresh", exact: true }).click();

  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  isFinished = true;
  const note = page.getByText(/Refresh failed at .* The weather service could not be reached\./);
  await expect(note).toBeVisible();
  await expect(summaryRating(page)).toContainText("● GREEN");

  await page.reload();
  await expect(note).toBeVisible();
  await expect(summaryRating(page)).toContainText("● GREEN");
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

// a run which was queued this long ago and ends 6 min after that
function queuedRun(secondsAgo: number) {
  const enqueued = Date.now() - secondsAgo * 1000;
  return {
    ...makeStubRun("running"),
    enqueued_at: new Date(enqueued).toISOString(),
    expires_at: new Date(enqueued + 360_000).toISOString(),
  };
}

async function stubRun(page: Page, job: ReturnType<typeof makeStubRun>) {
  await page.route("**/api/flights/*", (route) =>
    route.fulfill({ json: { ...greenFlight(), briefing_job: job } }),
  );
  await page.route("**/api/flights/*/briefing-status", (route) =>
    route.fulfill({ json: makeStubStatus(job, SNAPSHOT_ID) }),
  );
}

test("says that a run takes longer and links to the activity", async ({ page, findings }) => {
  await stubRun(page, queuedRun(70));

  await page.goto(FLIGHT_URL);

  await expect(page.getByRole("status").getByText("Taking longer than expected")).toBeVisible();
  await expect(page.getByText("You can leave this page; the check continues.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeEnabled();
  await expect(summaryRating(page)).toContainText("● GREEN");
  await page.getByRole("link", { name: "Open Activity" }).click();
  await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});

test("says that a first check takes longer", async ({ page, findings }) => {
  const job = queuedRun(70);
  await stubFirstCheck(page, job);
  await page.route("**/api/flights/*/briefing-status", (route) =>
    route.fulfill({ json: makeStubStatus(job, null) }),
  );

  await page.goto(FLIGHT_URL);

  await expect(page.getByRole("status").getByText("Taking longer than expected")).toBeVisible();
  await expect(page.getByText(/You can leave this page; the check continues\./)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Activity" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeEnabled();
  await expect(page.locator("[data-rating]")).toHaveCount(0);
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});

test("says that the result of a silent run is unknown", async ({ page, findings }) => {
  await page.clock.install();
  await stubRun(page, queuedRun(0));
  // the status never answers
  await page.route("**/api/flights/*/briefing-status", () => {});
  await page.goto(FLIGHT_URL);
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();

  // each request ends at its 30 s limit, so the app has been asking all along
  await page.clock.runFor(121_000);

  await expect(page.getByRole("status").getByText("Result unknown")).toBeVisible();
  await expect(page.getByText(/has not confirmed the refresh for 2 minutes\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Check status" })).toBeEnabled();
  await expect(page.getByRole("link", { name: "Open Activity" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Briefing summary" })).toContainText(
    "PURPLE · stale",
  );
  await expect(page.getByText("● GREEN")).toHaveCount(0);
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});

test("says that the result of a run past its end is unknown", async ({ page, findings }) => {
  const job = queuedRun(420);
  await stubRun(page, job);

  await page.goto(FLIGHT_URL);

  await expect(page.getByRole("status").getByText("Result unknown")).toBeVisible();
  await expect(
    page.getByText(
      "The refresh should have ended by now, but the server has not reported a result.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Activity" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Briefing summary" })).toContainText(
    "PURPLE · stale",
  );
  await expect(page.getByText("● GREEN")).toHaveCount(0);

  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/flights/*/briefing-status", async (route) => {
    await held;
    await route.fulfill({ json: makeStubStatus(job, SNAPSHOT_ID) });
  });
  await page.getByRole("button", { name: "Check status" }).click();
  await expect(page.getByRole("button", { name: "Checking..." })).toBeVisible();
  answer();
  await expect(
    page.getByText(
      "The server still reports the refresh as running. You can cancel it and refresh again.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Check status" })).toBeEnabled();
  expect(findings).toEqual({ violations: [], styles: [], errors: [] });
});
