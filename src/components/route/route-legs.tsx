import { cn } from "cn";
import { ChevronDown } from "lucide-react";

import type { FlightRoute, RouteLeg, RoutePoint } from "@/api";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { isolate } from "@/lib/bidi";
import { type CruiseOption, cruiseLabel } from "@/lib/cruise-settings";
import { placeLabel } from "@/lib/flights";
import { isAlternateDestination } from "@/lib/route-briefing";
import { formatDurationMinutes, type TimeDisplay, tryFormatFlightTime } from "@/lib/time";

const NO_CRUISE_SPEED =
  "No times: the aircraft has no usable cruise speed. Set one in Aircraft & Profiles.";

export function pointName(point: RoutePoint | undefined): string {
  return (point && (point.name || point.code || placeLabel(point))) || "–";
}

function formatLevel({ altitude_ft: feet, altitude_ref: ref }: RouteLeg): string {
  if (feet === null) {
    return "none";
  }
  return ref === "fl" ? `FL${String(Math.round(feet / 100)).padStart(3, "0")}` : `${feet} ft`;
}

function formatLegTime(minutes: number | null | undefined): string {
  return minutes == null ? "–" : formatDurationMinutes(Math.round(minutes));
}

// what a stored route and a preview share
type LegsRoute = Pick<FlightRoute, "points" | "legs" | "totals" | "alternate" | "perf_options">;

export function flatCruiseKt({ legs }: Pick<FlightRoute, "legs">): number | null {
  const speed = legs.find(({ tas_source: source }) => source === "aircraft_cruise_default")?.tas_kt;
  return speed == null ? null : Math.round(speed);
}

// null for a route of which nothing says how it is flown
function describeCruise(
  route: Pick<FlightRoute, "legs" | "perf_options">,
  options: readonly CruiseOption[],
): { setting: string | null; flatKt: number | null } | null {
  const key = route.perf_options?.default;
  const flatKt = flatCruiseKt(route);
  return key || flatKt !== null
    ? { setting: key ? cruiseLabel(key, options) : null, flatKt }
    : null;
}

