import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { client } from "@/api/client.gen";
import * as flightPage from "@/lib/flight-page";
import { createFlightSubmit } from "@/lib/flight-submit";
import { makeRouteFlight, ROUTE_FLIGHT_ID } from "@/test/route";
import { accepted } from "@/test/runs";

beforeEach(() => {
  vi.useFakeTimers();
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async () => accepted(makeRouteFlight())),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
});

async function startWaiting(open: (flightId: string) => unknown = () => {}) {
  vi.spyOn(flightPage, "loadFlightPage").mockReturnValue(new Promise(() => {}));
  const submit = createFlightSubmit();
  const leave = submit.registerView(open);
  submit.start({
    icao: null,
    etdUtc: "2026-12-26T10:00:00Z",
    noun: "flight",
    body: { etd_utc: "2026-12-26T10:00:00Z", flightplan_xml: "invented" },
    queryClient: new QueryClient(),
    describeRefusal: () => null,
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(submit.getState().createdFlightId).toBe(ROUTE_FLIGHT_ID);
  return { submit, leave };
}

type Waiting = Awaited<ReturnType<typeof startWaiting>>;

describe("the wait for the page of a started flight", () => {
  test.each<[string, (waiting: Waiting) => void]>([
    ["the flight is opened", ({ submit }) => submit.markOpened(ROUTE_FLIGHT_ID)],
    ["the user changes", ({ submit }) => submit.reset()],
    ["no view is left", ({ leave }) => leave()],
  ])("leaves no timer behind once %s", async (_case, end) => {
    const clear = vi.spyOn(globalThis, "clearTimeout");
    const set = vi.spyOn(globalThis, "setTimeout");
    const waiting = await startWaiting();
    const index = set.mock.calls.findIndex(([, delay]) => delay === 10_000);
    const timer = set.mock.results[index]?.value;

    end(waiting);

    expect(clear).toHaveBeenCalledWith(timer);
  });
});

describe("the navigation to a started flight", () => {
  async function startOpening(open: () => Promise<unknown>) {
    vi.spyOn(flightPage, "loadFlightPage").mockResolvedValue({} as never);
    const submit = createFlightSubmit();
    submit.registerView(open);
    submit.start({
      icao: null,
      etdUtc: "2026-12-26T10:00:00Z",
      noun: "flight",
      body: { etd_utc: "2026-12-26T10:00:00Z", flightplan_xml: "invented" },
      queryClient: new QueryClient(),
      describeRefusal: () => null,
    });
    await vi.advanceTimersByTimeAsync(100);
    return submit;
  }

  test("waits for the page to say that it is open, for 10 s at most", async () => {
    const submit = await startOpening(() => Promise.resolve());

    expect(submit.getState().status).toBe("pending");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(submit.getState().status).toBe("succeeded");
  });

  test("says at once that the flight was started when it fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const submit = await startOpening(() => Promise.reject(new Error("no way")));

    expect(submit.getState().status).toBe("succeeded");
  });
});
