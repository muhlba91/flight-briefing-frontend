import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { BriefingJob, BriefingJobListItem, FlightDetail, FlightList } from "@/api";
import { client } from "@/api/client.gen";
import { endSession, latestNowMs, subscribeUnauthorized } from "@/lib/api-client";
import {
  cancelBriefingRun,
  forgetFlight,
  nextReadNumber,
  pauseSignedOutRuns,
  readAfterProfileSave,
  readAfterUnclearSave,
  readFlightsAgain,
  receiveFlight,
  receiveFlightList,
  receiveSavedFlight,
  reloadEndedRuns,
  requestRefresh,
  resetBriefingRuns,
  resumeBriefingRun,
  resumeSignedOutRuns,
  SessionEndedError,
  saveFlight,
  useBriefingRun,
} from "@/lib/briefing-runs";
import {
  getFlightFailureState,
  getListFailureState,
  recordFlightOnlineFailure,
} from "@/lib/briefing-trust";
import { ACTIVITY_QUERY_KEY, FLIGHTS_QUERY_KEY, flightDetailQueryKey } from "@/lib/query-keys";
import { setOnline } from "@/test/online";
import { jsonResponse, makeRun, statusResponse } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000801";

// 6 min until expires_at and 30 s of grace
const PAST_END_MS = 390_000;

type Reply = () => Response;

let requests: Array<{ atMs: number; ifNoneMatch: string | null }>;
let reply: Reply;
let startedMs: number;

function answer(
  job: BriefingJob,
  snapshotId: string | null = SNAPSHOT_ID,
  sequence = 1,
): FlightDetail {
  return {
    id: FLIGHT_ID,
    briefing_sequence: sequence,
    briefing_job: job,
    latest_snapshot: snapshotId ? { id: snapshotId } : undefined,
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: [] as FlightDetail["changed_profiles"],
  } as FlightDetail;
}

// a server answer which a query of the app takes in
function take(job: BriefingJob, snapshotId?: string | null, sequence?: number) {
  receiveFlight(new QueryClient(), answer(job, snapshotId, sequence), nextReadNumber());
}