function describeAlternate(route: LegsRoute, formatTime: (iso: string) => string): string | null {
  const { alternate, totals } = route;
  if (!alternate) {
    return "none";
  }
  if (isAlternateDestination(route)) {
    return null;
  }
  const label = isolate(placeLabel(alternate) ?? "unknown");
  if (totals.alternate_distance_nm == null) {
    return `${label} · distance and time unknown: no aerodrome data`;
  }
  return [
    label,
    `${totals.alternate_distance_nm.toFixed(1)} NM`,
    totals.alternate_ete_min == null ? null : `+${formatDurationMinutes(totals.alternate_ete_min)}`,
    totals.alternate_eta_utc ? formatTime(totals.alternate_eta_utc) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// a route with its still air times, which holds without any briefing
export function RouteLegs({
  route,
  timeDisplay,
  etdUtc,
  noArrival = "–",
  noTimes = NO_CRUISE_SPEED,
  isDimmed = false,
  isBusy = false,
  cruiseOptions = [],
}: {
  route: LegsRoute;
  timeDisplay: TimeDisplay;
  // the departure, against which an arrival of another day carries its date
  etdUtc: string | null | undefined;
  // what stands for the arrival of a route which has times but no departure time
  noArrival?: string;
  noTimes?: string;
  // while the values are not those of the entries
  isDimmed?: boolean;
  isBusy?: boolean;
  // to name the setting
  cruiseOptions?: readonly CruiseOption[];
}) {
  const { points, legs, totals } = route;
  const formatTime = (iso: string) => tryFormatFlightTime(iso, etdUtc, timeDisplay);
  const alternate = describeAlternate(route, formatTime);
  const cruise = describeCruise(route, cruiseOptions);
  const values = [
    ["Distance", `${totals.distance_nm.toFixed(1)} NM`],
    ["Time", totals.ete_min == null ? "–" : formatDurationMinutes(totals.ete_min)],
    [
      "Arrival",
      totals.eta_utc ? formatTime(totals.eta_utc) : totals.ete_min == null ? "–" : noArrival,
    ],
  ];
  // the ends by their code, as in the flight list
  const end = (point: RoutePoint | undefined) => point?.icao || pointName(point);
  // only the values, so that the rest stays readable
  const dimmed = isDimmed ? "opacity-50" : undefined;

  return (
    <section
      aria-label="Route"
      aria-busy={isBusy}
      className="flex flex-col gap-2 rounded-xl border border-border-soft bg-card p-4 text-card-foreground shadow-card"
    >
      <h2 className="text-sm font-bold wrap-anywhere text-foreground">
        <bdi>{end(points[0])}</bdi> to <bdi>{end(points.at(-1))}</bdi>
        {` · ${legs.length} ${legs.length === 1 ? "leg" : "legs"}`}
      </h2>
      <dl className={cn("grid grid-cols-3 gap-2", dimmed)}>
        {values.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-mono text-base font-bold wrap-anywhere text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {totals.ete_min == null ? <p className="text-xs text-foreground">{noTimes}</p> : null}
      {alternate ? (
        <p className={cn("font-mono text-xs wrap-anywhere text-foreground", dimmed)}>
          {`Alternate ${alternate}`}
        </p>
      ) : null}
      {cruise ? (
        <p className={cn("text-xs wrap-anywhere text-foreground", dimmed)}>
          Cruise setting:{" "}
          <strong>
            {cruise.setting === null
              ? `none, default speed ${cruise.flatKt} kt`
              : `${cruise.setting} (default)${
                  cruise.flatKt === null ? "" : `, default speed ${cruise.flatKt} kt`
                }`}
          </strong>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">Still air: wind is not included.</p>
      <Collapsible>
        <CollapsibleTrigger className="group flex min-h-11 cursor-pointer items-center gap-1 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring">
          Legs
          <ChevronDown className="size-4 group-data-panel-open:rotate-180" aria-hidden="true" />
        </CollapsibleTrigger>
        <CollapsibleContent
          render={({ style: _ignoredStyle, ...panelProps }) => <div {...panelProps} />}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 pr-2 font-semibold">
                    Point
                  </th>
                  <th scope="col" className="py-1 pr-2 font-semibold">
                    Level
                  </th>
                  <th scope="col" className="py-1 pl-2 text-right font-semibold">
                    Distance
                  </th>
                  <th scope="col" className="py-1 pl-2 text-right font-semibold">
                    Time
                  </th>
                </tr>
              </thead>
              <tbody className={cn("divide-y divide-border-soft font-mono", dimmed)}>
                {points.map((point) => {
                  // a leg ends at the point of its number; none ends at the departure
                  const leg = legs.find(({ seq }) => seq === point.seq);
                  return (
                    <tr key={point.seq}>
                      <td dir="auto" className="py-1 pr-2 font-sans wrap-anywhere">
                        {pointName(point)}
                      </td>
                      <td
                        className={cn(
                          "py-1 pr-2",
                          leg?.altitude_ft === null && "font-bold text-destructive",
                        )}
                      >
                        {leg ? formatLevel(leg) : "–"}
                        {leg?.altitude_typed ? (
                          <small className="block text-[11px] text-muted-foreground">typed</small>
                        ) : null}
                      </td>
                      <td className="py-1 pl-2 text-right">
                        {leg ? `${leg.distance_nm.toFixed(1)} NM` : "–"}
                      </td>
                      <td className="py-1 pl-2 text-right">
                        {formatLegTime(leg?.ete_min)}
                        {leg?.tas_kt == null ? null : (
                          <small className="block text-[11px] text-muted-foreground">
                            {`${Math.round(leg.tas_kt)} kt`}
                          </small>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
