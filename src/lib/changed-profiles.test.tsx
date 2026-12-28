import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, test, vi } from "vitest";

import type { ChangedProfile, FlightDetail, FlightList, FlightSummary } from "@/api";
import { client } from "@/api/client.gen";
import {
  nextReadNumber,
  readAfterProfileSave,
  receiveFlight,
  receiveFlightList,
  useBriefingRun,
} from "@/lib/briefing-runs";
import { getFlightFailureState, getListFailureState } from "@/lib/briefing-trust";
import { FLIGHTS_QUERY_KEY, flightDetailQueryKey } from "@/lib/query-keys";
import { setOnline } from "@/test/online";
import { makeRun, statusResponse } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const DETAIL_KEY = flightDetailQueryKey(FLIGHT_ID);
const MINIMA: ChangedProfile[] = ["personal_minima"];

function detail(changed: ChangedProfile[] = [], sequence = 1): FlightDetail {
  return {
    id: FLIGHT_ID,
    briefing_sequence: sequence,
    briefing_job: null,
    latest_snapshot: { id: "snapshot-1" },
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: changed,
  } as FlightDetail;
}

function summary(changed: ChangedProfile[] = [], sequence = 1): FlightSummary {
  return {
    ...detail(changed, sequence),
    latest_snapshot_id: "snapshot-1",
  } as unknown as FlightSummary;
}

const list = (changed: ChangedProfile[] = [], sequence = 1): FlightList => ({
  has_more: false,
  items: [summary(changed, sequence)],
});

// takes an answer in as the queries do
function readDetail(client: QueryClient, answer: FlightDetail, readNumber = nextReadNumber()) {
  client.setQueryData(DETAIL_KEY, receiveFlight(client, answer, readNumber).flight);
}

function readList(client: QueryClient, answer: FlightList, readNumber = nextReadNumber()) {
  client.setQueryData(FLIGHTS_QUERY_KEY, receiveFlightList(client, answer, readNumber));
}

function watch(client: QueryClient) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useBriefingRun(FLIGHT_ID, undefined), { wrapper }).result;
}

const cachedDetail = (client: QueryClient) => client.getQueryData<FlightDetail>(DETAIL_KEY);
const cachedItem = (client: QueryClient) =>
  client.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items[0];

describe("reads with the same sequence", () => {
  test.each(["detail", "list"] as const)(
    "a late %s answer from before the change does not bring the GREEN back",
    (view) => {
      const client = new QueryClient();
      const run = watch(client);
      const early = nextReadNumber();
      act(() => readDetail(client, detail(MINIMA)));

      act(() => {
        if (view === "detail") {
          readDetail(client, detail(), early);
        } else {
          readList(client, list(), early);
        }
      });

      expect(run.current.report?.changedProfiles).toEqual(MINIMA);
      expect(cachedDetail(client)?.changed_profiles).toEqual(MINIMA);
      expect(
        (view === "list" ? cachedItem(client) : cachedDetail(client))?.changed_profiles,
      ).toEqual(MINIMA);
    },
  );

  test("the later read counts when the values are changed back", () => {
    const client = new QueryClient();
    const run = watch(client);
    act(() => readDetail(client, detail(MINIMA)));
    act(() => readList(client, list(MINIMA)));

    act(() => readDetail(client, detail()));

    expect(run.current.report?.changedProfiles).toEqual([]);
    expect(cachedItem(client)?.changed_profiles).toEqual([]);
  });

  test.each(["detail", "list"] as const)(
    "brings the other cached view in line with the %s, without another read",
    (view) => {
      const client = new QueryClient();
      act(() => readDetail(client, detail()));
      act(() => readList(client, list()));
      client.setQueryData(FLIGHTS_QUERY_KEY, list(), { updatedAt: 1_000 });
      client.setQueryData(DETAIL_KEY, detail(), { updatedAt: 1_000 });
      const invalidate = vi.spyOn(client, "invalidateQueries");

      act(() => {
        if (view === "detail") {
          receiveFlight(client, detail(MINIMA), nextReadNumber());
        } else {
          receiveFlightList(client, list(MINIMA), nextReadNumber());
        }
      });

      expect(cachedDetail(client)?.changed_profiles).toEqual(MINIMA);
      expect(cachedItem(client)?.changed_profiles).toEqual(MINIMA);
      // patched in place, so that neither looks newer than it is
      expect(client.getQueryState(DETAIL_KEY)?.dataUpdatedAt).toBe(1_000);
      expect(client.getQueryState(FLIGHTS_QUERY_KEY)?.dataUpdatedAt).toBe(1_000);
      for (const [filters] of invalidate.mock.calls) {
        const matched = client
          .getQueryCache()
          .findAll({ queryKey: FLIGHTS_QUERY_KEY })
          .filter((query) => filters?.predicate?.(query) !== false);
        expect(matched).toEqual([]);
      }
    },
  );

  test("an answer with a higher sequence and another briefing wins, also when started earlier", () => {
    const client = new QueryClient();
    const run = watch(client);
    const early = nextReadNumber();
    act(() => readDetail(client, detail(MINIMA)));

    const newer = detail([], 2);
    newer.latest_snapshot = { id: "snapshot-2" } as FlightDetail["latest_snapshot"];
    act(() => readDetail(client, newer, early));

    expect(run.current.report?.changedProfiles).toEqual([]);
  });
});

