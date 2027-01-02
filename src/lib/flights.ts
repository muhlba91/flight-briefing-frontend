import type { FlightSummary, RouteEnd } from "@/api";
import { isolate } from "@/lib/bidi";
import { DEFAULT_AFTER_MIN } from "@/lib/flight-fields";
import { formatUtcDate, type TimeDisplay, tryFormatFlightTime } from "@/lib/time";

interface GroupedFlights {
  today: FlightSummary[];
  upcoming: FlightSummary[];
  earlier: FlightSummary[];
}

function formatCoordinates(lat: number, lon: number): string {
  const north = `${Math.abs(lat).toFixed(3)} ${lat < 0 ? "S" : "N"}`;
  return `${north} ${Math.abs(lon).toFixed(3)} ${lon < 0 ? "W" : "E"}`;
}

// the backend names an aerodrome without a code by its coordinates, as "46.4800, 15.6820"
export function formatSubject(subject: string): string {
  const match = /^(-?\d+\.\d+), (-?\d+\.\d+)$/.exec(subject);
  return match ? formatCoordinates(Number(match[1]), Number(match[2])) : subject;
}

// a place by its code, else its name, else its position; null when it has none of them
export function placeLabel(place: {
  icao?: string | null;
  name?: string | null;
  lat?: number | null;
  lon?: number | null;
}): string | null {
  const named = place.icao || place.name;
  if (named) {
    return formatSubject(named);
  }
  return place.lat != null && place.lon != null ? formatCoordinates(place.lat, place.lon) : null;
}

// departure and destination of a route flight, null for a quick check
export function formatRouteEnds(flight: {
  departure?: RouteEnd | null;
  destination?: RouteEnd | null;
}): string | null {
  const { departure, destination } = flight;
  if (!departure || !destination) {
    return null;
  }
  return `${isolate(placeLabel(departure) ?? "")} → ${isolate(placeLabel(destination) ?? "")}`;
}

export function formatFlightTitle(flight: {
  title?: string | null;
  target_aerodrome?: string | null;
  departure?: RouteEnd | null;
  destination?: RouteEnd | null;
}): string {
  const trimmed = flight.title?.trim();
  if (trimmed) {
    return trimmed;
  }
  if (flight.target_aerodrome) {
    return `Quick check: ${flight.target_aerodrome}`;
  }
  return formatRouteEnds(flight) ?? "Flight";
}

export function groupFlightsByDate(
  flights: readonly FlightSummary[],
  deviceNow: Date,
): GroupedFlights {
  const todayUtc = formatUtcDate(deviceNow);
  const today: FlightSummary[] = [];
  const upcoming: FlightSummary[] = [];
  const earlier: FlightSummary[] = [];

  for (const flight of flights) {
    let flightDateUtc: string;
    try {
      flightDateUtc = formatUtcDate(flight.etd_utc);
    } catch {
      earlier.push(flight);
      continue;
    }

    if (flightDateUtc === todayUtc) {
      today.push(flight);
    } else if (flightDateUtc > todayUtc) {
      upcoming.push(flight);
    } else {
      earlier.push(flight);
    }
  }

  const sortAsc = (a: FlightSummary, b: FlightSummary) => a.etd_utc.localeCompare(b.etd_utc);
  const sortDesc = (a: FlightSummary, b: FlightSummary) => b.etd_utc.localeCompare(a.etd_utc);

  today.sort(sortAsc);
  upcoming.sort(sortAsc);
  earlier.sort(sortDesc);

  return { today, upcoming, earlier };
}

export function formatCheckedWindow(
  etd: Date,
  beforeMin: number,
  afterMin: number,
  timeDisplay: TimeDisplay = "utc",
): string {
  const start = new Date(etd.getTime() - beforeMin * 60_000);
  const end = new Date(etd.getTime() + afterMin * 60_000);
  const format = (time: Date) =>
    tryFormatFlightTime(time.toISOString(), etd.toISOString(), timeDisplay);
  return `${format(start)} - ${format(end)}`;
}

// the end of the departure window, from which a flight counts as past
export function windowEndMs(
  flight: { etd_utc: string; etd_after_min?: number | null },
  defaultAfterMin: number | null | undefined,
): number {
  const afterMin = flight.etd_after_min ?? defaultAfterMin ?? DEFAULT_AFTER_MIN;
  return Date.parse(flight.etd_utc) + afterMin * 60_000;
}