function follow(job: BriefingJob, snapshotId: string | null = SNAPSHOT_ID) {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const shown = answer(job, snapshotId);
  const hook = renderHook(() => useBriefingRun(FLIGHT_ID, shown), { wrapper });
  return { ...hook, queryClient, invalidate, wrapper };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("briefing run polling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:15:00Z"));
    startedMs = Date.now();
    requests = [];
    const running = makeRun("running");
    reply = () => statusResponse(running, SNAPSHOT_ID);
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        requests.push({
          atMs: Date.now() - startedMs,
          ifNoneMatch: request.headers.get("If-None-Match"),
        });
        return reply();
      }),
    });
  });

  afterEach(() => {
    setOnline(true);
    vi.useRealTimers();
  });

  test("polls after 1 s, then 2 s, then every 5 s, with the last ETag", async () => {
    follow(makeRun("running"));

    await advance(13_000);

    expect(requests.map((request) => request.atMs)).toEqual([1_000, 3_000, 8_000, 13_000]);
    expect(requests.map((request) => request.ifNoneMatch)).toEqual([null, '"1"', '"1"', '"1"']);
  });

  test("keeps the run and continues on 304", async () => {
    const hook = follow(makeRun("running"));
    await advance(1_000);
    reply = () => new Response(null, { status: 304, headers: { ETag: '"1"' } });

    await advance(7_000);

    expect(requests).toHaveLength(3);
    expect(hook.result.current.job?.state).toBe("running");
  });

  test.each(["succeeded", "failed", "canceled", "expired"] as const)(
    "stops on %s and reloads the flight and the list",
    async (state) => {
      const hook = follow(makeRun("running"));
      reply = () => statusResponse(makeRun(state), SNAPSHOT_ID, '"2"', false, 2);

      await advance(60_000);

      expect(requests).toHaveLength(1);
      expect(hook.result.current.job?.state).toBe(state);
      expect(hook.invalidate).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: flightDetailQueryKey(FLIGHT_ID) }),
      );
      expect(hook.invalidate).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ["flights"] }),
      );
    },
  );

  test.each(["failed", "expired"] as const)("degrades the briefing when a run is %s", async (s) => {
    const hook = follow(makeRun("running"));
    reply = () => statusResponse(makeRun(s), SNAPSHOT_ID, '"2"', true, 2);

    await advance(1_000);

    expect(hook.result.current.report).toMatchObject({ refreshFailed: true, sequence: 2 });
  });

  test.each(["running", "canceled"] as const)(
    "takes over a failed refresh from the status of a %s run",
    async (state) => {
      const hook = follow(makeRun("running"));
      reply = () => statusResponse(makeRun(state), SNAPSHOT_ID, '"2"', true, 2);

      await advance(1_000);
      act(() => take(makeRun("canceled"), SNAPSHOT_ID));

      expect(hook.result.current.report?.refreshFailed).toBe(true);
    },
  );

  test("does not send the tag of an outdated answer again", async () => {
    follow(makeRun("running"));
    act(() => take(makeRun("running"), SNAPSHOT_ID, 5));
    reply = () => statusResponse(makeRun("running"), SNAPSHOT_ID, '"old"');

    await advance(3_000);

    expect(requests.map((request) => request.ifNoneMatch)).toEqual([null, null]);
  });

  test("keeps a session failure when the run passes its end", async () => {
    recordFlightOnlineFailure(FLIGHT_ID, "unauthorized", "signed out");
    follow(makeRun("running"));

    await advance(PAST_END_MS);

    expect(getFlightFailureState(FLIGHT_ID)?.kind).toBe("unauthorized");
  });

  test("does not degrade a canceled run", async () => {
    follow(makeRun("running"));
    reply = () => statusResponse(makeRun("canceled"), SNAPSHOT_ID, '"2"');

    await advance(1_000);

    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });

  test("records no failure for a flight without a snapshot", async () => {
    follow(makeRun("running"), null);
    reply = () => statusResponse(makeRun("failed"), null, '"2"');

    await advance(1_000);

    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });

  test("stops on 404 and reads the flight and the list again", async () => {
    const hook = follow(makeRun("running"));
    reply = () => jsonResponse({ message: "not found" }, 404);

    await advance(60_000);

    expect(requests).toHaveLength(1);
    for (const queryKey of [flightDetailQueryKey(FLIGHT_ID), ["flights"]]) {
      expect(hook.invalidate).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey, refetchType: "all" }),
      );
    }
  });

  test("polls again after a 401 on a new sign-in, with the same end", async () => {
    const answerRunning = reply;
    reply = () => jsonResponse({ message: "session expired" }, 401);
    const hook = follow(makeRun("running"));
    await advance(60_000);
    expect(hook.result.current.paused).toBe("signed_out");
    expect(requests).toHaveLength(1);

    reply = answerRunning;
    act(() => resumeSignedOutRuns());
    await advance(0);

    expect(hook.result.current.paused).toBeNull();
    expect(requests).toHaveLength(2);
    await advance(PAST_END_MS - 60_000);
    expect(hook.result.current.unknown).toBe("overdue");
  });

  test("stops on 401 and reports the expired session", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeUnauthorized(listener);
    follow(makeRun("running"));
    reply = () => jsonResponse({ message: "session expired" }, 401);

    await advance(60_000);

    expect(requests).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  test("keeps polling after a server error", async () => {
    follow(makeRun("running"));
    reply = () => jsonResponse({ message: "boom" }, 500);

    await advance(8_000);

    expect(requests).toHaveLength(3);
  });

  test("is unknown 30 s past expires_at, marks the run as doubted and stops polling", async () => {
    const hook = follow(makeRun("running"));

    await advance(PAST_END_MS - 1);
    expect(hook.result.current.unknown).toBeNull();
    expect(hook.result.current.doubt).toBeNull();

    await advance(1);
    expect(hook.result.current).toMatchObject({ unknown: "overdue", doubt: "overdue" });
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();

    const polls = requests.length;
    await advance(60_000);
    expect(requests).toHaveLength(polls);
  });

  test.each([
    ["focus", () => window.dispatchEvent(new Event("focus"))],
    ["a manual check", () => void resumeBriefingRun(FLIGHT_ID)],
    [
      "a reconnect",
      () => {
        setOnline(false);
        setOnline(true);
      },
    ],
    [
      "a new sign-in",
      () => {
        pauseSignedOutRuns();
        resumeSignedOutRuns();
      },
    ],
  ])("asks once on %s after the end", async (_name, resume) => {
    const hook = follow(makeRun("running"));
    await advance(PAST_END_MS);
    const polls = requests.length;

    await act(async () => {
      resume();
    });
    await advance(60_000);

    expect(requests).toHaveLength(polls + 1);
    expect(hook.result.current).toMatchObject({ unknown: "overdue", doubt: "overdue" });
  });

  const queuedLongAgo = () =>
    makeRun("running", { enqueued_at: new Date(Date.now() - 420_000).toISOString() });

  test("takes the end from expires_at, so that a reload does not start it anew", async () => {
    const job = queuedLongAgo();
    reply = () => statusResponse(job, SNAPSHOT_ID);
    const hook = follow(job);

    await advance(60_000);

    expect(hook.result.current.unknown).toBe("overdue");
    expect(hook.result.current.doubt).not.toBeNull();
    expect(requests).toHaveLength(1);
  });

  test("reports an unknown result when the check after the limit fails", async () => {
    reply = () => jsonResponse({ message: "broken" }, 500);
    const hook = follow(queuedLongAgo());

    await advance(60_000);

    expect(hook.result.current.unknown).toBe("overdue");
    expect(requests).toHaveLength(1);
  });

  test.each([
    [
      "rewatch",
      (job: BriefingJob) => {
        const first = follow(job);
        first.unmount();
        vi.setSystemTime(Date.now() + 600_000);
        return follow(job);
      },
    ],
    [
      "online",
      (job: BriefingJob) => {
        const hook = follow(job);
        act(() => setOnline(false));
        vi.setSystemTime(Date.now() + 600_000);
        act(() => setOnline(true));
        return hook;
      },
    ],
  ])("asks before it degrades a run canceled meanwhile, on %s", async (_name, comeBack) => {
    const job = makeRun("running");
    reply = () => statusResponse({ ...job, state: "canceled" }, SNAPSHOT_ID, '"2"', false, 2);

    const hook = comeBack(job);
    await advance(60_000);

    expect(hook.result.current.job?.state).toBe("canceled");
    expect(hook.result.current.unknown).toBeNull();
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    expect(requests).toHaveLength(1);
  });

  test("asks on a visible page, not on a hidden one", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const hook = follow(makeRun("running"));
    await advance(PAST_END_MS);
    const polls = requests.length;

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(0);
    expect(hook.result.current.unknown).toBe("overdue");
    expect(requests).toHaveLength(polls);

    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(0);
    expect(hook.result.current.unknown).toBe("overdue");
    expect(requests).toHaveLength(polls + 1);
    visibility.mockRestore();
  });

  test("does not poll while offline and continues once online", async () => {
    follow(makeRun("running"));
    act(() => setOnline(false));

    await advance(30_000);
    expect(requests).toHaveLength(0);

    act(() => setOnline(true));
    await advance(0);
    expect(requests).toHaveLength(1);
  });

  test("polls on after an offline moment on a device whose clock was ahead", async () => {
    follow(makeRun("running"));
    const now = Date.now();
    vi.setSystemTime(now + 30 * 60_000);
    latestNowMs(Date.now());
    vi.setSystemTime(now);
    act(() => setOnline(false));
    await advance(1_000);

    act(() => setOnline(true));
    await advance(20_000);

    expect(requests.length).toBeGreaterThan(2);
  });

  test("does not poll after unmount", async () => {
    const hook = follow(makeRun("running"));
    hook.unmount();

    await advance(60_000);

    expect(requests).toHaveLength(0);
  });

  test("runs one poller for two views of a flight", async () => {
    const job = makeRun("running");
    const first = follow(job);
    const shown = answer(job);
    renderHook(() => useBriefingRun(FLIGHT_ID, shown), { wrapper: first.wrapper });

    await advance(3_000);

    expect(requests).toHaveLength(2);
  });

  test("ignores a stale answer which reports an ended run as active", async () => {
    const job = makeRun("running");
    const hook = follow(job);
    reply = () => statusResponse(makeRun("canceled"), SNAPSHOT_ID, '"2"', false, 2);
    await advance(1_000);

    act(() => take(job, SNAPSHOT_ID));

    expect(hook.result.current.job?.state).toBe("canceled");
  });

  test("takes the final state of a late cancel without degrading", async () => {
    const hook = follow(makeRun("running"));
    reply = () => statusResponse(makeRun("succeeded"), SNAPSHOT_ID, '"2"', false, 2);

    await act(async () => {
      await cancelBriefingRun(FLIGHT_ID, makeRun("running").id, hook.queryClient);
    });

    expect(hook.result.current.job?.state).toBe("succeeded");
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });

  test("keeps the passed limit over another answer about the run, but not for a new run", async () => {
    const job = makeRun("running");
    const hook = follow(job);
    act(() => setOnline(false));
    await advance(360_000);
    expect(hook.result.current.unknown).toBe("overdue");

    act(() => take(job, SNAPSHOT_ID, 2));
    expect(hook.result.current.doubt).not.toBeNull();

    act(() =>
      take(makeRun("running", { id: "00000000-0000-4000-8000-000000000a09" }), SNAPSHOT_ID, 3),
    );
    expect(hook.result.current.doubt).toBeNull();
  });

  test("asks at once when online again, and the end stays", async () => {
    const hook = follow(makeRun("running"));
    act(() => setOnline(false));
    await advance(30_000);

    act(() => setOnline(true));
    await advance(0);

    expect(requests).toHaveLength(1);
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    await advance(PAST_END_MS - 30_000);
    expect(hook.result.current.unknown).toBe("overdue");
  });
});

