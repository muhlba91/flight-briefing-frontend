import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { type CreateFlightRequest, createFlight, listFlights } from "@/api";
import {
  describeQueueFull,
  explainErrorCode,
  extractValidationMessages,
  isApiErrorCode,
  isApiErrorStatus,
  isNotSentError,
  isTimeoutError,
  isUnanswered,
  unwrapAccepted,
  unwrapApiResult,
} from "@/lib/api-client";
import { nextReadNumber, receiveFlightList, receiveSavedFlight } from "@/lib/briefing-runs";
import {
  clearListFailure,
  isOfflineNetworkFailure,
  recordListOnlineFailure,
} from "@/lib/briefing-trust";
import { loadFlightPage } from "@/lib/flight-page";
import { formatFlightTitle } from "@/lib/flights";
import {
  ACTIVITY_QUERY_KEY,
  AERODROMES_QUERY_KEY,
  FLIGHTS_QUERY_KEY,
  QUICK_CHECK_DEFAULTS_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
} from "@/lib/query-keys";

export type FlightSubmitStatus =
  "idle" | "pending" | "succeeded" | "failed" | "timed_out" | "unanswered" | "offline_aborted";

export type FlightSubmitErrorKind = "validation" | "timeout" | "offline" | "error";

export interface FlightSubmitState {
  status: FlightSubmitStatus;
  icao: string | null;
  etdUtc: string | null;
  createdFlightId: string | null;
  createdFlightTitle: string | null;
  errorKind: FlightSubmitErrorKind | null;
  errorMessage: string | null;
  reconnectedAfterOfflineAbort: boolean;
}

export interface StartQuickCheckSubmitInput {
  targetAerodrome: string;
  etdUtc: string;
  etdBeforeMin: number;
  etdAfterMin: number;
  registrationId: string | null;
  queryClient: QueryClient;
}

export interface FlightSubmitRequest {
  icao: string | null;
  etdUtc: string;
  // what the messages call the thing which is created
  noun: string;
  body: CreateFlightRequest;
  queryClient: QueryClient;
  // why the server refused it, where the app has its own text
  describeRefusal: (error: unknown) => string | null;
  // for a failure which comes when no view waits for the answer
  onLateFailure?: (message: string) => void;
}

// how long a started flight waits for its page
const OPEN_TIMEOUT_MS = 10_000;

const IDLE_STATE: FlightSubmitState = {
  status: "idle",
  icao: null,
  etdUtc: null,
  createdFlightId: null,
  createdFlightTitle: null,
  errorKind: null,
  errorMessage: null,
  reconnectedAfterOfflineAbort: false,
};

// whether to sign in is said by the page, for as long as that is due
export const SESSION_ENDED_REFUSAL = "No flight was created, as your session had expired.";

// why the server refused to create the flight, where trying the same again does not help
function describeRefusal(error: unknown, icao: string): string | null {
  if (isApiErrorStatus(error, 401)) {
    return SESSION_ENDED_REFUSAL;
  }
  if (isApiErrorCode(error, "aerodrome_not_found")) {
    return `${icao} is no longer in the reference data, so no flight was created. Choose another aerodrome.`;
  }
  const reason = explainErrorCode(error);
  return reason && `No flight was created. ${reason}`;
}

