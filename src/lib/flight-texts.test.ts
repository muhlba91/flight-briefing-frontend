import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { BriefingJobList, FlightDetail, FlightList, FlightSummary } from "@/api";
import { client } from "@/api/client.gen";
import {
  forgetFlight,
  nextReadNumber,
  receiveActivity,
  receiveFlight,
  receiveFlightList,
  resetBriefingRuns,
  SessionEndedError,
  saveFlight,
} from "@/lib/briefing-runs";
import { ACTIVITY_QUERY_KEY, FLIGHTS_QUERY_KEY, flightDetailQueryKey } from "@/lib/query-keys";
import { jsonResponse, makeRun } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const OTHER_ID = "00000000-0000-4000-8000-000000000702";
const READ_AT = 1_000;

function detail(overrides?: Partial<FlightDetail>): FlightDetail {
  return {
    id: FLIGHT_ID,
    title: "Old name",
    description: "Old note",
    target_aerodrome: "LZA1",
    departure: null,
    destination: null,
    etd_utc: "2026-12-26T12:00:00Z",
    keep: false,
    briefing_job: null,
    refreshing: false,
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: [],
    briefing_sequence: 1,
    version_floor: 0,
    change_since_mark: [],
    created_at: "2026-12-26T09:05:00Z",
    updated_at: "2026-12-26T09:05:00Z",
    ...overrides,
  };
}

function summary(overrides?: Partial<FlightSummary>): FlightSummary {
  const { change_since_mark: _changes, description: _description, ...flight } = detail();
  return { ...flight, has_exceeds_red: false, checked_in_time: false, ...overrides };
}

const list = (): FlightList => ({ has_more: false, items: [summary(), summary({ id: OTHER_ID })] });

const activity = (): BriefingJobList => ({
  has_more: false,
  items: [FLIGHT_ID, OTHER_ID].map((id) => ({
    flight: {
      id,
      title: "Old name",
      target_aerodrome: "LZA1",
      departure: null,
      destination: null,
      etd_utc: "2026-12-26T12:00:00Z",
      version_floor: 0,
    },
    job: makeRun("succeeded"),
    attempt: 1,
    retain_until: null,
  })),
});

function serveSave(onRequest?: () => void) {
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async () => {
      onRequest?.();
      return jsonResponse(detail({ title: "New name", description: null }));
    }),
  });
}

function seed() {
  const queryClient = new QueryClient();
  const options = { updatedAt: READ_AT };
  queryClient.setQueryData(flightDetailQueryKey(FLIGHT_ID), detail(), options);
  queryClient.setQueryData(FLIGHTS_QUERY_KEY, list(), options);
  queryClient.setQueryData(ACTIVITY_QUERY_KEY, activity(), options);
  return queryClient;
}

const save = (queryClient: QueryClient) =>
  saveFlight(FLIGHT_ID, { title: "New name", description: null }, queryClient);

afterEach(() => {
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
});

const titles = (queryClient: QueryClient) => ({
  detail: queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(FLIGHT_ID))?.title,
  list: queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items.map((item) => item.title),
  activity: queryClient
    .getQueryData<BriefingJobList>(ACTIVITY_QUERY_KEY)
    ?.items.map((item) => item.flight.title),
});

describe("saved flight texts", () => {
  test("are patched into the cached detail, list and activity", async () => {
    serveSave();
    const queryClient = seed();

    await save(queryClient);

    expect(titles(queryClient)).toEqual({
      detail: "New name",
      list: ["New name", "Old name"],
      activity: ["New name", "Old name"],
    });
    expect(
      queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(FLIGHT_ID))?.description,
    ).toBeNull();
  });

  test("leave the age and the invalidation of the patched entries", async () => {
    serveSave();
    const queryClient = seed();
    const keys = [flightDetailQueryKey(FLIGHT_ID), FLIGHTS_QUERY_KEY, ACTIVITY_QUERY_KEY];
    for (const queryKey of keys) {
      await queryClient.invalidateQueries({ queryKey, exact: true });
    }

    await save(queryClient);

    for (const queryKey of keys) {
      expect(queryClient.getQueryState(queryKey)).toMatchObject({
        dataUpdatedAt: READ_AT,
        isInvalidated: true,
      });
    }
  });

  test("stay when a pending read is canceled because its view goes", async () => {
    serveSave();
    const queryClient = seed();
    const hang = ({ signal }: { signal: AbortSignal }) =>
      new Promise<never>((_, reject) => signal.addEventListener("abort", reject));
    const views = [flightDetailQueryKey(FLIGHT_ID), FLIGHTS_QUERY_KEY, ACTIVITY_QUERY_KEY].map(
      (queryKey) => new QueryObserver(queryClient, { queryKey, queryFn: hang }).subscribe(() => {}),
    );
    expect(queryClient.isFetching()).toBe(3);

    await save(queryClient);
    for (const unmount of views) {
      unmount();
    }

    await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(titles(queryClient)).toEqual({
      detail: "New name",
      list: ["New name", "Old name"],
      activity: ["New name", "Old name"],
    });
  });

  test.each([
    ["before the save", false],
    ["while the save is pending", true],
  ])("win over a detail, list and activity read started %s", async (_name, isDuringSave) => {
    let readNumber = 0;
    serveSave(() => {
      if (isDuringSave) {
        readNumber = nextReadNumber();
      }
    });
    const queryClient = seed();
    if (!isDuringSave) {
      readNumber = nextReadNumber();
    }
    await save(queryClient);

    const { flight } = receiveFlight(queryClient, detail(), readNumber);
    expect(flight).toMatchObject({ title: "New name", description: null });
    const [first, other] = receiveFlightList(queryClient, list(), readNumber).items;
    expect(first?.title).toBe("New name");
    expect(other?.title).toBe("Old name");
    const [run, otherRun] = receiveActivity(activity(), readNumber).items;
    expect(run?.flight.title).toBe("New name");
    expect(otherRun?.flight.title).toBe("Old name");
  });

  test("give way to a read started after the save was answered", async () => {
    serveSave();
    const queryClient = seed();
    await save(queryClient);
    const readNumber = nextReadNumber();

    const renamed = detail({ title: "Renamed elsewhere", description: "New note" });
    expect(receiveFlight(queryClient, renamed, readNumber).flight).toMatchObject(renamed);
    expect(receiveFlightList(queryClient, list(), readNumber).items[0]?.title).toBe("Old name");
    expect(receiveActivity(activity(), readNumber).items[0]?.flight.title).toBe("Old name");
  });

  test("are not written when the session ended meanwhile", async () => {
    serveSave(resetBriefingRuns);
    const queryClient = seed();

    await expect(save(queryClient)).rejects.toBeInstanceOf(SessionEndedError);

    expect(titles(queryClient).detail).toBe("Old name");
    expect(titles(queryClient).list).toEqual(["Old name", "Old name"]);
  });

  test.each([
    ["the flight is forgotten", (queryClient: QueryClient) => forgetFlight(FLIGHT_ID, queryClient)],
    ["the session is reset", () => resetBriefingRuns()],
  ])("are dropped when %s", async (_name, drop) => {
    serveSave();
    const queryClient = seed();
    const readNumber = nextReadNumber();
    await save(queryClient);

    drop(queryClient);

    expect(receiveActivity(activity(), readNumber).items[0]?.flight.title).toBe("Old name");
  });
});
