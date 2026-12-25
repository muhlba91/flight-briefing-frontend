import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { createFlight, listFlights } from "@/api";
import {
  ApiRequestError,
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
import { formatFlightTitle } from "@/lib/flights";
import {
  ACTIVITY_QUERY_KEY,
  AERODROMES_QUERY_KEY,
  FLIGHTS_QUERY_KEY,
  QUICK_CHECK_DEFAULTS_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
} from "@/lib/query-keys";

export type QuickCheckSubmitStatus =
  "idle" | "pending" | "succeeded" | "failed" | "timed_out" | "unanswered" | "offline_aborted";

export type QuickCheckSubmitErrorKind = "validation" | "timeout" | "offline" | "error";

export interface QuickCheckSubmitState {
  status: QuickCheckSubmitStatus;
  icao: string | null;
  etdUtc: string | null;
  createdFlightId: string | null;
  createdFlightTitle: string | null;
  errorKind: QuickCheckSubmitErrorKind | null;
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

const IDLE_STATE: QuickCheckSubmitState = {
  status: "idle",
  icao: null,
  etdUtc: null,
  createdFlightId: null,
  createdFlightTitle: null,
  errorKind: null,
  errorMessage: null,
  reconnectedAfterOfflineAbort: false,
};

let currentState: QuickCheckSubmitState = IDLE_STATE;
let activeController: AbortController | null = null;
let activeRequestId = 0;
let pendingReconnectCleanup: (() => void) | null = null;
let globalBannerCount = 0;
const quickCheckNavigators = new Set<(flightId: string) => void>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function setState(next: QuickCheckSubmitState): void {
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

function scheduleOfflineAbortReconnectRefetch(queryClient: QueryClient, requestId: number): void {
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
      errorMessage:
        "Connection dropped while the quick check was being created, so the result is unknown. Back online: check your flights before you try again.",
    });
    const hasActiveFlightsQuery =
      queryClient.getQueryCache().findAll({ queryKey: FLIGHTS_QUERY_KEY, type: "active" }).length >
      0;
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
          console.error("Failed to refresh flights list after reconnect:", error);
        });
    }
  };

  window.addEventListener("online", handleOnline, { once: true });
  pendingReconnectCleanup = () => {
    window.removeEventListener("online", handleOnline);
  };
}

export function getQuickCheckSubmitState(): QuickCheckSubmitState {
  return currentState;
}

export function useQuickCheckSubmitState(): QuickCheckSubmitState {
  return useSyncExternalStore(subscribe, getQuickCheckSubmitState, () => IDLE_STATE);
}

export function registerQuickCheckView(onNavigateToFlight: (flightId: string) => void): () => void {
  quickCheckNavigators.add(onNavigateToFlight);
  return () => {
    quickCheckNavigators.delete(onNavigateToFlight);
  };
}

export function registerGlobalQuickCheckBanner(): () => void {
  globalBannerCount += 1;
  return () => {
    globalBannerCount = Math.max(0, globalBannerCount - 1);
  };
}

export function hasGlobalQuickCheckBanner(): boolean {
  return globalBannerCount > 0;
}

export function dismissQuickCheckSubmitNotice(): void {
  if (currentState.status === "pending" || currentState.status === "idle") {
    return;
  }
  clearPendingReconnectListener();
  setState(IDLE_STATE);
}