describe("the limit of a run", () => {
  const job = makeRun("running");
  let asked: number;

  beforeEach(() => {
    vi.useFakeTimers();
    asked = 0;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        asked += 1;
        return statusResponse(job, SNAPSHOT_ID);
      }),
    });
  });

  afterEach(() => {
    setOnline(true);
    vi.useRealTimers();
  });

  function answerWith(status: () => Response) {
    client.setConfig({
      fetch: vi.fn(async () => {
        asked += 1;
        return status();
      }),
    });
  }

  async function passLimit() {
    const hook = follow(job);
    await advance(PAST_END_MS);
    expect(hook.result.current.unknown).toBe("overdue");
    return hook;
  }

  test.each([
    ["a status check", async () => void resumeBriefingRun(FLIGHT_ID)],
    ["focus", async () => void window.dispatchEvent(new Event("focus"))],
    [
      "a new sign-in",
      async () => {
        pauseSignedOutRuns();
        resumeSignedOutRuns();
      },
    ],
    ["a clock change", async () => void vi.setSystemTime(Date.now() - 3_600_000)],
  ])("stays passed after %s", async (_name, after) => {
    const hook = await passLimit();

    await act(after);
    await advance(3_000);

    expect(hook.result.current.doubt).not.toBeNull();
  });

  test("stays passed over unmount and remount", async () => {
    (await passLimit()).unmount();

    expect(follow(job).result.current.doubt).not.toBeNull();
  });

  test("passes while the run is not watched", async () => {
    follow(job).unmount();
    await advance(PAST_END_MS);
    const polls = asked;

    const hook = follow(job);

    expect(hook.result.current.doubt).not.toBeNull();
    await advance(0);
    expect(asked).toBe(polls + 1);
  });

  test("leaves an earlier failure as it is, also when the run is canceled", async () => {
    recordFlightOnlineFailure(FLIGHT_ID, "error", "busy");
    const failure = getFlightFailureState(FLIGHT_ID);
    await passLimit();

    act(() => take({ ...job, state: "canceled" }, SNAPSHOT_ID, 2));

    expect(getFlightFailureState(FLIGHT_ID)).toBe(failure);
  });

  test("is not moved by a device clock which steps forward", async () => {
    // the Date header of each answer tells the server's clock
    const serverAt = Date.now() - performance.now();
    answerWith(() =>
      statusResponse(job, SNAPSHOT_ID, '"1"', false, 1, {
        Date: new Date(serverAt + performance.now()).toUTCString(),
      }),
    );
    const hook = follow(job);
    vi.setSystemTime(Date.now() + 3_600_000);

    await advance(3_000);

    expect(asked).toBe(2);
    expect(hook.result.current).toMatchObject({ unknown: null, doubt: null });
  });

  test.each([401, 404])("is unknown without a request after a %i", async (code) => {
    answerWith(() => jsonResponse({ message: "gone" }, code));
    const first = follow(job);
    await advance(1_000);
    first.unmount();
    await advance(120_000);

    const hook = follow(job);
    await advance(0);

    expect(hook.result.current.unknown).toBe("silent");
    expect(asked).toBe(1);
  });

  test("reads the flight and the list once after it finished", async () => {
    const hook = follow(job);
    const reads = [flightDetailQueryKey(FLIGHT_ID), ["flights"]].map((queryKey) => {
      const queryFn = vi.fn(async () =>
        queryKey.length === 1
          ? { has_more: false, items: [{ id: FLIGHT_ID, latest_snapshot_id: SNAPSHOT_ID }] }
          : answer(job),
      );
      void hook.queryClient.prefetchQuery({ queryKey, queryFn });
      return queryFn;
    });
    await advance(0);
    const newer = "00000000-0000-4000-8000-000000000802";
    answerWith(() => statusResponse({ ...job, state: "succeeded" }, newer, '"2"', false, 2));

    await advance(1_000);

    expect(reads.map((read) => read.mock.calls.length)).toEqual([2, 2]);
  });

  test("counts a cancel answer for a flight which is not followed yet", async () => {
    answerWith(() => statusResponse({ ...job, state: "canceled" }, SNAPSHOT_ID, '"2"', false, 2));

    await cancelBriefingRun(FLIGHT_ID, job.id, new QueryClient());

    expect(follow(job).result.current.job?.state).toBe("canceled");
  });

  test("does not report an answer with a known sequence again", async () => {
    const hook = follow(job);
    const { report } = hook.result.current;

    act(() => take(job, SNAPSHOT_ID));

    expect(hook.result.current.report).toBe(report);
  });
});

describe("a run after a 401", () => {
  const job = makeRun("running");
  let asked: number;

  beforeEach(() => {
    vi.useFakeTimers();
    asked = 0;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        asked += 1;
        return statusResponse(job, SNAPSHOT_ID);
      }),
    });
  });

  afterEach(() => {
    setOnline(true);
    vi.useRealTimers();
  });

  test("is paused at once and not polled", async () => {
    const hook = follow(job);

    act(() => pauseSignedOutRuns());
    await advance(60_000);

    expect(hook.result.current.paused).toBe("signed_out");
    expect(asked).toBe(0);
  });

  test("is marked signed out although its result is unknown", async () => {
    const hook = follow(job);
    await advance(PAST_END_MS);

    act(() => pauseSignedOutRuns());

    expect(hook.result.current).toMatchObject({ unknown: "overdue", signedOut: true });
  });

  test("is not resumed offline", async () => {
    const hook = follow(job);
    act(() => pauseSignedOutRuns());
    act(() => setOnline(false));

    act(() => resumeSignedOutRuns());

    expect(hook.result.current.signedOut).toBe(true);
  });

  test("asks once again after a new sign-in when the result is unknown", async () => {
    const hook = follow(job);
    await advance(PAST_END_MS);
    act(() => pauseSignedOutRuns());
    const polls = asked;

    await act(async () => resumeSignedOutRuns());
    await advance(0);

    expect(asked).toBe(polls + 1);
    expect(hook.result.current).toMatchObject({ unknown: "overdue", doubt: "overdue" });
  });

  test("is not polled and keeps its limit on focus", async () => {
    const hook = follow(job);
    await advance(PAST_END_MS);
    act(() => pauseSignedOutRuns());
    const polls = asked;

    await act(async () => void window.dispatchEvent(new Event("focus")));
    await advance(3_000);

    expect(hook.result.current).toMatchObject({ unknown: "overdue", signedOut: true });
    expect(asked).toBe(polls);
  });
});

