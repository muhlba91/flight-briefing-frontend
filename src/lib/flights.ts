import type { FlightDetail, FlightSummary } from "@/api";
import {
  type EffectiveSummaryDirection,
  resolveEffectiveSummaryDirection,
} from "@/lib/briefing-trust";
import { formatAviationTime, formatUtcDate, type TimeDisplay } from "@/lib/time";

export type { EffectiveSummaryDirection };

export interface GroupedFlights {
  today: FlightSummary[];
  upcoming: FlightSummary[];
  earlier: FlightSummary[];
}

export function formatFlightTitle(flight: {
  title?: string | null;
  target_aerodrome?: string | null;
}): string {
  const trimmed = flight.title?.trim();
  if (trimmed) {
    return trimmed;
  }
  if (flight.target_aerodrome) {
    return `Quick check: ${flight.target_aerodrome}`;
  }
  return "Flight";
}

export function getEffectiveSummaryDirection(
  flight: FlightSummary,
  deviceNow: Date,
  cachedDetail?: FlightDetail,
  forceStale = false,
): EffectiveSummaryDirection | null {
  return resolveEffectiveSummaryDirection(flight, deviceNow, {
    cachedDetail,
    forceStale,
  });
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
  return `${formatAviationTime(start, timeDisplay)} - ${formatAviationTime(end, timeDisplay)}`;
}
