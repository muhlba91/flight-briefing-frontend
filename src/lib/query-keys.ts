export const ME_QUERY_KEY = ["me"] as const;
export const SETTINGS_QUERY_KEY = ["settings"] as const;
export const STATION_PINS_QUERY_KEY = ["station-pins"] as const;
export const PILOT_PROFILE_QUERY_KEY = ["pilot-profile"] as const;
export const PERSONAL_MINIMA_QUERY_KEY = ["personal-minima"] as const;
export const AIRCRAFT_TYPES_QUERY_KEY = ["aircraft-types"] as const;
export const REGISTRATIONS_QUERY_KEY = ["registrations"] as const;

export function aerodromesQueryKey(query: string) {
  return ["aerodromes", query] as const;
}