test("a run status keeps what the last read said about the profiles", async () => {
  vi.useFakeTimers();
  const running = makeRun("running");
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async () => statusResponse(running, "snapshot-1", '"2"', true, 2)),
  });
  const queryClient = new QueryClient();
  const run = watch(queryClient);
  act(() => readDetail(queryClient, { ...detail(MINIMA), briefing_job: running }));
  await act(async () => readAfterProfileSave(queryClient));

  await act(() => vi.advanceTimersByTimeAsync(1_100));

  expect(run.current.report).toMatchObject({
    sequence: 2,
    changedProfiles: MINIMA,
    isReadDue: true,
  });
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.useRealTimers();
});

describe("after a profile save", () => {
  // a client whose list and detail answer with what the server holds at the start of the read
  async function cached() {
    const server = { changed: [] as ChangedProfile[], fails: false, reads: 0 };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const read = <T,>(answer: T) => {
      server.reads += 1;
      if (server.fails) {
        throw new Error("unavailable");
      }
      return answer;
    };
    // neither query is mounted, so both are inactive
    await client.prefetchQuery({
      queryKey: FLIGHTS_QUERY_KEY,
      queryFn: () => {
        const readNumber = nextReadNumber();
        return receiveFlightList(client, read(list(server.changed)), readNumber);
      },
    });
    await client.prefetchQuery({
      queryKey: DETAIL_KEY,
      queryFn: () => {
        const readNumber = nextReadNumber();
        return receiveFlight(client, read(detail(server.changed)), readNumber).flight;
      },
    });
    server.reads = 0;
    return { client, server };
  }

  test("reads the list and the inactive details again and is stale until then", async () => {
    const { client, server } = await cached();
    const run = watch(client);
    server.changed = MINIMA;

    let saved: Promise<void> | undefined;
    act(() => {
      saved = readAfterProfileSave(client);
    });
    expect(run.current.report?.isReadDue).toBe(true);
    await act(async () => saved);
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));

    expect(server.reads).toBe(2);
    expect(run.current.report).toMatchObject({
      changedProfiles: MINIMA,
      isReadDue: false,
    });
    expect(cachedDetail(client)?.changed_profiles).toEqual(MINIMA);
    expect(cachedItem(client)?.changed_profiles).toEqual(MINIMA);
  });

  test.each([
    ["offline", false],
    ["with a server error", true],
  ])("stays stale when the read fails %s", async (_name, online) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, server } = await cached();
    const run = watch(client);
    server.fails = true;
    setOnline(online, { notify: false });

    await act(async () => readAfterProfileSave(client));

    await vi.waitFor(() => expect(getFlightFailureState(FLIGHT_ID)).not.toBeNull());
    expect(getListFailureState()).not.toBeNull();
    expect(run.current.report?.isReadDue).toBe(true);
  });

  test("counts only the reads of the last of two saves in a row", async () => {
    const { client, server } = await cached();
    const run = watch(client);
    server.changed = MINIMA;

    await act(async () => {
      const first = readAfterProfileSave(client);
      const second = readAfterProfileSave(client);
      await Promise.all([first, second]);
    });
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));

    expect(server.reads).toBe(2);
    expect(run.current.report).toMatchObject({
      changedProfiles: MINIMA,
      isReadDue: false,
    });
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    expect(getListFailureState()).toBeNull();
  });

  test("the answer of a refresh sent before the save does not confirm a GREEN", async () => {
    const client = new QueryClient();
    const run = watch(client);
    act(() => readDetail(client, detail()));
    const refresh = nextReadNumber();

    await act(async () => readAfterProfileSave(client));
    act(() => readDetail(client, detail([], 2), refresh));

    expect(run.current.report).toMatchObject({ sequence: 2, isReadDue: true });
  });

  test("does not join a first read which was started before the save", async () => {
    const client = new QueryClient();
    const answers: Array<() => void> = [];
    let changed: ChangedProfile[] = [];
    // as the flight page does while it loads
    const unsubscribe = new QueryObserver(client, {
      queryKey: DETAIL_KEY,
      queryFn: () => {
        const readNumber = nextReadNumber();
        const answer = detail(changed);
        return new Promise<FlightDetail>((resolve) => {
          answers.push(() => resolve(receiveFlight(client, answer, readNumber).flight));
        });
      },
    }).subscribe(() => {});
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    changed = MINIMA;

    await act(async () => readAfterProfileSave(client));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => {
      answers[1]?.();
      answers[0]?.();
    });

    await vi.waitFor(() => expect(cachedDetail(client)?.changed_profiles).toEqual(MINIMA));
    unsubscribe();
  });
});
