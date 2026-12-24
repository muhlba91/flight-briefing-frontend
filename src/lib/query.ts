import { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { getApiErrorStatus, isTimeoutError } from "@/lib/api-client";
import {
  getFlightFailureState,
  isOfflineNetworkFailure,
  markFlightRetrying,
  markListRetrying,
} from "@/lib/briefing-trust";

const MAX_QUERY_RETRIES = 2;
const DEFAULT_STALE_TIME_MS = 30_000;
const DEFAULT_GC_TIME_MS = 5 * 60_000;
export const LIST_RETRY_DELAY_MS = 500;

function extractHttpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("status" in error && typeof error.status === "number") {
    return error.status;
  }
  if (
    "response" in error &&
    typeof error.response === "object" &&
    error.response !== null &&
    "status" in error.response &&
    typeof error.response.status === "number"
  ) {
    return error.response.status;
  }
  return undefined;
}

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return false;
  }
  if (failureCount >= MAX_QUERY_RETRIES) {
    return false;
  }
  const status = extractHttpStatus(error);
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return false;
  }
  return true;
}

// one quick retry for the lists a pilot waits for
export function shouldRetryListQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) {
    return false;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return false;
  }
  if (isOfflineNetworkFailure(error)) {
    return false;
  }
  if (isTimeoutError(error) || (error instanceof Error && error.name === "AbortError")) {
    return false;
  }
  const status = getApiErrorStatus(error);
  if (status !== null && status >= 400 && status < 500) {
    return false;
  }
  return true;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: "always",
        staleTime: DEFAULT_STALE_TIME_MS,
        gcTime: DEFAULT_GC_TIME_MS,
        retry: shouldRetryQuery,
        refetchOnWindowFocus: false,
      },
      mutations: {
        // a paused save would be sent later without a word, over newer data
        networkMode: "always",
        retry: false,
      },
    },
  });
}

export function attachOnlineReconnectRefetch(queryClient: QueryClient): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  let wasOffline = typeof navigator !== "undefined" ? !navigator.onLine : false;

  const handleOffline = () => {
    wasOffline = true;
  };

  const handleOnline = () => {
    if (!wasOffline) {
      return;
    }
    wasOffline = false;
    for (const query of queryClient.getQueryCache().findAll({ type: "active" })) {
      const key = query.queryKey;
      if (key.length === 1 && key[0] === "flights") {
        markListRetrying();
      } else if (key.length === 2 && key[0] === "flights" && typeof key[1] === "string") {
        const failure = getFlightFailureState(key[1]);
        if (failure) {
          markFlightRetrying(key[1]);
        }
      }
    }
    void queryClient.refetchQueries({ type: "active" });
  };

  window.addEventListener("offline", handleOffline);
  window.addEventListener("online", handleOnline);
  return () => {
    window.removeEventListener("offline", handleOffline);
    window.removeEventListener("online", handleOnline);
  };
}

export function useReconnectRefetch(queryClient: QueryClient): void {
  useEffect(() => attachOnlineReconnectRefetch(queryClient), [queryClient]);
}