describe("the doubt about a run", () => {
  let job: BriefingJob;
  let asked: number;
  let status: () => Response | Promise<Response>;

  beforeEach(() => {
    vi.useFakeTimers();
    job = makeRun("running");
    asked = 0;
    status = () => statusResponse(job, SNAPSHOT_ID);
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        asked += 1;
        return status();
      }),
    });
  });

  afterEach(() => {
    setOnline(true);
    vi.useRealTimers();
  });

  const fail = () => jsonResponse({ message: "boom" }, 500);
  const hang = () => new Promise<Response>(() => {});
  const inDoubt = { unknown: "silent", doubt: "silent" };
  const confirmed = { unknown: null, doubt: null };

  test("stays confirmed while the server answers 304 for 5 min", async () => {
    const hook = follow(job);
    await advance(1_000);
    status = () => new Response(null, { status: 304 });

    await advance(299_000);

    expect(hook.result.current).toMatchObject(confirmed);
    expect(asked).toBeGreaterThan(55);
  });

  test("is silent after 2 min without an answer, keeps polling, and the next answer ends it", async () => {
    status = fail;
    const hook = follow(job);

    await advance(119_999);
    expect(hook.result.current).toMatchObject(confirmed);
    await advance(1);
    expect(hook.result.current).toMatchObject(inDoubt);

    const polls = asked;
    status = () => statusResponse(job, SNAPSHOT_ID);
    await advance(5_000);

    expect(asked).toBeGreaterThan(polls);
    expect(hook.result.current).toMatchObject(confirmed);
  });

  test("is stale at 2 min while the last request is still pending", async () => {
    status = hang;
    const hook = follow(job);

    await advance(120_000);

    expect(hook.result.current.doubt).not.toBeNull();
  });

  test("says silent at 2 min when a server which failed before now hangs", async () => {
    status = fail;
    const hook = follow(job);
    await advance(100_000);
    status = hang;

    await advance(20_000);

    expect(hook.result.current).toMatchObject(inDoubt);
  });

  // the device slept and performance.now() went on, while no request was made
  test("asks before it says that a run is silent after a sleep", async () => {
    const hook = follow(job);
    await advance(1_000);
    status = hang;
    const now = performance.now.bind(performance);
    const slept = vi.spyOn(performance, "now").mockImplementation(() => now() + 150_000);

    await act(async () => void window.dispatchEvent(new Event("focus")));

    expect(hook.result.current).toMatchObject({ unknown: null, doubt: expect.any(String) });
    await advance(0);
    expect(asked).toBe(2);
    slept.mockRestore();
  });

  test.each([
    ["the flight", () => take(job)],
    [
      "the flight list",
      () => {
        const flight = answer(job) as unknown as FlightList["items"][number];
        receiveFlightList(
          new QueryClient(),
          { has_more: false, items: [flight] },
          nextReadNumber(),
        );
      },
    ],
    [
      "the activity list",
      () => {
        const item = { flight: { id: FLIGHT_ID }, job } as BriefingJobListItem;
        reloadEndedRuns([item], new QueryClient());
      },
    ],
  ])("counts an answer of %s", async (_name, receive) => {
    status = fail;
    const hook = follow(job);
    await advance(119_000);

    act(receive);
    await advance(119_000);
    expect(hook.result.current).toMatchObject(confirmed);
    await advance(1_000);
    expect(hook.result.current).toMatchObject(inDoubt);

    act(receive);
    expect(hook.result.current).toMatchObject(confirmed);
  });

  test.each([
    ["data which is only shown again", (hook: ReturnType<typeof follow>) => hook.rerender()],
    [
      "the activity list with another run",
      () => {
        const other = { ...job, id: "00000000-0000-4000-8000-000000000a09" };
        const item = { flight: { id: FLIGHT_ID }, job: other } as BriefingJobListItem;
        reloadEndedRuns([item], new QueryClient());
      },
    ],
    ["an outdated answer", () => take(job, SNAPSHOT_ID, 0)],
    [
      "the answer to a save",
      () => void receiveSavedFlight(new QueryClient(), answer(job), nextReadNumber()),
    ],
  ])("does not count %s", async (_name, receive) => {
    status = fail;
    const queryClient = new QueryClient();
    const hook = renderHook(() => useBriefingRun(FLIGHT_ID, answer(job)), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    }) as unknown as ReturnType<typeof follow>;
    await advance(119_000);

    act(() => receive(hook));
    await advance(1_000);

    expect(hook.result.current).toMatchObject(inDoubt);
  });

  test("does not count an outdated status answer", async () => {
    take(job, SNAPSHOT_ID, 5);
    const hook = follow(job);

    await advance(120_000);

    expect(hook.result.current).toMatchObject(inDoubt);
  });

  test.each([
    ["back", -3_600_000],
    ["forward", 100_000],
  ])("measures the silence over a device clock which steps %s", async (_name, stepMs) => {
    status = fail;
    const hook = follow(job);
    vi.setSystemTime(Date.now() + stepMs);

    await advance(119_999);
    expect(hook.result.current).toMatchObject(confirmed);
    await advance(1);
    expect(hook.result.current).toMatchObject(inDoubt);
  });

  test("keeps the end over an answer which shows the run as active", async () => {
    const hook = follow(job);
    await advance(PAST_END_MS);

    act(() => take(job, SNAPSHOT_ID, 2));

    expect(hook.result.current).toMatchObject({ unknown: "overdue", doubt: "overdue" });
  });

  test("asks once for focus and visibility of one return", async () => {
    follow(job);
    await advance(PAST_END_MS);
    const polls = asked;
    status = hang;

    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(60_000);

    expect(asked).toBe(polls + 1);
  });

  // the device slept: the server's clock went on, the timers and performance.now() did not
  test("asks before it says that a run ended while the device slept", async () => {
    const hook = follow(job);
    let respond: ((response: Response) => void) | undefined;
    status = () =>
      new Promise<Response>((resolve) => {
        respond = resolve;
      });
    vi.setSystemTime(Date.now() + 600_000);

    await act(async () => void window.dispatchEvent(new Event("focus")));

    expect(asked).toBe(1);
    expect(hook.result.current).toMatchObject({ unknown: null, doubt: expect.any(String) });
    await act(async () => respond?.(statusResponse(job, SNAPSHOT_ID)));
    await advance(0);
    expect(hook.result.current).toMatchObject({ unknown: "overdue", doubt: "overdue" });
  });

  test("asks again when a request from before the doubt fails", async () => {
    const rejects: (() => void)[] = [];
    status = () =>
      new Promise<Response>((resolve) => {
        rejects.push(() => resolve(fail()));
      });
    const hook = follow(job);
    await advance(1_000);
    vi.setSystemTime(Date.now() + 600_000);
    await act(async () => void window.dispatchEvent(new Event("focus")));

    await act(async () => rejects[0]?.());
    await advance(0);
    expect(asked).toBe(2);
    expect(hook.result.current).toMatchObject({ unknown: null, doubt: expect.any(String) });

    await act(async () => rejects[1]?.());
    await advance(0);
    expect(hook.result.current.unknown).toBe("overdue");
  });

  test("is stale at once when a reload finds it past its end", async () => {
    status = hang;
    job = makeRun("running", { enqueued_at: new Date(Date.now() - 420_000).toISOString() });

    const hook = follow(job);

    expect(hook.result.current).toMatchObject({ unknown: null, doubt: expect.any(String) });
    await advance(0);
    expect(asked).toBe(1);
  });

  test("ends at expires_at while offline", async () => {
    const hook = follow(job);
    act(() => setOnline(false));
    await advance(120_000);
    expect(hook.result.current).toMatchObject(inDoubt);

    await advance(239_999);
    expect(hook.result.current.unknown).toBe("silent");
    await advance(1);
    expect(hook.result.current.unknown).toBe("overdue");
  });

  // the answers of the server wait until the test sends them
  function holdStatus() {
    const answers: ((response: Response) => void)[] = [];
    status = () =>
      new Promise<Response>((resolve) => {
        answers.push(resolve);
      });
    return answers;
  }

  test("asks again when a request from before the end is answered after it", async () => {
    const hook = follow(job);
    await advance(386_000);
    const answers = holdStatus();
    await advance(5_000);
    const polls = asked;

    await act(async () => answers[0]?.(statusResponse(job, SNAPSHOT_ID)));
    await advance(0);

    expect(asked).toBe(polls + 1);
    expect(hook.result.current).toMatchObject({ unknown: null, doubt: expect.any(String) });
    await act(async () => answers[1]?.(statusResponse(job, SNAPSHOT_ID)));
    await advance(0);
    expect(hook.result.current.unknown).toBe("overdue");
  });

  test("does not take an answer from before a sleep for the server's clock", async () => {
    const hook = follow(job);
    const answers = holdStatus();
    await advance(1_000);
    const date = new Date().toUTCString();
    vi.setSystemTime(Date.now() + 600_000);

    await act(async () =>
      answers[0]?.(statusResponse(job, SNAPSHOT_ID, '"1"', false, 1, { Date: date })),
    );
    await advance(0);

    expect(hook.result.current).toMatchObject({ unknown: null, doubt: expect.any(String) });
    expect(asked).toBe(2);
  });

  // the device slept, and the timer of the next poll fires before the one of the limit
  test("asks once when the next poll fires first after a sleep", async () => {
    const hook = follow(job);
    await advance(1_000);
    const answers = holdStatus();
    const now = performance.now.bind(performance);
    const slept = vi.spyOn(performance, "now").mockImplementation(() => now() + 150_000);

    await advance(2_000);

    expect(asked).toBe(2);
    expect(hook.result.current).toMatchObject({ unknown: null, doubt: "silent" });
    await act(async () => answers[0]?.(fail()));
    await advance(0);
    expect(asked).toBe(2);
    expect(hook.result.current).toMatchObject(inDoubt);
    slept.mockRestore();
  });

  test("does not repeat the question while offline", async () => {
    const hook = follow(job);
    const answers = holdStatus();
    await advance(1_000);
    vi.setSystemTime(Date.now() + 600_000);
    // the browser knows it before its event arrives
    setOnline(false, { notify: false });

    await act(async () => answers[0]?.(fail()));
    await advance(0);

    expect(asked).toBe(1);
    expect(hook.result.current.unknown).toBe("overdue");
  });

  test("keeps the doubt over an answer after expires_at, and polls on", async () => {
    status = fail;
    const hook = follow(job);
    await advance(359_000);
    status = () => statusResponse(job, SNAPSHOT_ID);

    await advance(5_000);

    expect(hook.result.current).toMatchObject({ unknown: "overdue", doubt: "overdue" });
    const polls = asked;
    await advance(20_000);
    expect(asked).toBe(polls + 4);
    await advance(60_000);
    expect(asked).toBeLessThan(polls + 8);
  });

  test("stays confirmed until 30 s after expires_at when it was never in doubt", async () => {
    const hook = follow(job);

    await advance(389_999);
    expect(hook.result.current).toMatchObject(confirmed);
    await advance(1);

    expect(hook.result.current.doubt).toBe("overdue");
  });

  // the timer of the limit is late, as in a hidden page
  test("calls a run silent at once when its last failure is a few seconds older", async () => {
    status = fail;
    const hook = follow(job);
    await advance(119_000);
    status = hang;
    const now = performance.now.bind(performance);
    const late = vi.spyOn(performance, "now").mockImplementation(() => now() + 37_000);

    await advance(1_000);

    expect(hook.result.current).toMatchObject(inDoubt);
    late.mockRestore();
  });

  // a fresh module, as the tests above have added the window listeners already
  test("latches an offline end for a run which no view has watched", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/briefing-runs");
    const flight = answer(job) as unknown as FlightList["items"][number];
    fresh.receiveFlightList(
      new QueryClient(),
      { has_more: false, items: [flight] },
      fresh.nextReadNumber(),
    );
    act(() => setOnline(false));
    await advance(370_000);
    await act(async () => setOnline(true));

    const hook = renderHook(() => fresh.useBriefingRun(FLIGHT_ID, null), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
      ),
    });

    expect(hook.result.current.doubt).toBe("overdue");
    hook.unmount();
    fresh.resetBriefingRuns();
  });

  async function reconnectAfterOfflineEnd() {
    act(() => setOnline(false));
    await advance(370_000);
    await act(async () => setOnline(true));
    await advance(0);
  }

  test("polls on until the grace has passed when back online, and stays in doubt", async () => {
    const hook = follow(job);
    await reconnectAfterOfflineEnd();
    const polls = asked;

    await advance(10_000);
    expect(asked).toBeGreaterThan(polls);
    expect(hook.result.current).toMatchObject({ unknown: "overdue", doubt: "overdue" });
    status = () => statusResponse(makeRun("expired"), SNAPSHOT_ID, '"2"', true, 2);
    await advance(5_000);

    expect(hook.result.current).toMatchObject({ unknown: null, doubt: null });
    expect(hook.result.current.job?.state).toBe("expired");
  });

  test("stops polling after the grace when the run never ends", async () => {
    follow(job);
    await reconnectAfterOfflineEnd();
    await advance(30_000);
    const polls = asked;

    await advance(60_000);

    expect(asked).toBe(polls);
  });

  test("keeps the doubt of an offline end for a run which nobody watched", async () => {
    follow(job).unmount();
    await reconnectAfterOfflineEnd();

    act(() => take(job, SNAPSHOT_ID, 2));

    expect(follow(job).result.current.doubt).not.toBeNull();
  });

  test("is stale when nobody watched it while it went silent", async () => {
    status = hang;
    follow(job).unmount();
    await advance(120_000);

    expect(follow(job).result.current.doubt).not.toBeNull();
  });
});

