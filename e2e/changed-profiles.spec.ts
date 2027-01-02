import type { ChangedProfile, FlightList } from "../src/api/types.gen.ts";
import {
  earliestStaleAt,
  expect,
  FLIGHTS_URL,
  makeStubFlightDetail,
  makeStubRun,
  makeStubStatus,
  STUB_FLIGHT_ID,
  STUB_MINIMA,
  summaryRating,
  test,
  upcomingEtd,
} from "./fixtures.ts";

const NEW_SNAPSHOT_ID = "00000000-0000-4000-8000-000000000802";
const HINT = "Your personal minima changed after this briefing.";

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

test("shows a GREEN as stale after the minima changed, until a refresh", async ({ page }) => {
  let flight = greenFlight();
  await page.route(FLIGHTS_URL, (route) => {
    const {
      latest_snapshot: snapshot,
      change_since_mark: _changes,
      description: _description,
      ...summary
    } = flight;
    return route.fulfill({
      json: {
        items: [
          {
            ...summary,
            latest_snapshot_id: snapshot.id,
            latest_snapshot_created_at: snapshot.created_at,
            overall: snapshot.overall,
            auto_direction: snapshot.auto_direction,
            oldest_input_at: snapshot.oldest_input_at,
            earliest_stale_at: earliestStaleAt(snapshot.findings),
            has_exceeds_red: false,
            checked_in_time: false,
          },
        ],
        has_more: false,
      } satisfies FlightList,
    });
  });
  await page.route("**/api/flights/*", (route) => route.fulfill({ json: flight }));
  await page.route("**/api/profiles/minima", (route) => {
    if (route.request().method() !== "PUT") {
      return route.fallback();
    }
    flight = { ...flight, changed_profiles: ["personal_minima"] as ChangedProfile[] };
    return route.fulfill({ json: { ...STUB_MINIMA, messages: [], diff_from_previous: [] } });
  });
  await page.route("**/api/flights/*/refresh", (route) => {
    flight = { ...flight, briefing_job: makeStubRun("queued"), briefing_sequence: 2 };
    return route.fulfill({ status: 202, json: { flight, already_running: false } });
  });
  await page.route("**/api/flights/*/briefing-status", (route) => {
    const job = { ...makeStubRun("succeeded"), id: flight.briefing_job?.id ?? "" };
    flight = {
      ...flight,
      briefing_job: job,
      briefing_sequence: 3,
      changed_profiles: [],
      latest_snapshot: { ...flight.latest_snapshot, id: NEW_SNAPSHOT_ID },
    };
    return route.fulfill({ json: makeStubStatus(job, NEW_SNAPSHOT_ID, false, 3) });
  });
  const navigation = page.getByRole("navigation", { name: "Primary navigation" });
  const row = page.getByRole("link", { name: new RegExp(flight.title) });
  const summary = summaryRating(page);

  await page.goto(`/flights/${STUB_FLIGHT_ID}`);
  await expect(summary).toContainText("● GREEN");

  await navigation.getByRole("link", { name: "Aircraft & Profiles" }).click();
  await page.getByRole("tab", { name: "Personal Minima" }).click();
  await page.getByLabel("Crosswind max (kt)").fill("9");
  await page.getByRole("button", { name: "Save minima revision" }).click();
  await navigation.getByRole("link", { name: "Flights" }).click();

  await expect(row).toContainText("was GREEN");
  await row.click();
  await expect(page.getByText(HINT)).toBeVisible();
  await expect(page.getByText("Refresh to rate it again.")).toBeVisible();
  await expect(summary).toContainText("was GREEN");
  await expect(page.getByText("● GREEN")).toHaveCount(0);

  await page.getByRole("button", { name: "Refresh", exact: true }).click();

  await expect(summary).toContainText("● GREEN", { timeout: 15_000 });
  await expect(page.getByText(HINT)).toHaveCount(0);
  expect(flight.briefing_sequence).toBe(3);
});
