import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { getSettings } from "@/api";
import { client } from "@/api/client.gen";
import { setCsrfToken } from "@/lib/api-client";
import { AuthProvider, useAuth } from "@/lib/auth";
import {
  getFlightFailureState,
  getListFailureState,
  recordFlightOnlineFailure,
} from "@/lib/briefing-trust";
import { flightsQueryOptions } from "@/lib/queries";
import { flightDetailQueryKey } from "@/lib/query-keys";
import { setOnline } from "@/test/online";
import { jsonResponse } from "@/test/runs";

const ME = {
  user_id: "00000000-0000-4000-8000-000000000001",
  email: "pilot@example.test",
  csrf_token: "first-token",
  settings: { units: {}, time_display: "utc", theme: "system" },
  has_unverified_aircraft: false,
  default_seed_status: "ok",
  default_seed_valid_to: "2999-12-31",
};

const FLIGHT_ID = "00000000-0000-4000-8000-000000000701";

function serve() {
  const server = {
    me: (): Response | Promise<Response> => jsonResponse(ME),
    other: () => jsonResponse({}),
    paths: [] as string[],
  };
  client.setConfig({
    baseUrl: window.location.origin,
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL((input as Request).url);
      server.paths.push(pathname);
      if (pathname === "/api/me") {
        return server.me();
      }
      if (pathname === "/api/flights") {
        return jsonResponse({ items: [], has_more: false });
      }
      return server.other();
    }),
  });
  return server;
}

function OpenFlight({ flight }: { flight: () => unknown }) {
  useQuery({ queryKey: flightDetailQueryKey(FLIGHT_ID), queryFn: flight });
  return null;
}

// closed as on another page, which leaves the flight cached
function Lists({ queryClient, flight }: { queryClient: QueryClient; flight: () => unknown }) {
  const [isOpen, setOpen] = useState(true);
  useQuery(flightsQueryOptions(queryClient));
  return (
    <>
      <button type="button" onClick={() => setOpen((open) => !open)}>
        Toggle flight
      </button>
      {isOpen ? <OpenFlight flight={flight} /> : null}
    </>
  );
}

const toggleFlight = () => act(async () => screen.getByRole("button").click());

function Status({ children }: { children: React.ReactNode }) {
  const { status, user } = useAuth();
  return (
    <>
      <p data-testid="status">{status}</p>
      {status === "authenticated" || status === "session-expired" ? (
        <div key={user?.id}>{children}</div>
      ) : null}
    </>
  );
}

const status = (value: string) =>
  waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent(value));
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

async function openTab() {
  const server = serve();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  const flight = vi.fn(() => ({ id: FLIGHT_ID }));
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Status>
          <Lists queryClient={queryClient} flight={flight} />
        </Status>
      </AuthProvider>
    </QueryClientProvider>,
  );
  await status("authenticated");
  await waitFor(() => expect(server.paths).toContain("/api/flights"));
  await settle();
  server.paths = [];
  flight.mockClear();
  return { server, queryClient, flight };
}

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

// a return fires both
const comeBack = () =>
  act(async () => {
    setVisibility("hidden");
    window.dispatchEvent(new Event("blur"));
    setVisibility("visible");
    window.dispatchEvent(new Event("focus"));
  });