describe("a run which only the activity list reports", () => {
  const RUN_ID = "00000000-0000-4000-8000-000000000a01";
  const NEWER_ID = "00000000-0000-4000-8000-000000000a02";
  const AT = "2026-12-26T09:10:00Z";

  function listed(...jobs: BriefingJob[]): BriefingJobListItem[] {
    return jobs.map((job) => ({ flight: { id: FLIGHT_ID, version_floor: 0 }, job }) as never);
  }

  function run(state: BriefingJob["state"], id = RUN_ID, overrides?: Partial<BriefingJob>) {
    const enqueued = id === RUN_ID ? "2026-12-26T09:00:00Z" : "2026-12-26T09:05:00Z";
    return makeRun(state, { id, enqueued_at: enqueued, ...overrides });
  }

  beforeEach(() => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "boom" }, 500)),
    });
  });

  test.each([
    ["failed", "internal_error", "internal_error"],
    ["expired", "lease_expired", null],
  ] as const)("is a confirmed failed refresh at once, when it %s", (state, code, expected) => {
    const view = follow(run("running"));
    const job = run(state, RUN_ID, { error_code: code, finished_at: AT });

    act(() => reloadEndedRuns(listed(job), view.queryClient));

    expect(view.result.current.report).toMatchObject({
      snapshotId: SNAPSHOT_ID,
      refreshFailed: true,
      refreshFailure: { failed_at: AT, error_code: expected },
    });
  });

  test("is no confirmed refresh when it was none", () => {
    const view = follow(run("running", RUN_ID, { trigger: "edit" }));

    act(() =>
      reloadEndedRuns(listed(run("failed", RUN_ID, { trigger: "edit" })), view.queryClient),
    );

    expect(view.result.current.report?.refreshFailure ?? null).toBeNull();
  });

  test("is followed and polled when it is newer and runs", async () => {
    const view = follow(run("running"));
    const job = run("running", NEWER_ID);

    act(() => reloadEndedRuns(listed(job, run("canceled")), view.queryClient));

    expect(view.result.current.job?.id).toBe(NEWER_ID);
    expect(view.result.current.report?.snapshotId).toBe(SNAPSHOT_ID);
    await waitFor(() => expect(client.getConfig().fetch).toHaveBeenCalled(), { timeout: 2_000 });
  });

  test("leaves no briefing current when nothing says how the followed one ended", () => {
    const view = follow(run("running"));

    act(() => reloadEndedRuns(listed(run("running", NEWER_ID)), view.queryClient));

    expect(view.result.current.report?.snapshotId).toBeNull();
  });

  test("is not taken back to an older one", () => {
    const view = follow(run("running", NEWER_ID));

    act(() => reloadEndedRuns(listed(run("running")), view.queryClient));

    expect(view.result.current.job?.id).toBe(NEWER_ID);
  });

  test.each(["running", "failed"] as const)(
    "leaves no briefing current after a success before the %s one",
    (state) => {
      const view = follow(run("running"));

      act(() => reloadEndedRuns(listed(run(state, NEWER_ID), run("succeeded")), view.queryClient));

      expect(view.result.current.job?.id).toBe(NEWER_ID);
      expect(view.result.current.report?.refreshFailure ?? null).toBeNull();
      if (state === "running") {
        expect(view.result.current.report?.snapshotId).toBeNull();
      }
    },
  );

  test("brings no old briefing back with a second failure after a success", () => {
    const view = follow(run("running"));
    const success = run("succeeded");
    const failed = run("failed", NEWER_ID, { finished_at: AT });
    const later = makeRun("failed", {
      id: "00000000-0000-4000-8000-000000000a03",
      enqueued_at: "2026-12-26T09:08:00Z",
      finished_at: AT,
    });

    act(() => reloadEndedRuns(listed(failed, success), view.queryClient));
    act(() => reloadEndedRuns(listed(later, failed, success), view.queryClient));

    expect(view.result.current.report?.snapshotId).toBeNull();
    expect(view.result.current.report?.refreshFailure ?? null).toBeNull();
  });

  test.each([
    ["succeeded", run("succeeded")],
    ["failed", run("failed")],
    ["missing", null],
  ])("leaves no briefing current when the held run, %s, is not listed anymore", (_case, held) => {
    const view = follow(held as BriefingJob);
    expect(view.result.current.report?.snapshotId).toBe(SNAPSHOT_ID);

    act(() =>
      reloadEndedRuns(listed(run("failed", NEWER_ID, { finished_at: AT })), view.queryClient),
    );

    expect(view.result.current.report?.snapshotId).toBeNull();
    expect(view.result.current.report?.refreshFailure ?? null).toBeNull();
  });

  test.each([
    ["failed", "refresh", { failed_at: AT, error_code: "internal_error" }],
    ["expired", "refresh", { failed_at: AT, error_code: null }],
    ["failed", "edit", null],
  ] as const)(
    "keeps the followed run which %s as a %s before a newer one",
    async (state, trigger, expected) => {
      const view = follow(run("running", RUN_ID, { trigger }));
      view.queryClient.setQueryDefaults(FLIGHTS_QUERY_KEY, {
        queryFn: () => Promise.reject(new Error("lost")),
        retry: false,
      });
      view.queryClient.setQueryData(FLIGHTS_QUERY_KEY, { items: [] });
      const failed = run(state, RUN_ID, {
        trigger,
        finished_at: AT,
        error_code: "internal_error",
      });

      act(() => reloadEndedRuns(listed(run("queued", NEWER_ID), failed), view.queryClient));

      expect(view.result.current.job?.id).toBe(NEWER_ID);
      expect(view.result.current.report).toMatchObject({
        refreshFailed: true,
        refreshFailure: expected,
      });
      await act(async () => {});
      expect(getListFailureState()).not.toBeNull();
    },
  );

  test("records the read which fails after it", async () => {
    const view = follow(run("running"));
    view.queryClient.setQueryDefaults(FLIGHTS_QUERY_KEY, {
      queryFn: () => Promise.reject(new Error("lost")),
      retry: false,
    });
    view.queryClient.setQueryData(FLIGHTS_QUERY_KEY, { items: [] });

    act(() => reloadEndedRuns(listed(run("failed")), view.queryClient));
    await act(async () => {});

    expect(getListFailureState()).not.toBeNull();
  });
});

