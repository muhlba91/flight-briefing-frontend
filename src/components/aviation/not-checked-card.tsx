import { cn } from "cn";
import { ChevronDown } from "lucide-react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { describeExpected, type TimeDisplay, tryFormatFlightTime } from "@/lib/time";

import type { AppNotCheckedItem, NotCheckedReason } from "./types";

interface NotCheckedCardProps {
  items: readonly AppNotCheckedItem[];
  timeDisplay?: TimeDisplay;
  // on the clock of the server
  nowMs?: number;
  // a time of another day than the departure has its date
  etdUtc?: string | null;
  id?: string;
  className?: string;
}

// the planned checks which are named on their own, as they matter before every flight
const ALWAYS_SHOWN: readonly string[] = [
  "Weather between the aerodromes",
  "NOTAMs",
  "Official synoptic products (GAFOR, SWC, AUP) and advisory summary",
];

// the names of the server, for a page which has no briefing
export const DEFAULT_LATER_NOT_CHECKED: readonly AppNotCheckedItem[] = [
  "NOTAMs",
  "Official synoptic products (GAFOR, SWC, AUP) and advisory summary",
  "Winds aloft and segment headwind",
  "Ridge-level wind",
  "En-route cloud base",
  "Freezing level with visible moisture",
  "Planned altitude vs aircraft capability",
  "SIGMETs",
  "Fuel plan",
  "Flight plan requirement check",
  "Rule-based awareness notes",
  "Preparation checklists",
  "Multi-day weather outlook",
  "Briefing confidence score",
  "Weight and balance",
  "Takeoff and landing runway performance",
  "Terrain clearance",
  "Airspace intersection and class E cloud clearance",
  "Radio frequency card",
].map((item) => ({ item, reason: "later_phase" }));

// what is missing in this briefing, without what no briefing includes yet
export function countGaps(items: readonly AppNotCheckedItem[]): number {
  return items.filter((item) => item.reason !== "later_phase").length;
}

const REASON_TAGS: Readonly<Record<NotCheckedReason, string>> = {
  later_phase: "Later",
  missing: "Missing",
  stale: "Stale",
  unknown_group: "Unknown group",
  not_yet_available: "Not yet available",
  not_provided: "Not provided",
  not_rated: "Not rated",
};

function formatExplanation(
  item: AppNotCheckedItem,
  timeDisplay: TimeDisplay,
  nowMs: number | undefined,
  etdUtc: string | null | undefined,
): string {
  if (item.reason === "not_yet_available" && item.resolves_at) {
    try {
      const resolves = tryFormatFlightTime(item.resolves_at, etdUtc, timeDisplay);
      const word = nowMs === undefined ? "around" : describeExpected(item.resolves_at, nowMs);
      if (item.detail) {
        return `${item.detail} (expected ${word === "since" ? "since " : ""}${resolves})`;
      }
      return `Expected ${word} ${resolves}`;
    } catch {
      return item.detail ?? "Expected later";
    }
  }
  if (item.detail) {
    return item.detail;
  }
  switch (item.reason) {
    case "later_phase":
      return "Not included yet";
    case "missing":
      return "Source data unavailable";
    case "stale":
      return "Reference or weather data expired";
    case "unknown_group":
      return "Unrecognized group in source report";
    case "not_yet_available":
      return "Station or forecast window not yet open";
    case "not_provided":
      return "Not covered by this briefing";
    case "not_rated":
      return "Reported hazard without a check of its own";
  }
}

function resolveScope(item: AppNotCheckedItem): string {
  if (item.scope) {
    return item.scope;
  }
  return item.reason === "later_phase" ? "Planned" : "Briefing";
}

function NotCheckedRow({ item, explanation }: { item: AppNotCheckedItem; explanation: string }) {
  // on a phone the texts take the whole width below the scope and the reason
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-2.5 sm:flex-nowrap">
      <span className="w-22 shrink-0 pt-0.5 text-[11px] font-bold tracking-[0.04em] text-muted-foreground uppercase">
        {resolveScope(item)}
      </span>
      <div className="order-last min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0">
        <p className="text-sm font-semibold wrap-anywhere text-foreground">{item.item}</p>
        <p className="text-xs wrap-anywhere text-muted-foreground">{explanation}</p>
      </div>
      <span className="ml-auto shrink-0 rounded-full border border-border-strong px-2 py-0.5 font-mono text-[11px] font-semibold whitespace-nowrap text-muted-foreground">
        {REASON_TAGS[item.reason]}
      </span>
    </li>
  );
}

const itemKey = (item: AppNotCheckedItem) =>
  `${resolveScope(item)}-${item.item}-${item.reason}-${item.resolves_at ?? ""}`;

export function NotCheckedCard({
  items,
  timeDisplay = "utc",
  nowMs,
  etdUtc,
  id = "not-checked",
  className,
}: NotCheckedCardProps) {
  const isGrouped = (item: AppNotCheckedItem) =>
    item.reason === "later_phase" && !ALWAYS_SHOWN.includes(item.item);
  const grouped = items.filter(isGrouped);
  const shown = [
    ...items.filter((item) => item.reason !== "later_phase"),
    ...items.filter((item) => item.reason === "later_phase" && !isGrouped(item)),
  ];

  return (
    <section
      id={id}
      data-slot="not-checked-card"
      aria-label="Not checked"
      className={cn(
        // room for the sticky headers when the summary scrolls here
        "scroll-mt-48 overflow-hidden rounded-xl border border-border-soft bg-card shadow-card",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 bg-surface-subtle px-4 py-2.5">
        <h2 className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">
          {`Not checked · ${countGaps(items)}`}
        </h2>
        <span className="text-[11px] font-semibold text-muted-foreground">Never rated</span>
      </div>

      <ul className="divide-y divide-border-soft">
        {shown.map((item) => (
          <NotCheckedRow
            key={itemKey(item)}
            item={item}
            explanation={formatExplanation(item, timeDisplay, nowMs, etdUtc)}
          />
        ))}
      </ul>

      {grouped.length > 0 ? (
        <Collapsible className="border-t border-border-soft">
          <CollapsibleTrigger className="group flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-4 text-left text-xs font-semibold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <span>{`Planned, not included yet · ${grouped.length}`}</span>
            <ChevronDown className="size-4 group-data-panel-open:rotate-180" aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent
            render={({ style: _ignoredStyle, ...panelProps }) => <div {...panelProps} />}
          >
            <ul className="divide-y divide-border-soft border-t border-border-soft">
              {grouped.map((item) => (
                <li key={itemKey(item)} className="px-4 py-2 text-sm wrap-anywhere text-foreground">
                  {item.item}
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      ) : null}

      <p className="border-t border-border-soft px-4 py-2.5 text-xs text-muted-foreground">
        Check these yourself or in the official briefing before flight.
      </p>
    </section>
  );
}
