import type { Page } from "@playwright/test";

import { makeRouteFlight, makeRouteSnapshot, ROUTE_FLIGHT_ID } from "../src/test/route.ts";
import {
  expect,
  type Findings,
  makeStubFlightDetail,
  makeStubRun,
  STUB_FLIGHT_ID,
  test,
} from "./fixtures.ts";
import { cutTexts, overflow } from "./layout.ts";

const CHANGED = "The flight was changed, so the previous briefing no longer applies.";
const clean = { violations: [], styles: [], errors: [] };
const NO_BRIEFING = "There is no briefing for the changed flight yet.";
const PHONE = { width: 375, height: 812 };
// of a test which lets the server refuse, which the browser logs
function expectOnlyRefusals(findings: Findings) {
  expect(findings.violations).toEqual([]);
  expect(findings.styles).toEqual([]);
  const other = /50[023]|401|ERR_INTERNET_DISCONNECTED|failed to (save|load)|Failed to load/i;
  expect(findings.errors.filter((text) => !other.test(text))).toEqual([]);
}

// the tests share nothing, and so the file takes no longer than its longest one
test.describe.configure({ mode: "parallel" });

const VIEWPORTS = [
  { name: "phone", viewport: PHONE },
  { name: "desktop", viewport: { width: 1280, height: 900 } },
];

type Flight = ReturnType<typeof makeRouteFlight> | ReturnType<typeof makeStubFlightDetail>;

const FLIGHTS = [
  { kind: "route", id: ROUTE_FLIGHT_ID, make: (): Flight => makeRouteFlight() },
  {
    kind: "quick check",
    id: STUB_FLIGHT_ID,
    make: (): Flight => makeStubFlightDetail({ staleAt: "2099-01-01T00:00:00Z" }),
  },
];

const editJob = (state: "running" | "failed" | "succeeded" | "canceled") => ({
  ...makeStubRun(state, [{ icao: "LZA1", status: state === "running" ? "pending" : "done" }]),
  trigger: "edit" as const,
  // the clock of the page stands still
  enqueued_at: "2026-12-26T09:15:00Z",
  expires_at: "2026-12-26T09:21:00Z",
});

function changedFlight(old: Flight, state: "running" | "failed" | "canceled"): Flight {
  return {
    ...old,
    etd_utc: "2026-12-26T13:00:00Z",
    latest_snapshot: undefined,
    briefing_sequence: 2,
    version_floor: 1,
    briefing_job: editJob(state),
  } as unknown as Flight;
}

// serves the flight, and its status and saves from what the test sets
async function serve(page: Page, id: string, flight: Flight, save: (server: Server) => unknown) {
  const server: Server = { flight, listed: flight, patches: [], isUnreadable: false };
  await page.clock.setFixedTime(new Date("2026-12-26T09:15:00Z"));
  await page.route(`**/api/flights/${id}`, async (route) => {
    if (route.request().method() === "PATCH") {
      server.patches.push(route.request().postDataJSON());
      await save(server);
      if (server.refusal) {
        await route.fulfill(server.refusal);
        return;
      }
    }
    if (server.isUnreadable && route.request().method() === "GET") {
      await route.fulfill({ status: 500, json: { message: "no" } });
      return;
    }
    await route.fulfill({ json: server.flight });
  });
  await page.route(`**/api/flights/${id}/briefing-status`, (route) =>
    route.fulfill({
      json: {
        flight_id: id,
        latest_snapshot_id: server.flight.latest_snapshot?.id ?? null,
        refreshing: false,
        refresh_failed: false,
        refresh_failure: null,
        briefing_sequence: server.flight.briefing_sequence,
        version_floor: server.flight.version_floor,
        briefing_job: server.flight.briefing_job,
      },
    }),
  );
  return server;
}

interface Server {
  flight: Flight;
  // the flight as the activity list shows it
  listed: Flight;
  patches: unknown[];
  isUnreadable: boolean;
  refusal?: { status: number; headers?: Record<string, string>; json: unknown };
}

async function openDialog(page: Page, id: string) {
  await page.goto(`/flights/${id}`);
  await page.getByRole("button", { name: /^Edit / }).click();
  const dialog = page.getByRole("dialog", { name: "Edit flight" });
  await expect(dialog.getByRole("combobox", { name: "Aircraft" })).toBeEnabled();
  return dialog;
}

async function expectUsableDialog(page: Page) {
  const dialog = page.getByRole("dialog");
  for (const control of await dialog
    .getByRole("combobox")
    .or(dialog.getByRole("button", { name: /^(Cancel|Save|Save and brief|Today|Tomorrow)$/ }))
    .all()) {
    await control.scrollIntoViewIfNeeded();
    expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(control).toBeInViewport();
  }
  expect(await overflow(page)).toBe(0);
  expect(await cutTexts(page, '[data-slot="dialog-content"]')).toEqual([]);
}

