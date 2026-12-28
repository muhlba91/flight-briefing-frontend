import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { BriefingJob, Finding, FlightSummary } from "@/api";
import { client } from "@/api/client.gen";
import { getEffectiveFindingRating, useDeviceClock } from "@/components/aviation/staleness";
import {
  deviceClockLagMs,
  latestNowMs,
  recheckCorrectedClock,
  resetServerTime,
  serverNowMs,
  subscribeSessionRecheck,
} from "@/lib/api-client";
import { resolveFlightTrust } from "@/lib/briefing-trust";
import { makeRun } from "@/test/runs";

const SERVER = Date.parse("2026-12-26T12:00:00Z");
const MINUTE = 60_000;

// the device clock and the one which setting it does not move
let device = SERVER;
let elapsed = 1_000;

beforeEach(() => {
  device = SERVER;
  elapsed = 1_000;
  vi.spyOn(Date, "now").mockImplementation(() => device);
  vi.spyOn(performance, "now").mockImplementation(() => elapsed);
});

afterEach(() => {
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
  vi.restoreAllMocks();
});

async function hearFromServer(atMs = SERVER) {
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(
      async () => new Response("{}", { headers: { Date: new Date(atMs).toUTCString() } }),
    ),
  });
  await client.get({ url: "/api/health" });
}

function pass(ms: number) {
  device += ms;
  elapsed += ms;
}

// a request which is sent now and answered when the test says so
async function send() {
  let answer: (atMs: number) => void = () => {};
  const fetch = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        answer = (atMs) =>
          resolve(new Response("{}", { headers: { Date: new Date(atMs).toUTCString() } }));
      }),
  );
  client.setConfig({ baseUrl: window.location.origin, fetch });
  const done = client.get({ url: "/api/health" });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  return async (atMs: number) => {
    answer(atMs);
    await done;
  };
}

const green = (staleAtMs: number) =>
  ({
    kind: "check",
    rating: "green",
    stale_at: new Date(staleAtMs).toISOString(),
  }) as Finding;

const ratingAt = (staleAtMs: number, deviceMs: number) =>
  getEffectiveFindingRating(green(staleAtMs), new Date(deviceMs)).rating;

const listed = (job: BriefingJob | null) =>
  ({
    id: "clock-flight",
    briefing_sequence: 1,
    briefing_job: job,
    refresh_failed: false,
    refresh_failure: null,
    changed_profiles: [],
    version_floor: 0,
    latest_snapshot_id: "snapshot",
    latest_snapshot_created_at: new Date(SERVER).toISOString(),
    oldest_input_at: new Date(SERVER).toISOString(),
    auto_direction: { rating: "green" },
    earliest_green_stale_at: new Date(SERVER + 60 * MINUTE).toISOString(),
  }) as unknown as FlightSummary;

