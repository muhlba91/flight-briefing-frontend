import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { BriefingJob, FlightDetail } from "@/api";
import { client } from "@/api/client.gen";
import { subscribeUnauthorized } from "@/lib/api-client";
import {
  cancelBriefingRun,
  pauseSignedOutRuns,
  receiveFlight,
  resumeBriefingRun,
  resumeSignedOutRuns,
  useBriefingRun,
} from "@/lib/briefing-runs";
import { getFlightFailureState, recordFlightOnlineFailure } from "@/lib/briefing-trust";
import { flightDetailQueryKey } from "@/lib/query-keys";
import { jsonResponse, makeRun, statusResponse } from "@/test/runs";

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000801";

type Reply = () => Response;

let requests: Array<{ atMs: number; ifNoneMatch: string | null }>;
let reply: Reply;
let startedMs: number;

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}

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
  } as FlightDetail;
}

// a server answer which a query of the app takes in
function take(job: BriefingJob, snapshotId?: string | null, sequence?: number) {
  receiveFlight(new QueryClient(), answer(job, snapshotId, sequence));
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

  test("keeps a session failure when the 2 min limit passes", async () => {
    recordFlightOnlineFailure(FLIGHT_ID, "unauthorized", "signed out", { source: "fetch" });
    follow(makeRun("running"));

    await advance(120_000);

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

  test("polls again after a 401 on a new sign-in, with the same limit", async () => {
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
    await advance(60_000);
    expect(hook.result.current.unknown).toBe(true);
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

  test("reports an unknown result after 2 min, marks the run overdue and stops polling", async () => {
    const hook = follow(makeRun("running"));

    await advance(119_999);
    expect(hook.result.current.unknown).toBe(false);
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();

    await advance(1);
    expect(hook.result.current.unknown).toBe(true);
    expect(hook.result.current.overdue).toBe(true);
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();

    const polls = requests.length;
    await advance(60_000);
    expect(requests).toHaveLength(polls);
  });

  test.each([
    ["focus", () => window.dispatchEvent(new Event("focus"))],
    ["a manual check", () => resumeBriefingRun(FLIGHT_ID)],
  ])("resumes the same run on %s", async (_name, resume) => {
    const hook = follow(makeRun("running"));
    await advance(120_000);
    const polls = requests.length;

    await act(async () => {
      resume();
    });
    await advance(0);

    expect(hook.result.current.unknown).toBe(false);
    expect(requests).toHaveLength(polls + 1);
    await advance(2_000);
    expect(requests.length).toBeGreaterThan(polls + 1);
    expect(hook.result.current.overdue).toBe(true);
  });

  const queuedLongAgo = () =>
    makeRun("running", { enqueued_at: new Date(Date.now() - 121_000).toISOString() });

  test("measures the limit from the time the run was queued", async () => {
    const job = queuedLongAgo();
    reply = () => statusResponse(job, SNAPSHOT_ID);
    const hook = follow(job);

    await advance(60_000);

    expect(hook.result.current.unknown).toBe(true);
    expect(hook.result.current.overdue).toBe(true);
    expect(requests).toHaveLength(1);
  });

  test("reports an unknown result when the check after the limit fails", async () => {
    reply = () => jsonResponse({ message: "broken" }, 500);
    const hook = follow(queuedLongAgo());

    await advance(60_000);

    expect(hook.result.current.unknown).toBe(true);
    expect(requests).toHaveLength(1);
  });

  test.each([
    [
      "rewatch",
      (job: BriefingJob) => {
        const first = follow(job);
        first.unmount();
        vi.setSystemTime(Date.now() + 180_000);
        return follow(job);
      },
    ],
    [
      "online",
      (job: BriefingJob) => {
        const hook = follow(job);
        act(() => setOnline(false));
        vi.setSystemTime(Date.now() + 180_000);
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
    expect(hook.result.current.unknown).toBe(false);
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    expect(requests).toHaveLength(1);
  });

  test("resumes on a visible page, not on a hidden one", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const hook = follow(makeRun("running"));
    await advance(120_000);
    const polls = requests.length;

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(0);
    expect(hook.result.current.unknown).toBe(true);
    expect(requests).toHaveLength(polls);

    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(0);
    expect(hook.result.current.unknown).toBe(false);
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

  test("keeps a degradation until a newer snapshot confirms the briefing", async () => {
    recordFlightOnlineFailure(FLIGHT_ID, "error", "failed", {
      source: "refresh",
      snapshotIdAtFailure: SNAPSHOT_ID,
    });

    take(makeRun("succeeded"), SNAPSHOT_ID);
    expect(getFlightFailureState(FLIGHT_ID)).not.toBeNull();

    take(makeRun("succeeded"), "00000000-0000-4000-8000-000000000802", 2);
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });

  test("keeps the passed limit over another answer about the run, but not for a new run", async () => {
    const job = makeRun("running");
    const hook = follow(job);
    act(() => setOnline(false));
    await advance(120_000);
    expect(hook.result.current.overdue).toBe(true);

    act(() => take(job, SNAPSHOT_ID, 2));
    expect(hook.result.current.overdue).toBe(true);

    act(() =>
      take(makeRun("running", { id: "00000000-0000-4000-8000-000000000a09" }), SNAPSHOT_ID, 3),
    );
    expect(hook.result.current.overdue).toBe(false);
  });

  test("asks at once when online again, and the limit timer stays", async () => {
    const hook = follow(makeRun("running"));
    act(() => setOnline(false));
    await advance(30_000);

    act(() => setOnline(true));
    await advance(0);

    expect(requests).toHaveLength(1);
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
    await advance(90_000);
    expect(hook.result.current.overdue).toBe(true);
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
    await advance(120_000);
    expect(hook.result.current.overdue).toBe(true);
    return hook;
  }

  test.each([
    ["a status check", async () => resumeBriefingRun(FLIGHT_ID)],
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

    expect(hook.result.current.overdue).toBe(true);
  });

  test("stays passed over unmount and remount", async () => {
    (await passLimit()).unmount();

    expect(follow(job).result.current.overdue).toBe(true);
  });

  test("passes while the run is not watched", async () => {
    follow(job).unmount();
    await advance(120_000);
    const polls = asked;

    const hook = follow(job);

    expect(hook.result.current.overdue).toBe(true);
    await advance(0);
    expect(asked).toBe(polls + 1);
  });

  test("leaves an earlier failure as it is, also when the run is canceled", async () => {
    recordFlightOnlineFailure(FLIGHT_ID, "error", "busy", {
      source: "refresh",
      snapshotIdAtFailure: SNAPSHOT_ID,
    });
    const failure = getFlightFailureState(FLIGHT_ID);
    await passLimit();

    act(() => take({ ...job, state: "canceled" }, SNAPSHOT_ID, 2));

    expect(getFlightFailureState(FLIGHT_ID)).toBe(failure);
  });

  test("is not moved by a device clock which steps forward", async () => {
    const hook = follow(job);
    vi.setSystemTime(Date.now() + 3_600_000);

    await advance(3_000);

    expect(asked).toBe(2);
    expect(hook.result.current.unknown).toBe(false);
  });

  test.each([401, 404])("is unknown without a request after a %i", async (code) => {
    answerWith(() => jsonResponse({ message: "gone" }, code));
    const first = follow(job);
    await advance(1_000);
    first.unmount();
    await advance(120_000);

    const hook = follow(job);
    await advance(0);

    expect(hook.result.current.unknown).toBe(true);
    expect(asked).toBe(1);
  });

  test("reads the flight and the list once after it finished", async () => {
    const hook = follow(job);
    const reads = [flightDetailQueryKey(FLIGHT_ID), ["flights"]].map((queryKey) => {
      const queryFn = vi.fn(async () =>
        queryKey.length === 1
          ? { items: [{ id: FLIGHT_ID, latest_snapshot_id: SNAPSHOT_ID }] }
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
    await advance(120_000);

    act(() => pauseSignedOutRuns());

    expect(hook.result.current).toMatchObject({ unknown: true, signedOut: true });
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
    await advance(120_000);
    act(() => pauseSignedOutRuns());
    const polls = asked;

    await act(async () => resumeSignedOutRuns());
    await advance(0);

    expect(asked).toBe(polls + 1);
    expect(hook.result.current).toMatchObject({ unknown: false, overdue: true });
  });

  test("is not polled and keeps its limit on focus", async () => {
    const hook = follow(job);
    await advance(120_000);
    act(() => pauseSignedOutRuns());
    const polls = asked;

    await act(async () => void window.dispatchEvent(new Event("focus")));
    await advance(3_000);

    expect(hook.result.current).toMatchObject({ unknown: true, signedOut: true });
    expect(asked).toBe(polls);
  });
});