export function clearQuickCheckSubmitError(): void {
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

// why the server refused to create the flight, where trying the same again does not help
function describeRefusal(error: unknown, icao: string): string | null {
  if (isApiErrorStatus(error, 401)) {
    return "Your session expired, so no flight was created. Sign in again.";
  }
  if (isApiErrorCode(error, "aerodrome_not_found")) {
    return `${icao} is no longer in the reference data, so no flight was created. Choose another aerodrome.`;
  }
  const reason = explainErrorCode(error);
  return reason && `No flight was created. ${reason}`;
}

export function startQuickCheckSubmit(input: StartQuickCheckSubmitInput): void {
  if (currentState.status === "pending") {
    return;
  }

  clearPendingReconnectListener();
  const requestId = activeRequestId + 1;
  activeRequestId = requestId;
  const controller = new AbortController();
  activeController = controller;

  const normalizedIcao = input.targetAerodrome.trim().toUpperCase();
  setState({
    status: "pending",
    icao: normalizedIcao,
    etdUtc: input.etdUtc,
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
        await createFlight({
          body: {
            target_aerodrome: normalizedIcao,
            etd_utc: input.etdUtc,
            etd_before_min: input.etdBeforeMin,
            etd_after_min: input.etdAfterMin,
            registration_id: input.registrationId,
          },
          signal: controller.signal,
        }),
      );
      if (requestId !== activeRequestId) {
        return;
      }
      activeController = null;
      receiveSavedFlight(input.queryClient, created, readNumber);
      void input.queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
      void input.queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
      void input.queryClient.invalidateQueries({ queryKey: QUICK_CHECK_DEFAULTS_QUERY_KEY });

      const activeNavigator = quickCheckNavigators.values().next().value;
      if (activeNavigator) {
        setState(IDLE_STATE);
        activeNavigator(created.id);
        return;
      }

      setState({
        status: "succeeded",
        icao: created.target_aerodrome ?? normalizedIcao,
        etdUtc: created.etd_utc ?? input.etdUtc,
        createdFlightId: created.id,
        createdFlightTitle: formatFlightTitle(created),
        errorKind: null,
        errorMessage: null,
        reconnectedAfterOfflineAbort: false,
      });
    } catch (error: unknown) {
      if (requestId !== activeRequestId) {
        return;
      }
      activeController = null;
      console.error("Failed to create quick check:", error);

      const messages = extractValidationMessages(error);
      if (messages.length > 0) {
        setState({
          status: "failed",
          icao: normalizedIcao,
          etdUtc: input.etdUtc,
          createdFlightId: null,
          createdFlightTitle: null,
          errorKind: "validation",
          errorMessage: messages.map((item) => item.message).join(" "),
          reconnectedAfterOfflineAbort: false,
        });
        return;
      }

      if (isTimeoutError(error)) {
        setState({
          status: "timed_out",
          icao: normalizedIcao,
          etdUtc: input.etdUtc,
          createdFlightId: null,
          createdFlightTitle: null,
          errorKind: "timeout",
          errorMessage:
            "The quick check request timed out, so the result is unknown. The server may still have started it. Check your flights before you try again.",
          reconnectedAfterOfflineAbort: false,
        });
        void input.queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
        void input.queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
        return;
      }

      if (isNotSentError(error)) {
        setState({
          status: "failed",
          icao: normalizedIcao,
          etdUtc: input.etdUtc,
          createdFlightId: null,
          createdFlightTitle: null,
          errorKind: "offline",
          errorMessage: "The app is offline, so no flight was created. Try again once back online.",
          reconnectedAfterOfflineAbort: false,
        });
        return;
      }

      if (isOfflineNetworkFailure(error)) {
        setState({
          status: "offline_aborted",
          icao: normalizedIcao,
          etdUtc: input.etdUtc,
          createdFlightId: null,
          createdFlightTitle: null,
          errorKind: "offline",
          errorMessage:
            "Connection dropped while the quick check was being created, so the result is unknown. The server may already have created it. Check your flights once back online before you try again.",
          reconnectedAfterOfflineAbort: false,
        });
        scheduleOfflineAbortReconnectRefetch(input.queryClient, requestId);
        return;
      }

      if (isUnanswered(error)) {
        setState({
          status: "unanswered",
          icao: normalizedIcao,
          etdUtc: input.etdUtc,
          createdFlightId: null,
          createdFlightTitle: null,
          errorKind: "error",
          errorMessage:
            "The server did not answer, so the quick check may have been created. Check your flights before you try again.",
          reconnectedAfterOfflineAbort: false,
        });
        void input.queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY, exact: true });
        void input.queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
        return;
      }

      const refusal = describeRefusal(error, normalizedIcao);
      // the pickers must not offer what is gone
      if (isApiErrorCode(error, "aerodrome_not_found")) {
        void input.queryClient.invalidateQueries({ queryKey: AERODROMES_QUERY_KEY });
      } else if (isApiErrorCode(error, "registration_not_found")) {
        void input.queryClient.invalidateQueries({ queryKey: REGISTRATIONS_QUERY_KEY });
        void input.queryClient.invalidateQueries({ queryKey: QUICK_CHECK_DEFAULTS_QUERY_KEY });
      }

      const retryAfter = error instanceof ApiRequestError ? error.retryAfterSeconds : null;
      const isBusy = isApiErrorCode(error, "briefing_queue_full");
      setState({
        status: "failed",
        icao: normalizedIcao,
        etdUtc: input.etdUtc,
        createdFlightId: null,
        createdFlightTitle: null,
        errorKind: "error",
        errorMessage: isBusy
          ? `The briefing server is busy, so no flight was created. Try again ${retryAfter ? `in ${retryAfter} s` : "later"}.`
          : (refusal ?? "Could not start the quick check. Please try again."),
        reconnectedAfterOfflineAbort: false,
      });
    }
  })();
}

export function resetQuickCheckSubmit(): void {
  activeRequestId += 1;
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

export function resetQuickCheckSubmitForTests(): void {
  resetQuickCheckSubmit();
  quickCheckNavigators.clear();
  globalBannerCount = 0;
}