// one for each form which creates a flight, so that none shows or blocks what another sends
export function createFlightSubmit() {
  let currentState: FlightSubmitState = IDLE_STATE;
  let activeController: AbortController | null = null;
  let activeRequestId = 0;
  // the wait for the page of a started flight
  let pageTimer: ReturnType<typeof setTimeout> | undefined;
  // ends it at once, set only until the navigation begins
  let endPageWait: (() => void) | null = null;
  let pendingReconnectCleanup: (() => void) | null = null;
  const views = new Set<(flightId: string) => unknown>();
  const listeners = new Set<() => void>();

  function notifyListeners(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function setState(next: FlightSubmitState): void {
    currentState = next;
    notifyListeners();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function clearPendingReconnectListener(): void {
    if (pendingReconnectCleanup) {
      pendingReconnectCleanup();
      pendingReconnectCleanup = null;
    }
  }

  function scheduleOfflineAbortReconnectRefetch(
    queryClient: QueryClient,
    requestId: number,
    noun: string,
  ): void {
    clearPendingReconnectListener();
    if (typeof window === "undefined") {
      return;
    }

    const handleOnline = () => {
      clearPendingReconnectListener();
      if (requestId !== activeRequestId || currentState.status !== "offline_aborted") {
        return;
      }
      setState({
        ...currentState,
        reconnectedAfterOfflineAbort: true,
        errorMessage: `Connection dropped while the ${noun} was being created, so the result is unknown. Back online: check your flights before you try again.`,
      });
      const hasActiveFlightsQuery =
        queryClient.getQueryCache().findAll({ queryKey: FLIGHTS_QUERY_KEY, type: "active" })
          .length > 0;
      void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
      if (hasActiveFlightsQuery) {
        void queryClient.refetchQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
      } else {
        void queryClient
          .fetchQuery({
            queryKey: FLIGHTS_QUERY_KEY,
            // this stays the query's function until a list is mounted again, so it records like theirs
            queryFn: async ({ signal }) => {
              const readNumber = nextReadNumber();
              try {
                const data = unwrapApiResult(await listFlights({ signal }));
                clearListFailure();
                return receiveFlightList(queryClient, data, readNumber);
              } catch (error) {
                if (!signal.aborted && !isOfflineNetworkFailure(error)) {
                  recordListOnlineFailure(
                    "Could not load your flights.",
                    isApiErrorStatus(error, 401) ? "unauthorized" : "error",
                  );
                }
                throw error;
              }
            },
          })
          .catch((error) => {
            console.error("failed to refresh flights list after reconnect:", error);
          });
      }
    };

    window.addEventListener("online", handleOnline, { once: true });
    pendingReconnectCleanup = () => {
      window.removeEventListener("online", handleOnline);
    };
  }

  function clearPageWait(): void {
    clearTimeout(pageTimer);
    pageTimer = undefined;
    endPageWait = null;
  }

  // the flight page did not come up, so the banner says that the flight was started
  function announce(requestId: number, started: FlightSubmitState): void {
    if (requestId === activeRequestId && currentState.status === "pending") {
      clearPageWait();
      setState(started);
    }
  }

  // apart from start(), so that nothing which waits here keeps the request and its files
  async function openFlightPage(requestId: number, started: FlightSubmitState): Promise<void> {
    pageTimer = setTimeout(announce, OPEN_TIMEOUT_MS, requestId, started);
    endPageWait = () => announce(requestId, started);
    try {
      await loadFlightPage();
      // a page which comes after the wait has ended is not opened any more
      if (requestId !== activeRequestId || currentState.status !== "pending") {
        return;
      }
      const open = views.values().next().value;
      if (!open) {
        announce(requestId, started);
        return;
      }
      // the view goes away by the navigation itself; the opened page ends the wait
      endPageWait = null;
      await open(started.createdFlightId ?? "");
    } catch (error) {
      console.error("failed to open the started flight:", error);
      announce(requestId, started);
    }
  }

  function start(request: FlightSubmitRequest): void {
    if (currentState.status === "pending") {
      return;
    }

    clearPendingReconnectListener();
    const requestId = activeRequestId + 1;
    activeRequestId = requestId;
    const controller = new AbortController();
    activeController = controller;

    const { icao, etdUtc, noun, queryClient } = request;
    // a route flight is created, a quick check is started
    const [verb, done] = noun === "flight" ? ["create", "created"] : ["start", "started"];
    setState({
      status: "pending",
      icao,
      etdUtc,
      createdFlightId: null,
      createdFlightTitle: null,
      errorKind: null,
      errorMessage: null,
      reconnectedAfterOfflineAbort: false,
    });

    void (async () => {
      const readNumber = nextReadNumber();
      try {
        const { flight: created } = unwrapAccepted(
          await createFlight({ body: request.body, signal: controller.signal }),
        );
        if (requestId !== activeRequestId) {
          return;
        }
        activeController = null;
        receiveSavedFlight(queryClient, created, readNumber);
        void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
        void queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: QUICK_CHECK_DEFAULTS_QUERY_KEY });

        const started: FlightSubmitState = {
          status: "succeeded",
          icao: created.target_aerodrome ?? icao,
          etdUtc: created.etd_utc ?? etdUtc,
          createdFlightId: created.id,
          createdFlightTitle: formatFlightTitle(created),
          errorKind: null,
          errorMessage: null,
          reconnectedAfterOfflineAbort: false,
        };
        if (views.size === 0) {
          setState(started);
          return;
        }
        // pending until the navigation has ended, so that a second tap sends nothing
        setState({ ...currentState, createdFlightId: created.id });
        void openFlightPage(requestId, started);
      } catch (error: unknown) {
        if (requestId !== activeRequestId) {
          return;
        }
        activeController = null;
        console.error(`failed to create the ${noun}:`, error);
        const fail = (
          status: FlightSubmitStatus,
          errorKind: FlightSubmitErrorKind,
          errorMessage: string,
        ) => {
          setState({ ...IDLE_STATE, status, icao, etdUtc, errorKind, errorMessage });
          if (views.size === 0) {
            request.onLateFailure?.(errorMessage);
          }
        };
        const readLists = () => {
          void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
          void queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
        };

        const messages = extractValidationMessages(error);
        // the pickers must not offer what is gone
        if (
          isApiErrorCode(error, "registration_not_found") ||
          messages.some(({ code }) => code === "inactive_registration")
        ) {
          void queryClient.invalidateQueries({ queryKey: REGISTRATIONS_QUERY_KEY });
          void queryClient.invalidateQueries({ queryKey: QUICK_CHECK_DEFAULTS_QUERY_KEY });
        }
        if (messages.length > 0) {
          fail(
            "failed",
            "validation",
            request.describeRefusal(error) ?? messages.map((item) => item.message).join(" "),
          );
          return;
        }

        if (isTimeoutError(error)) {
          fail(
            "timed_out",
            "timeout",
            `The ${noun} request timed out, so the result is unknown. The server may still have ${done} it. Check your flights before you try again.`,
          );
          readLists();
          return;
        }

        if (isNotSentError(error)) {
          fail(
            "failed",
            "offline",
            "The app is offline, so no flight was created. Try again once back online.",
          );
          return;
        }

        if (isOfflineNetworkFailure(error)) {
          fail(
            "offline_aborted",
            "offline",
            `Connection dropped while the ${noun} was being created, so the result is unknown. The server may already have created it. Check your flights once back online before you try again.`,
          );
          scheduleOfflineAbortReconnectRefetch(queryClient, requestId, noun);
          return;
        }

        if (isUnanswered(error)) {
          fail(
            "unanswered",
            "error",
            `The server did not answer, so the ${noun} may have been created. Check your flights before you try again.`,
          );
          readLists();
          return;
        }

        if (isApiErrorCode(error, "aerodrome_not_found")) {
          void queryClient.invalidateQueries({ queryKey: AERODROMES_QUERY_KEY });
        }

        fail(
          "failed",
          "error",
          describeQueueFull(error, "no flight was created") ??
            request.describeRefusal(error) ??
            `Could not ${verb} the ${noun}. Please try again.`,
        );
      }
    })();
  }

  function getState(): FlightSubmitState {
    return currentState;
  }

  function registerView(onNavigateToFlight: (flightId: string) => unknown): () => void {
    views.add(onNavigateToFlight);
    return () => {
      views.delete(onNavigateToFlight);
      if (views.size === 0) {
        endPageWait?.();
      }
    };
  }

  function dismiss(): void {
    if (currentState.status === "pending" || currentState.status === "idle") {
      return;
    }
    clearPendingReconnectListener();
    setState(IDLE_STATE);
  }

  function markOpened(flightId: string): void {
    if (currentState.createdFlightId === flightId) {
      clearPageWait();
      setState(IDLE_STATE);
    }
  }

  function clearError(): void {
    if (
      currentState.status === "failed" ||
      currentState.status === "timed_out" ||
      currentState.status === "unanswered" ||
      currentState.status === "offline_aborted"
    ) {
      clearPendingReconnectListener();
      setState(IDLE_STATE);
    }
  }

  function reset(): void {
    activeRequestId += 1;
    clearPageWait();
    if (activeController) {
      activeController.abort(new DOMException("Reset", "AbortError"));
      activeController = null;
    }
    clearPendingReconnectListener();
    if (currentState !== IDLE_STATE) {
      currentState = IDLE_STATE;
      notifyListeners();
    }
  }

  function resetForTests(): void {
    reset();
    views.clear();
  }

  return {
    subscribe,
    getState,
    registerView,
    start,
    dismiss,
    markOpened,
    clearError,
    reset,
    resetForTests,
  };
}

