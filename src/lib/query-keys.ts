export const ME_QUERY_KEY = ["me"] as const;
export const SETTINGS_QUERY_KEY = ["settings"] as const;
export const STATION_PINS_QUERY_KEY = ["station-pins"] as const;
export const PILOT_PROFILE_QUERY_KEY = ["pilot-profile"] as const;
export const PERSONAL_MINIMA_QUERY_KEY = ["personal-minima"] as const;
export const AIRCRAFT_TYPES_QUERY_KEY = ["aircraft-types"] as const;
export const REGISTRATIONS_QUERY_KEY = ["registrations"] as const;
export const FLIGHTS_QUERY_KEY = ["flights"] as const;
export const ABOUT_QUERY_KEY = ["about"] as const;
export const ACTIVITY_QUERY_KEY = ["briefing-jobs"] as const;
export const QUICK_CHECK_DEFAULTS_QUERY_KEY = ["quick-check-defaults"] as const;

export const AERODROMES_QUERY_KEY = ["aerodromes"] as const;

export function aerodromesQueryKey(query: string) {
  return [...AERODROMES_QUERY_KEY, query] as const;
}

export function aerodromeDetailQueryKey(icao: string) {
  return [...AERODROMES_QUERY_KEY, "detail", icao] as const;
}

export function flightDetailQueryKey(flightId: string) {
  return ["flights", flightId] as const;
}