describe("the latest known time", () => {
  test("is the device clock before the server has answered", () => {
    expect(latestNowMs(SERVER - MINUTE)).toBe(SERVER - MINUTE);
    expect(serverNowMs(SERVER)).toBe(SERVER);
    expect(deviceClockLagMs()).toBe(0);
  });

  test("keeps an ended GREEN ended when the device clock is set back offline", async () => {
    await hearFromServer();
    pass(20 * MINUTE);
    expect(ratingAt(SERVER + 10 * MINUTE, device)).toBe("purple");

    device = SERVER;

    expect(ratingAt(SERVER + 10 * MINUTE, device)).toBe("purple");
    expect(deviceClockLagMs()).toBe(20 * MINUTE);
  });

  test("keeps it ended when a lagging device clock jumps forward and the reading is old", async () => {
    device = SERVER - 10 * MINUTE;
    await hearFromServer();
    const oldReading = device;
    expect(ratingAt(SERVER - MINUTE, oldReading)).toBe("purple");

    // corrected, and the next answer finds no offset any more
    device = SERVER + 1_000;
    elapsed += 1_000;
    await hearFromServer(SERVER + 1_000);

    expect(ratingAt(SERVER - MINUTE, oldReading)).toBe("purple");
    // within the second which the answer leaves open
    expect(deviceClockLagMs()).toBe(1_000);
  });

  test("keeps an ended GREEN ended when the device slept while an answer was on its way", async () => {
    device = SERVER - MINUTE;
    await hearFromServer();
    const answer = await send();
    device += 20_000;
    expect(ratingAt(SERVER + 15_000, device)).toBe("purple");

    await answer(SERVER);

    expect(ratingAt(SERVER + 15_000, device)).toBe("purple");
  });

  test("finds no lag after a sleep which only the device clock counted", async () => {
    await hearFromServer();
    device += 3 * 60 * MINUTE;
    elapsed += MINUTE;

    expect(deviceClockLagMs()).toBe(0);
    expect(latestNowMs(device)).toBe(device);
  });

  test("shows no clock behind for a reading from before a sleep and newer data", async () => {
    await hearFromServer();
    const oldReading = device;
    pass(3 * 60 * MINUTE);
    await hearFromServer(device);
    const summary = {
      ...listed(null),
      latest_snapshot_created_at: new Date(device).toISOString(),
      oldest_input_at: new Date(device).toISOString(),
      earliest_green_stale_at: new Date(device + 60 * MINUTE).toISOString(),
    };

    const trust = resolveFlightTrust({
      flightId: summary.id,
      summary,
      nowMs: oldReading,
      isOffline: false,
    });

    expect(trust.isClockBehind).toBe(false);
    expect(trust.forceStale).toBe(false);
  });

  test("does not revive an overdue run when the device clock is set back offline", async () => {
    await hearFromServer();
    const job = makeRun("running", { expires_at: new Date(SERVER + 6 * MINUTE).toISOString() });
    pass(20 * MINUTE);
    device = SERVER;

    const trust = resolveFlightTrust({
      flightId: "clock-flight",
      summary: listed(job),
      nowMs: device,
      isOffline: true,
    });

    expect(trust.isRunInDoubt).toBe(true);
    expect(trust.isClockBehind).toBe(true);
    expect(trust.canShowGreen).toBe(false);
  });

  test("never goes back after a sleep, when the device clock is then set back offline", async () => {
    await hearFromServer();
    // asleep, only the device clock counted
    device += 3 * 60 * MINUTE;
    expect(ratingAt(SERVER + 10 * MINUTE, device)).toBe("purple");

    device = SERVER;

    expect(ratingAt(SERVER + 10 * MINUTE, device)).toBe("purple");
  });

  test("does not count a reading from before the device clock was corrected", async () => {
    device = SERVER + 180 * MINUTE;
    const oldReading = device;
    await hearFromServer();
    expect(latestNowMs(oldReading)).toBe(oldReading);

    device = SERVER;
    await hearFromServer();

    expect(serverNowMs(oldReading)).toBe(SERVER);
    expect(latestNowMs(oldReading)).toBe(SERVER + 1_000);
  });

  test("lets a run go on online with a device clock well ahead", async () => {
    device = SERVER + 20 * MINUTE;
    await hearFromServer();
    const job = makeRun("running", { expires_at: new Date(SERVER + 6 * MINUTE).toISOString() });

    const trust = resolveFlightTrust({
      flightId: "clock-flight",
      summary: listed(job),
      nowMs: device,
      isOffline: false,
    });

    expect(trust.isRunInDoubt).toBe(false);
  });

  test("starts anew with an answer of the server and with a reset", async () => {
    await hearFromServer();
    device += 3 * 60 * MINUTE;
    latestNowMs(device);

    device = SERVER + MINUTE;
    await hearFromServer(SERVER + MINUTE);
    // no later than the answer allows, whose `Date` has whole seconds
    expect(latestNowMs(device)).toBe(SERVER + MINUTE + 1_000);

    latestNowMs(SERVER + 60 * MINUTE);
    resetServerTime();
    expect(latestNowMs(SERVER)).toBe(SERVER);
  });
});

describe("the latest known time after a sleep", () => {
  const HOUR = 60 * MINUTE;

  test("moves on when the device clock is then set back offline", async () => {
    await hearFromServer();
    // asleep, only the device clock counted
    device += 3 * HOUR;
    latestNowMs(device);
    device -= 3 * HOUR;
    pass(2 * HOUR);

    expect(ratingAt(SERVER + 4 * HOUR, device)).toBe("purple");
    expect(deviceClockLagMs()).toBe(3 * HOUR);
  });

  test("shows no lag once a clock which was ahead is set right online and answered", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSessionRecheck(listener);
    device = SERVER + 3 * HOUR;
    await hearFromServer();
    latestNowMs(device);
    device = SERVER;

    recheckCorrectedClock();
    expect(listener).toHaveBeenCalledTimes(1);
    await hearFromServer();

    expect(deviceClockLagMs()).toBeLessThanOrEqual(1_000);
    unsubscribe();
  });

  test.each([
    ["a normal session", async () => pass(HOUR)],
    [
      "a normal sleep",
      async () => {
        device += 3 * HOUR;
        latestNowMs(device);
      },
    ],
    [
      "a late answer",
      async () => {
        const answer = await send();
        pass(20_000);
        await answer(SERVER);
      },
    ],
  ])("shows no lag after %s", async (_, happen) => {
    await hearFromServer();
    latestNowMs(device);

    await happen();
    latestNowMs(device);
    pass(MINUTE);

    expect(deviceClockLagMs()).toBeLessThanOrEqual(1_000);
  });
});