describe("a deleted flight", () => {
  test("leaves neither its cached detail nor its failure", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(flightDetailQueryKey(FLIGHT_ID), answer(makeRun("succeeded")));
    recordFlightOnlineFailure(FLIGHT_ID, "error", "failed");

    forgetFlight(FLIGHT_ID, queryClient);

    expect(queryClient.getQueryData(flightDetailQueryKey(FLIGHT_ID))).toBeUndefined();
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });
});

describe("a session which ends while a request is pending", () => {
  // every request waits for the test, and the flight is cached as the user left it
  function hold() {
    const answers: ((response: Response) => void)[] = [];
    const paths: string[] = [];
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const request = input as Request;
        paths.push(new URL(request.url, window.location.origin).pathname);
        return new Promise<Response>((resolve) => {
          answers.push(resolve);
        });
      }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reply = async (response: Response) => {
      await vi.waitFor(() => expect(answers.length).toBeGreaterThan(0));
      answers.shift()?.(response);
    };
    return { queryClient, paths, reply };
  }

  // the end of a session clears the cache and the stores
  function endSession(queryClient: QueryClient) {
    resetBriefingRuns();
    queryClient.clear();
  }

  const shownRun = () =>
    renderHook(() => useBriefingRun(FLIGHT_ID, null), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
      ),
    }).result.current.report;

  test.each([
    ["a refresh", () => jsonResponse({ flight: answer(makeRun("queued")) }, 202)],
    ["a refresh which fails", () => jsonResponse({ message: "boom" }, 500)],
  ])("drops the answer of %s", async (_name, response) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { queryClient, paths, reply } = hold();
    const request = requestRefresh(FLIGHT_ID, queryClient);

    endSession(queryClient);
    await reply(response());

    await expect(request).rejects.toMatchObject({ status: 401 });
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
    expect(shownRun()).toBeNull();
    expect(paths).toHaveLength(1);
  });

  test("drops the answer of a cancel", async () => {
    const { queryClient, paths, reply } = hold();
    const request = cancelBriefingRun(FLIGHT_ID, makeRun("running").id, queryClient);

    endSession(queryClient);
    await reply(statusResponse(makeRun("canceled"), SNAPSHOT_ID));

    await expect(request).rejects.toMatchObject({ status: 401 });
    expect(shownRun()).toBeNull();
    expect(paths).toHaveLength(1);
  });

  test("records nothing for a read which ends after it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { queryClient, reply } = hold();
    const queryKey = flightDetailQueryKey(FLIGHT_ID);
    let fail: (() => void) | undefined;
    let isHeld = false;
    const queryFn = () =>
      isHeld
        ? new Promise<FlightDetail>((_resolve, reject) => {
            fail = () => reject(new Error("gone"));
          })
        : answer(makeRun("succeeded"));
    await queryClient.prefetchQuery({ queryKey, queryFn });
    isHeld = true;
    const request = requestRefresh(FLIGHT_ID, queryClient);
    await reply(jsonResponse({ message: "boom" }, 500));
    await expect(request).rejects.toThrow();
    await vi.waitFor(() => expect(fail).toBeDefined());

    resetBriefingRuns();
    fail?.();
    await vi.waitFor(() => expect(queryClient.getQueryState(queryKey)?.status).toBe("error"));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    expect(getListFailureState()).toBeNull();
  });
});

describe("the read after a failed refresh", () => {
  test("is not reported as failed while the flight is being read again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({ message: "boom" }, 500)),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queryKey = flightDetailQueryKey(FLIGHT_ID);
    const pending = () => new Promise<never>(() => {});
    let reads = 0;
    const queryFn = () => {
      reads += 1;
      return reads < 3 ? answer(makeRun("succeeded")) : pending();
    };
    let endList: (() => void) | undefined;
    let listReads = 0;
    const listFn = () => {
      listReads += 1;
      return listReads === 1
        ? { has_more: false, items: [] }
        : new Promise<{ has_more: boolean; items: never[] }>((resolve) => {
            endList = () => resolve({ has_more: false, items: [] });
          });
    };
    await queryClient.prefetchQuery({ queryKey, queryFn });
    await queryClient.prefetchQuery({ queryKey: FLIGHTS_QUERY_KEY, queryFn: listFn });
    await expect(requestRefresh(FLIGHT_ID, queryClient)).rejects.toThrow();
    // the flight has been read; the list is still on its way
    await vi.waitFor(() => expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(false));
    expect(reads).toBe(2);

    void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: "all" });
    await vi.waitFor(() => expect(reads).toBe(3));
    endList?.();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    await queryClient.cancelQueries();
  });
});

describe("a session which changes while a flight is shown", () => {
  test("polls the new run and lets its limit pass", async () => {
    vi.useFakeTimers();
    let polls = 0;
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => {
        polls += 1;
        return new Response(null, { status: 304 });
      }),
    });
    const queryClient = new QueryClient();
    const first = answer(makeRun("running"));
    const hook = renderHook(({ shown }) => useBriefingRun(FLIGHT_ID, shown), {
      initialProps: { shown: first },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    });
    const next = answer(makeRun("running", { id: "00000000-0000-4000-8000-000000000a09" }));

    act(() => {
      resetBriefingRuns();
      hook.rerender({ shown: next });
    });
    await advance(1_000);
    expect(polls).toBe(1);
    await advance(120_000);

    expect(hook.result.current.unknown).toBe("silent");
    vi.useRealTimers();
  });
});

describe("a failed read and the flight list", () => {
  const item = (job: BriefingJob, sequence: number, floor: number) => ({
    ...answer(job, null, sequence),
    latest_snapshot_id: null,
    version_floor: floor,
  });

  test.each([
    ["says the same", makeRun("failed"), 1, 0, null],
    ["has raised the floor", makeRun("failed"), 1, 1, "error"],
    [
      "tells of another run",
      makeRun("running", { id: "00000000-0000-4000-8000-000000000a09" }),
      2,
      0,
      "error",
    ],
  ])("clears it only when the list %s", (_case, job, sequence, floor, state) => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(flightDetailQueryKey(FLIGHT_ID), {
      ...answer(makeRun("failed"), null),
      version_floor: 0,
    });
    take(makeRun("failed"), null);
    recordFlightOnlineFailure(FLIGHT_ID, "error", "no");

    receiveFlightList(
      queryClient,
      { items: [item(job, sequence, floor)], has_more: false } as unknown as FlightList,
      nextReadNumber(),
    );

    expect(getFlightFailureState(FLIGHT_ID)?.kind ?? null).toBe(state);
  });
});

