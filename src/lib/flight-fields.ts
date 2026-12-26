// What the forms which enter a departure time, an aircraft or an alternate share.
import type { RouteAlternate } from "@/api";
import { placeLabel } from "@/lib/flights";
import { describeRouteCode } from "@/lib/route-import";

export function describeAlternateOption(alternate: RouteAlternate): string {
  const { icao, name } = alternate;
  const label = icao
    ? [icao, name].filter(Boolean).join(" ")
    : (placeLabel(alternate) ?? "Alternate of the file");
  return alternate.reference_data ? label : `${label} (no aerodrome data)`;
}

export function describeAircraftOption(aircraft: {
  registration: string;
  type_code: string;
}): string {
  return `${aircraft.registration} · ${aircraft.type_code}`;
}

// of the rules of the backend, where neither the flight nor the settings say otherwise
export const DEFAULT_AFTER_MIN = 60;

// the range of the backend
const MIN_ETD_MS = Date.UTC(1970, 0, 1);
const MAX_ETD_MS = Date.UTC(2100, 0, 1);

export const ETD_PAST = "This ETD is in the past";
export const ETD_PAST_WINDOW = "A briefing can be created until its departure window has ended.";
export const ETD_PAST_NOTE = `${ETD_PAST}. ${ETD_PAST_WINDOW}`;

// why the server will refuse a departure time; null when it will not
export function describeEtdRefusal(etdMs: number, afterMin: number, nowMs: number): string | null {
  if (etdMs < MIN_ETD_MS || etdMs > MAX_ETD_MS) {
    return describeRouteCode("etd_out_of_range");
  }
  return etdMs + afterMin * 60_000 < nowMs ? describeRouteCode("departure_window_ended") : null;
}