for (const { name, viewport } of VIEWPORTS) {
  for (const { kind, id, make } of FLIGHTS) {
    test(`changes a ${kind} on the ${name} up to the new briefing`, async ({ page, findings }) => {
      await page.setViewportSize(viewport);
      const old = make();
      const server = await serve(page, id, old, (current) => {
        current.flight = changedFlight(old, "running");
      });
      const dialog = await openDialog(page, id);
      await dialog.getByLabel("ETD (UTC)").fill("13:00");
      await expect(dialog).toContainText("starts a new briefing");
      await expectUsableDialog(page);

      await dialog.getByRole("button", { name: "Save and brief" }).click();

      await expect(dialog).toHaveCount(0);
      await expect(page.getByText(CHANGED)).toBeVisible();
      await expect(page.getByText("ETD 1300Z", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
      await expect(page.getByRole("button", { name: /station/ })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await expect(page.getByRole("region", { name: "Briefing summary" })).toHaveCount(0);
      expect(await overflow(page)).toBe(0);
      expect(server.patches).toEqual([{ etd_utc: "2026-12-26T13:00:00.000Z" }]);

      const snapshot = "latest_snapshot" in old ? old.latest_snapshot : undefined;
      server.flight = {
        ...changedFlight(old, "running"),
        briefing_job: editJob("succeeded"),
        briefing_sequence: 3,
        latest_snapshot: {
          ...(snapshot ?? makeRouteSnapshot()),
          id: "00000000-0000-4000-8000-000000000802",
        },
      } as unknown as Flight;
      await page.clock.runFor(10_000);
      await expect(page.getByRole("region", { name: "Briefing summary" })).toBeVisible();
      expect(findings).toEqual(clean);
    });
  }
}

for (const { kind, id, make } of FLIGHTS) {
  test(`says what a failed and a canceled change run of a ${kind} mean`, async ({
    page,
    findings,
  }) => {
    await page.setViewportSize(PHONE);
    const old = make();
    const server = await serve(page, id, changedFlight(old, "failed"), () => {});
    await page.goto(`/flights/${id}`);

    await expect(page.getByText("Could not check the weather")).toBeVisible();
    await expect(page.getByText(NO_BRIEFING)).toBeVisible();
    const retry = page.getByRole("button", { name: "Try again" });
    expect((await retry.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await overflow(page)).toBe(0);

    server.flight = changedFlight(old, "canceled");
    await page.reload();
    await expect(page.getByText("Check canceled")).toBeVisible();
    await expect(page.getByText(NO_BRIEFING)).toBeVisible();
    await expect(retry).toBeEnabled();
    expect(findings).toEqual(clean);
  });

  test(`keeps the entries while the queue is full for a ${kind}`, async ({ page, findings }) => {
    await page.setViewportSize(PHONE);
    await serve(page, id, make(), (current) => {
      current.refusal = {
        status: 503,
        headers: { "Retry-After": "30" },
        json: { message: "queue is full", code: "briefing_queue_full" },
      };
    });
    const dialog = await openDialog(page, id);
    await dialog.getByLabel("ETD (UTC)").fill("13:00");
    await dialog.getByRole("button", { name: "Save and brief" }).click();

    await expect(dialog.getByRole("alert")).toContainText(
      "The briefing queue is full, so the flight was not changed. Try again in 30 s.",
    );
    await expect(dialog.getByLabel("ETD (UTC)")).toHaveValue("13:00");
    await expectUsableDialog(page);
    expectOnlyRefusals(findings);
  });
}

const alternate = { icao: "LZC3", name: "Charlie", lat: 48.5, lon: 17.5, reference_data: false };

const VIEWS = [
  {
    kind: "route",
    id: ROUTE_FLIGHT_ID,
    list: "/",
    nav: "Flights",
    green: (): Flight => makeRouteFlight(),
    named: (): Flight => {
      const flight = makeRouteFlight();
      return { ...flight, route: flight.route && { ...flight.route, alternate } };
    },
  },
  {
    kind: "quick check",
    id: STUB_FLIGHT_ID,
    list: "/quick-check",
    nav: "Quick Check",
    green: (): Flight => makeStubFlightDetail({ rating: "green", staleAt: "2099-01-01T00:00:00Z" }),
    named: (): Flight => makeStubFlightDetail({ staleAt: "2099-01-01T00:00:00Z" }),
  },
];

for (const { kind, id, list, nav, green, named } of VIEWS) {
  test(`says why a save of a ${kind} is not possible or not sure`, async ({
    page,
    context,
    findings,
  }) => {
    const server = await serve(page, id, green(), () => {});
    const greens = page.locator('[data-rating="green"]');
    const dialog = await openDialog(page, id);
    await dialog.getByLabel("ETD (UTC)").fill("13:00");
    const save = dialog.getByRole("button", { name: "Save and brief" });
    await expect(greens).not.toHaveCount(0);

    await context.setOffline(true);
    await expect(dialog.getByText("Reconnect to save.")).toBeVisible();
    await expect(save).toBeDisabled();
    await context.setOffline(false);

    // the answer is lost, and the flight cannot be read afterwards
    server.refusal = { status: 502, json: { message: "bad gateway" } };
    server.isUnreadable = true;
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("may have been saved");
    await expect(greens).toHaveCount(0);

    server.refusal = { status: 401, json: { message: "unauthorized" } };
    await save.click();
    await expect(dialog.getByText("Sign in again to save.")).toBeVisible();
    await expect(dialog.getByRole("alert")).toContainText("nothing was saved");
    await expect(save).toBeDisabled();
    expect(server.patches).toHaveLength(2);
    expectOnlyRefusals(findings);
  });

  test(`shows the new name of a ${kind}, and a change elsewhere without the old rating`, async ({
    page,
    findings,
  }) => {
    const server = await serve(page, id, named(), (current) => {
      current.flight = { ...current.flight, title: "Evening hop" };
    });
    await page.route("**/api/flights", (request) => {
      if (server.isUnreadable) {
        return request.fulfill({ status: 500, json: { message: "no" } });
      }
      const { latest_snapshot: snapshot, ...flight } = server.flight;
      return request.fulfill({
        json: {
          has_more: false,
          items: [
            {
              ...flight,
              latest_snapshot_id: snapshot?.id,
              auto_direction: snapshot?.auto_direction,
            },
          ],
        },
      });
    });
    await page.route("**/api/briefing-jobs**", (request) =>
      request.fulfill({
        json: {
          items: [
            { flight: server.listed, job: editJob("running"), attempt: 1, retain_until: null },
          ],
        },
      }),
    );
    await page.goto(list);
    const row = page.getByRole("main").getByRole("link").filter({ hasText: "1000Z" });
    await expect(row.locator("[data-rating]")).not.toHaveCount(0);
    await row.click();
    await page.getByRole("button", { name: /^Edit / }).click();
    const dialog = page.getByRole("dialog", { name: "Edit flight" });
    if (kind === "route") {
      await expect(dialog).toContainText("There is no aerodrome data for this alternate.");
    }
    await dialog.getByLabel("Name").fill("Evening hop");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // from here on only the activity list tells of the change
    server.listed = { ...server.flight, version_floor: 1 };
    server.isUnreadable = true;
    await page.getByRole("link", { name: "Activity" }).click();
    const run = page.getByRole("listitem").filter({ hasText: "Evening hop" });
    await expect(run).toContainText("Flight changed");
    await page.getByRole("link", { name: nav }).first().click();

    const changedRow = page.getByRole("link", { name: /Evening hop/ });
    await expect(changedRow).toContainText("Checking");
    await expect(changedRow.locator("[data-rating]")).toHaveCount(0);
    await changedRow.click();
    await expect(page.getByText(CHANGED)).toBeVisible();
    await expect(page.locator("[data-rating]")).toHaveCount(0);
    expectOnlyRefusals(findings);
  });
}

// the aircraft and alternate changes of each kind in one page, so that the file stays as fast
test("changes the aircraft, and changes and removes the alternate of a route", async ({
  page,
  findings,
}) => {
  const old = makeRouteFlight();
  const server = await serve(page, ROUTE_FLIGHT_ID, old, () => {});
  const dialog = await openDialog(page, ROUTE_FLIGHT_ID);
  await dialog.getByRole("combobox", { name: "Aircraft" }).click();
  await page.getByRole("option", { name: /ZZ-TST1/ }).click();
  await dialog.getByRole("combobox", { name: "Alternate (optional)" }).click();
  await page.getByRole("option", { name: /^LZA1 / }).click();
  await dialog.getByRole("button", { name: "Save and brief" }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: /^Edit / }).click();
  await dialog.getByRole("combobox", { name: "Alternate (optional)" }).click();
  await page.getByRole("option", { name: "None" }).click();
  await dialog.getByRole("button", { name: "Save and brief" }).click();
  await expect(dialog).toHaveCount(0);

  expect(server.patches).toEqual([
    { registration_id: "00000000-0000-4000-8000-000000000011", alternate_icao: "LZA1" },
    { alternate_icao: null },
  ]);
  expect(findings).toEqual(clean);
});

test("changes and removes the aircraft of a quick check, which has no alternate", async ({
  page,
  findings,
}) => {
  const old = makeStubFlightDetail({ staleAt: "2099-01-01T00:00:00Z" });
  const server = await serve(page, STUB_FLIGHT_ID, old, () => {});
  const dialog = await openDialog(page, STUB_FLIGHT_ID);
  await expect(dialog.getByRole("combobox", { name: "Alternate (optional)" })).toHaveCount(0);
  const aircraft = dialog.getByRole("combobox", { name: "Aircraft" });
  const other = old.registration === "ZZ-TST1" ? /OE-TST1/ : /ZZ-TST1/;
  await aircraft.click();
  await page.getByRole("option", { name: other }).click();
  await dialog.getByRole("button", { name: "Save and brief" }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: /^Edit / }).click();
  await aircraft.click();
  await page.getByRole("option", { name: "No aircraft" }).click();
  await dialog.getByRole("button", { name: "Save and brief" }).click();
  await expect(dialog).toHaveCount(0);

  expect(server.patches).toHaveLength(2);
  expect(server.patches[0]).toHaveProperty("registration_id", expect.any(String));
  expect(server.patches[1]).toEqual({ registration_id: null });
  expect(findings).toEqual(clean);
});