describe("a return to the tab while the reads after a save are pending", () => {
  test("does not count the successful read of a closed flight as failed", async () => {
    const queryClient = new QueryClient();
    const detailKey = flightDetailQueryKey(FLIGHT_ID);
    const answerLists: Array<() => void> = [];
    queryClient.setQueryDefaults(FLIGHTS_QUERY_KEY, {
      queryFn: ({ queryKey }) =>
        queryKey.length > 1
          ? Promise.resolve({ id: FLIGHT_ID })
          : new Promise((resolve) => answerLists.push(() => resolve({ items: [] }))),
      retry: false,
    });
    queryClient.setQueryData(FLIGHTS_QUERY_KEY, { items: [] });
    queryClient.setQueryData(detailKey, { id: FLIGHT_ID });

    await readAfterProfileSave(queryClient);
    await vi.waitFor(() => expect(queryClient.getQueryState(detailKey)?.dataUpdateCount).toBe(2));
    readFlightsAgain(queryClient);
    await vi.waitFor(() => expect(answerLists).toHaveLength(2));
    answerLists[1]?.();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(queryClient.getQueryState(detailKey)?.isInvalidated).toBe(true);
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });
});

describe("a save", () => {
  const saved = () => ({
    ...answer(makeRun("succeeded"), SNAPSHOT_ID),
    title: "New name",
    version_floor: 0,
  });
  const cachedDetail = () => ({ ...saved(), title: "Old name" });

  test("writes nothing once the session has ended while its reads are canceled", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse(saved())),
    });
    const queryClient = new QueryClient();
    queryClient.setQueryData(flightDetailQueryKey(FLIGHT_ID), cachedDetail());
    void queryClient.prefetchQuery({
      queryKey: flightDetailQueryKey(FLIGHT_ID),
      queryFn: () => new Promise<never>(() => {}),
    });
    vi.spyOn(queryClient, "cancelQueries").mockImplementation(async () => endSession());

    await expect(saveFlight(FLIGHT_ID, { title: "New name" }, queryClient)).rejects.toThrow(
      SessionEndedError,
    );

    const cached = queryClient.getQueryData<FlightDetail>(flightDetailQueryKey(FLIGHT_ID));
    expect(cached?.title).toBe("Old name");
    // nor is the saved name kept for later answers
    expect(receiveFlight(new QueryClient(), cachedDetail(), 0).flight.title).toBe("Old name");
  });

  test("records no failure for the reads which a second unanswered save has canceled", async () => {
    vi.useFakeTimers();
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(() => new Promise<Response>(() => {})),
    });
    const queryClient = new QueryClient();
    take(makeRun("succeeded"));
    queryClient.setQueryDefaults(flightDetailQueryKey(FLIGHT_ID), {
      queryFn: () => new Promise<never>(() => {}),
    });
    queryClient.setQueryData(flightDetailQueryKey(FLIGHT_ID), cachedDetail());
    queryClient.setQueryDefaults(FLIGHTS_QUERY_KEY, {
      queryFn: () => new Promise<never>(() => {}),
    });
    queryClient.setQueryData(FLIGHTS_QUERY_KEY, { items: [], has_more: false });

    await readAfterUnclearSave(FLIGHT_ID, queryClient);
    await advance(0);
    // the reads of the second start later than those of the first end
    const cancel = queryClient.cancelQueries.bind(queryClient);
    vi.spyOn(queryClient, "cancelQueries").mockImplementation(async (...args) => {
      await cancel(...args);
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    const second = readAfterUnclearSave(FLIGHT_ID, queryClient);
    await advance(100);
    await second;

    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    expect(getListFailureState()).toBeNull();
  });
});