describe("an answer of the server", () => {
  test("which comes late, after a newer one, does not bring an ended GREEN back", async () => {
    device = SERVER - MINUTE;
    const answerEarlier = await send();
    pass(20_000);
    await hearFromServer(SERVER + 20_000);
    expect(ratingAt(SERVER + 10_000, device)).toBe("purple");

    pass(5_000);
    await answerEarlier(SERVER);

    expect(serverNowMs(device)).toBe(SERVER + 25_000);
    expect(ratingAt(SERVER + 10_000, device)).toBe("purple");
  });

  test("which was slow keeps the known time, within what it proves", async () => {
    device = SERVER - MINUTE;
    await hearFromServer();
    const answer = await send();
    pass(20_000);

    await answer(SERVER);

    expect(serverNowMs(device)).toBe(SERVER + 20_000);
    expect(deviceClockLagMs()).toBe(MINUTE);
  });

  test("raises a known time which is below what it proves", async () => {
    await hearFromServer();

    await hearFromServer(SERVER + 5_000);

    expect(serverNowMs(device)).toBe(SERVER + 5_000);
  });

  test.each([
    ["a lagging", -10 * MINUTE],
    ["a leading", 10 * MINUTE],
    ["an exact", 0],
  ])("gives the server's time to %s device clock over a session", async (_, offset) => {
    device = SERVER + offset;
    await hearFromServer();
    for (let minute = 1; minute <= 3; minute += 1) {
      pass(MINUTE);
      await hearFromServer(SERVER + minute * MINUTE);
    }

    expect(serverNowMs(device)).toBe(SERVER + 3 * MINUTE);
    expect(latestNowMs(device)).toBe(Math.max(device, SERVER + 3 * MINUTE));
  });

  test("corrects a device clock which was set ahead by mistake", async () => {
    await hearFromServer();
    device += 180 * MINUTE;
    expect(ratingAt(SERVER + 10 * MINUTE, device)).toBe("purple");

    await hearFromServer();
    device = SERVER;

    expect(latestNowMs(device)).toBe(SERVER + 1_000);
    expect(ratingAt(SERVER + 10 * MINUTE, device)).toBe("green");
  });
});

describe("a corrected device clock", () => {
  async function lagThenCorrect(correctionMs: number) {
    const listener = vi.fn();
    const unsubscribe = subscribeSessionRecheck(listener);
    device = SERVER - correctionMs;
    await hearFromServer();
    pass(30_000);
    recheckCorrectedClock();
    expect(listener).not.toHaveBeenCalled();
    device += correctionMs;
    return { listener, unsubscribe };
  }

  test("has the server asked again once, until its next answer", async () => {
    const { listener, unsubscribe } = await lagThenCorrect(10 * MINUTE);

    recheckCorrectedClock();
    recheckCorrectedClock();
    expect(listener).toHaveBeenCalledTimes(1);

    await hearFromServer(SERVER + 30_000);
    recheckCorrectedClock();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(serverNowMs(device)).toBeLessThanOrEqual(SERVER + 31_000);

    device += 10 * MINUTE;
    recheckCorrectedClock();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  test("within the tolerance asks nothing", async () => {
    const { listener, unsubscribe } = await lagThenCorrect(2 * MINUTE);

    recheckCorrectedClock();

    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  test("is asked about once the device is online again", async () => {
    const { listener, unsubscribe } = await lagThenCorrect(10 * MINUTE);
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

    recheckCorrectedClock();
    expect(listener).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    recheckCorrectedClock();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});

test("the tick of the device clock asks about a correction", async () => {
  const listener = vi.fn();
  const unsubscribe = subscribeSessionRecheck(listener);
  await hearFromServer();
  renderHook(() => useDeviceClock());
  device += 10 * MINUTE;

  act(() => {
    window.dispatchEvent(new Event("focus"));
  });

  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});
