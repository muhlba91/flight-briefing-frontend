// One definition per resource which several pages read, so that a read behaves the same on all.
import { type QueryClient, queryOptions } from "@tanstack/react-query";

import {
  listAerodromes,
  listAircraftTypes,
  listFlights,
  listRegistrations,
  patchSettings,
  type Settings,
  type SettingsPatch,
} from "@/api";
import { currentSession, isApiErrorStatus, unwrapApiResult } from "@/lib/api-client";
import {
  inSession,
  nextReadNumber,
  receiveFlightList,
  SessionEndedError,
} from "@/lib/briefing-runs";
import {
  clearListFailure,
  isOfflineNetworkFailure,
  recordListOnlineFailure,
  stopListRetrying,
} from "@/lib/briefing-trust";
import { LIST_RETRY_DELAY_MS, shouldRetryListQuery } from "@/lib/query";
import {
  AIRCRAFT_TYPES_QUERY_KEY,
  aerodromesQueryKey,
  FLIGHTS_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
  SETTINGS_QUERY_KEY,
} from "@/lib/query-keys";

// the most the server returns
const LIST_LIMIT = 200;

export function flightsQueryOptions(queryClient: QueryClient) {
  return queryOptions({
    queryKey: FLIGHTS_QUERY_KEY,
    retry: shouldRetryListQuery,
    retryDelay: LIST_RETRY_DELAY_MS,
    queryFn: async ({ signal }) => {
      const readNumber = nextReadNumber();
      try {
        const data = unwrapApiResult(
          await inSession(listFlights({ query: { limit: LIST_LIMIT }, signal })),
        );
        // of a read which was ended nothing is written
        signal.throwIfAborted();
        clearListFailure();
        return receiveFlightList(queryClient, data, readNumber);
      } catch (error) {
        // of an earlier session nothing is written
        if (error instanceof SessionEndedError) {
          throw error;
        }
        if (!signal.aborted) {
          console.error("failed to load flights:", error);
        }
        if (!signal.aborted && !isOfflineNetworkFailure(error)) {
          // at once, so that a retry which goes offline leaves the failure
          recordListOnlineFailure(
            "Could not load your flights.",
            isApiErrorStatus(error, 401) ? "unauthorized" : "error",
          );
        } else {
          stopListRetrying();
        }
        throw error;
      }
    },
  });
}

export const registrationsQueryOptions = queryOptions({
  queryKey: REGISTRATIONS_QUERY_KEY,
  queryFn: async ({ signal }) => unwrapApiResult(await listRegistrations({ signal })),
});

export const aircraftTypesQueryOptions = queryOptions({
  queryKey: AIRCRAFT_TYPES_QUERY_KEY,
  queryFn: async ({ signal }) => unwrapApiResult(await listAircraftTypes({ signal })),
});

// all aerodromes, or those which match the search
export function aerodromesQueryOptions(search = "") {
  return queryOptions({
    queryKey: aerodromesQueryKey(search),
    queryFn: async ({ signal }) => {
      try {
        return unwrapApiResult(
          await listAerodromes(search ? { query: { q: search }, signal } : { signal }),
        );
      } catch (error) {
        if (!signal.aborted) {
          console.error("failed to load aerodromes:", error);
        }
        throw error;
      }
    },
  });
}

// a read from before the save would put the old values back, so it is ended. The answer is dropped
// when the session ends meanwhile, also before that would end a read of the next user
export async function saveSettings(
  patch: SettingsPatch,
  queryClient: QueryClient,
): Promise<Settings> {
  const started = currentSession();
  const checkSession = () => {
    if (currentSession() !== started) {
      throw new SessionEndedError();
    }
  };
  const result = await patchSettings({ body: patch });
  checkSession();
  const settings = unwrapApiResult(result);
  await queryClient.cancelQueries({ queryKey: SETTINGS_QUERY_KEY });
  checkSession();
  return settings;
}