describe("a read which was pending while a newer run of a flight without a briefing came in", () => {
  test("is followed by exactly one more read", async () => {
    vi.useFakeTimers();
    const old = { ...answer(makeRun("failed"), null, 3), version_floor: 0 };
    const newer = makeRun("running", { id: "00000000-0000-4000-8000-000000000a09" });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queryClient = new QueryClient();
    const read = vi.fn(async () => {
      await gate;
      return receiveFlight(queryClient, old, nextReadNumber()).flight;
    });
    queryClient.setQueryDefaults(flightDetailQueryKey(FLIGHT_ID), { queryFn: read });
    queryClient.setQueryData(flightDetailQueryKey(FLIGHT_ID), old);
    void queryClient.refetchQueries({ queryKey: flightDetailQueryKey(FLIGHT_ID) });

    receiveFlightList(
      queryClient,
      {
        items: [{ ...answer(newer, null, 6), latest_snapshot_id: null, version_floor: 0 }],
        has_more: false,
      } as unknown as FlightList,
      nextReadNumber(),
    );
    release();
    await advance(1_000);
    await advance(1_000);

    expect(read).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("saves and reads", () => {
  const DETAIL_KEY = flightDetailQueryKey(FLIGHT_ID);
  let patches: Array<(response: Response) => void>;

  function flight(overrides: Partial<FlightDetail> = {}): FlightDetail {
    return {
      ...answer(makeRun("succeeded")),
      title: "before",
      latest_snapshot: {
        id: SNAPSHOT_ID,
        findings: [],
      } as unknown as FlightDetail["latest_snapshot"],
      etd_utc: "2026-12-26T10:00:00Z",
      version_floor: 0,
      ...overrides,
    };
  }

  const listOf = (detail: FlightDetail): FlightList => ({
    has_more: false,
    items: [{ ...detail, latest_snapshot_id: SNAPSHOT_ID } as unknown as FlightList["items"][0]],
  });

  function serve(reply: (request: Request) => Response | Promise<Response>) {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async (input: RequestInfo | URL) => reply(input as Request)),
    });
  }

  function servePatches() {
    patches = [];
    serve(
      () =>
        new Promise<Response>((resolve) => {
          patches.push(resolve);
        }),
    );
  }

  function watch(queryClient: QueryClient, shown: FlightDetail | null) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    return renderHook(() => useBriefingRun(FLIGHT_ID, shown), { wrapper }).result;
  }

  test("a first list read which is pending when a save is answered stores nothing", async () => {
    const queryClient = new QueryClient();
    const early = deferred<FlightList>();
    let reads = 0;
    const saved = flight({ title: "after", briefing_sequence: 2, etd_utc: "2026-12-26T11:00:00Z" });
    // a mounted list whose first read is pending
    const stop = new QueryObserver(queryClient, {
      queryKey: FLIGHTS_QUERY_KEY,
      queryFn: () => {
        reads += 1;
        return reads === 1 ? early.promise : Promise.resolve(listOf(saved));
      },
    }).subscribe(() => {});
    serve(() => jsonResponse(saved));

    await saveFlight(FLIGHT_ID, { etd_utc: saved.etd_utc }, queryClient);
    early.resolve(listOf(flight()));
    await new Promise((resolve) => setTimeout(resolve));

    expect(queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items[0].etd_utc).toBe(
      saved.etd_utc,
    );
    stop();
  });

  test("a save reads nothing for what its own answer brought", async () => {
    const queryClient = new QueryClient();
    receiveFlight(queryClient, flight(), nextReadNumber());
    queryClient.setQueryData(DETAIL_KEY, flight());
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    serve(() => jsonResponse(flight({ briefing_sequence: 2, latest_snapshot: undefined })));

    await saveFlight(FLIGHT_ID, { etd_utc: "2026-12-26T11:00:00Z" }, queryClient);

    // only reads of outdated data carry a predicate
    expect(invalidate.mock.calls.filter(([filters]) => filters?.predicate)).toEqual([]);
  });

  test("a saved flight carries the weather deadline of its briefing into the list", async () => {
    const queryClient = new QueryClient();
    receiveFlight(queryClient, flight(), nextReadNumber());
    queryClient.setQueryData(FLIGHTS_QUERY_KEY, listOf(flight()));
    const check = (id: string, checkCode: string, rating: string, staleAt: string) => ({
      id,
      kind: "check",
      check_code: checkCode,
      rating,
      stale_at: staleAt,
      exceeds_red: false,
    });
    const saved = flight({
      briefing_sequence: 2,
      latest_snapshot: {
        id: SNAPSHOT_ID,
        checked_in_time: true,
        findings: [
          check("f-day", "daylight", "green", "2026-12-26T08:00:00Z"),
          check("f-cig", "ceiling", "unknown", "2026-12-26T08:30:00Z"),
          check("f-xw", "crosswind", "amber", "2026-12-26T09:30:00Z"),
          check("f-vis", "visibility", "green", "2026-12-26T09:10:00Z"),
        ],
      } as unknown as FlightDetail["latest_snapshot"],
    });
    serve(() => jsonResponse(saved));

    await saveFlight(FLIGHT_ID, { etd_utc: "2026-12-26T11:00:00Z" }, queryClient);

    const [item] = queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items ?? [];
    expect(item.earliest_stale_at).toBe("2026-12-26T09:10:00Z");
    expect(item.checked_in_time).toBe(true);
  });

  test("the answer to a refresh is in the list without another read", async () => {
    const queryClient = new QueryClient();
    receiveFlight(queryClient, flight(), nextReadNumber());
    queryClient.setQueryData(FLIGHTS_QUERY_KEY, listOf(flight()));
    const running = makeRun("queued");
    serve(() =>
      jsonResponse(
        {
          flight: flight({ briefing_job: running, briefing_sequence: 2, refreshing: true }),
          already_running: false,
        },
        202,
      ),
    );

    await requestRefresh(FLIGHT_ID, queryClient);

    const item = queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items[0];
    expect(item?.briefing_job).toEqual(running);
    expect(item?.briefing_sequence).toBe(2);
  });

  test("of two overlapping saves the later sent one counts, also when answered first", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(DETAIL_KEY, flight());
    queryClient.setQueryData(FLIGHTS_QUERY_KEY, listOf(flight()));
    servePatches();
    const first = saveFlight(FLIGHT_ID, { title: "first" }, queryClient);
    const second = saveFlight(FLIGHT_ID, { title: "second" }, queryClient);
    await vi.waitFor(() => expect(patches).toHaveLength(2));

    patches[1](jsonResponse(flight({ title: "second" })));
    await second;
    patches[0](jsonResponse(flight({ title: "first" })));
    await first;

    expect(queryClient.getQueryData<FlightDetail>(DETAIL_KEY)?.title).toBe("second");
    expect(queryClient.getQueryData<FlightList>(FLIGHTS_QUERY_KEY)?.items[0].title).toBe("second");
  });

  test("an unanswered save ends the GREEN also of a flight whose run the app does not hold", async () => {
    const queryClient = new QueryClient();
    serve(() => jsonResponse(flight()));
    const early = nextReadNumber();

    await readAfterUnclearSave(FLIGHT_ID, queryClient);

    // the first view of data from before the save
    const run = watch(queryClient, flight());
    expect(run.current.report?.isReadDue).toBe(true);
    act(() => void receiveFlight(queryClient, flight(), early));
    expect(run.current.report?.isReadDue).toBe(true);
    act(() => void receiveFlight(queryClient, flight(), nextReadNumber()));
    expect(run.current.report?.isReadDue).toBe(false);
  });

  test("cached data which was never read since a profile save has no GREEN", async () => {
    const queryClient = new QueryClient();
    await readAfterProfileSave(queryClient);

    const run = watch(queryClient, flight());

    expect(run.current.report?.isReadDue).toBe(true);
  });

  test("a late answer with a higher sequence does not undo what a later read said", () => {
    const queryClient = new QueryClient();
    const early = nextReadNumber();
    const run = watch(queryClient, null);
    act(
      () =>
        void receiveFlight(
          queryClient,
          flight({ changed_profiles: ["personal_minima"] }),
          nextReadNumber(),
        ),
    );

    act(() => void receiveFlight(queryClient, flight({ briefing_sequence: 2 }), early));

    expect(run.current.report?.changedProfiles).toEqual(["personal_minima"]);
  });
});

describe("a read after an unanswered save", () => {
  test("is made for the later of two only", async () => {
    client.setConfig({
      baseUrl: window.location.origin,
      fetch: vi.fn(async () => jsonResponse({})),
    });
    const queryClient = new QueryClient();
    const read = vi.fn(async () => answer(makeRun("succeeded")));
    queryClient.setQueryDefaults(flightDetailQueryKey(FLIGHT_ID), { queryFn: read });
    queryClient.setQueryData(flightDetailQueryKey(FLIGHT_ID), answer(makeRun("succeeded")));

    await Promise.all([
      readAfterUnclearSave(FLIGHT_ID, queryClient),
      readAfterUnclearSave(FLIGHT_ID, queryClient),
    ]);

    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("a run which is taken in offline", () => {
  test("has ended by the latest known time, also with the device clock set back", () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now + 10 * 60_000);
    latestNowMs(Date.now());
    vi.setSystemTime(now);
    setOnline(false);
    const job = makeRun("running");
    const queryClient = new QueryClient();
    take(job);

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useBriefingRun(FLIGHT_ID, null), { wrapper });

    expect(result.current.doubt).toBe("overdue");
    setOnline(true);
    vi.useRealTimers();
  });
});

describe("a run which the app does not hold", () => {
  test("is never shown without the read which a profile save made due", async () => {
    const queryClient = new QueryClient();
    await readAfterProfileSave(queryClient);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const shown = answer(makeRun("succeeded"));
    const seen: (boolean | undefined)[] = [];

    renderHook(() => seen.push(useBriefingRun(FLIGHT_ID, shown).report?.isReadDue), { wrapper });

    expect(seen[0]).toBe(true);
  });
});

describe("the reads which were pending when a save was answered", () => {
  test.each([false, true])(
    "are made once more, each once (another save unanswered meanwhile: %s)",
    async (isUnclear) => {
      const queryClient = new QueryClient();
      const reads = { detail: 0, flights: 0, activity: 0 };
      const keys = {
        detail: flightDetailQueryKey(FLIGHT_ID),
        flights: FLIGHTS_QUERY_KEY,
        activity: ACTIVITY_QUERY_KEY,
      };
      const stops = (Object.keys(keys) as (keyof typeof keys)[]).map((name) =>
        new QueryObserver(queryClient, {
          queryKey: keys[name],
          queryFn: () => {
            reads[name] += 1;
            return new Promise<never>(() => {});
          },
        }).subscribe(() => {}),
      );
      let release = () => {};
      client.setConfig({
        baseUrl: window.location.origin,
        fetch: vi.fn(
          () =>
            new Promise<Response>((resolve) => {
              release = () =>
                resolve(jsonResponse({ ...answer(makeRun("succeeded")), version_floor: 0 }));
            }),
        ),
      });
      const save = saveFlight(FLIGHT_ID, { etd_utc: "2026-12-26T11:00:00Z" }, queryClient);
      await vi.waitFor(() => expect(client.getConfig().fetch).toHaveBeenCalled());
      if (isUnclear) {
        await readAfterUnclearSave(FLIGHT_ID, queryClient);
      }
      const before = { ...reads };

      release();
      await save;
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(reads).toEqual({
        detail: before.detail + 1,
        flights: before.flights + 1,
        activity: before.activity + 1,
      });
      for (const stop of stops) {
        stop();
      }
    },
  );
});