describe("a return to the tab", () => {
  beforeEach(() => setCsrfToken(null));

  afterEach(() => {
    client.setConfig({ baseUrl: "", fetch: globalThis.fetch });
    vi.restoreAllMocks();
  });

  test("reads the list and the open flight once, after the session check", async () => {
    const { server, flight } = await openTab();

    await comeBack();
    await waitFor(() => expect(flight).toHaveBeenCalledTimes(1));
    await settle();

    expect(server.paths).toEqual(["/api/me", "/api/flights"]);
    expect(flight).toHaveBeenCalledTimes(1);

    // also right after the last one
    await comeBack();
    await waitFor(() => expect(flight).toHaveBeenCalledTimes(2));
  });

  test("reads nothing offline", async () => {
    const { server, flight } = await openTab();
    act(() => setOnline(false));

    await comeBack();
    await settle();

    expect(server.paths).toEqual([]);
    expect(flight).not.toHaveBeenCalled();
  });

  test("reads nothing with an expired session", async () => {
    const { server, flight } = await openTab();
    server.me = () => jsonResponse({ message: "unauthorized" }, 401);
    server.other = () => jsonResponse({ message: "unauthorized" }, 401);
    await act(() => getSettings());
    await status("session-expired");
    server.paths = [];

    await comeBack();
    await settle();

    expect(server.paths).toEqual(["/api/me"]);
    expect(flight).not.toHaveBeenCalled();
  });

  test("is not used up by a return while offline", async () => {
    const { flight } = await openTab();
    setOnline(false, { notify: false });
    await comeBack();
    setOnline(true, { notify: false });

    await act(async () => void window.dispatchEvent(new Event("focus")));

    await waitFor(() => expect(flight).toHaveBeenCalledTimes(1));
  });

  test("reads nothing when the check finds a 401", async () => {
    const { server, flight } = await openTab();
    server.me = () => jsonResponse({ message: "no" }, 401);

    await comeBack();
    await settle();

    expect(server.paths).toEqual(["/api/me"]);
    expect(flight).not.toHaveBeenCalled();
    expect(getListFailureState()).toBeNull();
    expect(getFlightFailureState(FLIGHT_ID)).toBeNull();
  });

  test.each([
    [undefined, "error"],
    ["account_not_allowed", undefined],
  ])("on a 403 with the code %s records the reads as %s", async (code, expected) => {
    const { server } = await openTab();
    server.me = () => jsonResponse({ message: "no", code }, 403);

    await comeBack();
    await settle();

    expect(getListFailureState()?.kind).toBe(expected);
    expect(getFlightFailureState(FLIGHT_ID)?.kind).toBe(expected);
  });

  test("keeps a flight which was not found", async () => {
    const { server } = await openTab();
    recordFlightOnlineFailure(FLIGHT_ID, "not_found", "Flight not found.");
    server.me = () => jsonResponse({ message: "boom" }, 500);

    await comeBack();

    await waitFor(() => expect(getListFailureState()).not.toBeNull(), { timeout: 3_000 });
    expect(getFlightFailureState(FLIGHT_ID)?.kind).toBe("not_found");
  });

  test("counts the reads as failed when the check fails otherwise", async () => {
    const { server, flight } = await openTab();
    server.me = () => jsonResponse({ message: "boom" }, 500);

    await comeBack();

    // one retry follows the failed check
    await waitFor(() => expect(getListFailureState()).not.toBeNull(), { timeout: 3_000 });
    expect(getFlightFailureState(FLIGHT_ID)?.kind).toBe("error");
    expect(server.paths).toEqual(["/api/me", "/api/me"]);
    expect(flight).not.toHaveBeenCalled();
  });

  test("reads a closed flight only once it is opened again", async () => {
    const { flight } = await openTab();
    await toggleFlight();

    await comeBack();
    await settle();
    expect(flight).not.toHaveBeenCalled();

    // long before its data is stale by age
    await toggleFlight();
    await waitFor(() => expect(flight).toHaveBeenCalledTimes(1));
  });

  test("counts the read of a closed flight as failed, too, and reads it when opened", async () => {
    const { server, flight } = await openTab();
    await toggleFlight();
    server.me = () => jsonResponse({ message: "boom" }, 500);

    await comeBack();

    await waitFor(() => expect(getListFailureState()).not.toBeNull(), { timeout: 3_000 });
    expect(getFlightFailureState(FLIGHT_ID)?.kind).toBe("error");
    expect(flight).not.toHaveBeenCalled();
    await toggleFlight();
    await waitFor(() => expect(flight).toHaveBeenCalledTimes(1));
  });

  test("reads nothing for the previous user when another one is found", async () => {
    const { server, queryClient } = await openTab();
    let answer = () => {};
    server.me = () =>
      new Promise<Response>((resolve) => {
        answer = () =>
          resolve(jsonResponse({ ...ME, user_id: "00000000-0000-4000-8000-000000000002" }));
      });

    await comeBack();
    await settle();
    expect(server.paths).toEqual(["/api/me"]);
    const previous = queryClient.getQueryCache().find({ queryKey: ["flights"], exact: true });

    await act(async () => answer());
    await settle();

    // the pages of the new user read for themselves, once
    expect(server.paths).toEqual(["/api/me", "/api/flights"]);
    expect(queryClient.getQueryCache().find({ queryKey: ["flights"], exact: true })).not.toBe(
      previous,
    );
  });
});