export const quickCheckSubmit = createFlightSubmit();
export const routeSubmit = createFlightSubmit();

// the page of a started flight is shown, so nothing has to say that it was started
export function markFlightOpened(flightId: string): void {
  quickCheckSubmit.markOpened(flightId);
  routeSubmit.markOpened(flightId);
}

export function useQuickCheckSubmitState(): FlightSubmitState {
  return useSyncExternalStore(
    quickCheckSubmit.subscribe,
    quickCheckSubmit.getState,
    () => IDLE_STATE,
  );
}

export function useRouteSubmitState(): FlightSubmitState {
  return useSyncExternalStore(routeSubmit.subscribe, routeSubmit.getState, () => IDLE_STATE);
}

let bannerCount = 0;

export function registerSubmitBanner(): () => void {
  bannerCount += 1;
  return () => {
    bannerCount = Math.max(0, bannerCount - 1);
  };
}

export function hasSubmitBanner(): boolean {
  return bannerCount > 0;
}

export function startQuickCheckSubmit(input: StartQuickCheckSubmitInput): void {
  const icao = input.targetAerodrome.trim().toUpperCase();
  quickCheckSubmit.start({
    icao,
    etdUtc: input.etdUtc,
    noun: "quick check",
    body: {
      target_aerodrome: icao,
      etd_utc: input.etdUtc,
      etd_before_min: input.etdBeforeMin,
      etd_after_min: input.etdAfterMin,
      registration_id: input.registrationId,
    },
    queryClient: input.queryClient,
    describeRefusal: (error) => describeRefusal(error, icao),
  });
}

export function resetFlightSubmitsForTests(): void {
  quickCheckSubmit.resetForTests();
  routeSubmit.resetForTests();
  bannerCount = 0;
}
