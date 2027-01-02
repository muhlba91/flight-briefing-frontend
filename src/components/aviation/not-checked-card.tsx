import { cn } from "cn";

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

export const DEFAULT_LATER_NOT_CHECKED: readonly AppNotCheckedItem[] = [
  {
    scope: "En route",
    item: "Winds aloft and freezing level",
    reason: "later_phase",
    detail: "Not included yet",
  },
  {
    scope: "Fuel",
    item: "Fuel and endurance calculation",
    reason: "later_phase",
    detail: "Not included yet",
  },
  {
    scope: "Preparation",
    item: "Preparation checklists",
    reason: "later_phase",
    detail: "Not included yet",
  },
  {
    scope: "Aircraft",
    item: "Weight and balance, runway performance",
    reason: "later_phase",
    detail: "Not included yet",
  },
  {
    scope: "En route",
    item: "Airspace, terrain and minimum altitudes",
    reason: "later_phase",
    detail: "Not included yet",
  },
  {
    scope: "Whole flight",
    item: "NOTAMs, AUP/UUP, GAFOR and Low-Level SWC",
    reason: "later_phase",
    detail: "Check officially before flight",
  },
];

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

export function NotCheckedCard({
  items,
  timeDisplay = "utc",
  nowMs,
  etdUtc,
  id = "not-checked",
  className,
}: NotCheckedCardProps) {
  return (
    <section
      id={id}
      data-slot="not-checked-card"
      aria-label="Not checked"
      className={cn(
        "overflow-hidden rounded-xl border border-border-soft bg-card shadow-card",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 bg-surface-subtle px-4 py-2.5">
        <h2 className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">
          {`Not checked · ${items.length}`}
        </h2>
        <span className="text-[11px] font-semibold text-muted-foreground">Never rated</span>
      </div>

      <ul className="divide-y divide-border-soft">
        {items.map((item) => {
          const scope = resolveScope(item);
          const explanation = formatExplanation(item, timeDisplay, nowMs, etdUtc);
          const tag = REASON_TAGS[item.reason];
          const key = `${scope}-${item.item}-${item.reason}-${item.resolves_at ?? ""}`;

          // on a phone the texts take the whole width below the scope and the reason
          return (
            <li
              key={key}
              className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-2.5 sm:flex-nowrap"
            >
              <span className="w-22 shrink-0 pt-0.5 text-[11px] font-bold tracking-[0.04em] text-muted-foreground uppercase">
                {scope}
              </span>
              <div className="order-last min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0">
                <p className="text-sm font-semibold wrap-anywhere text-foreground">{item.item}</p>
                <p className="text-xs wrap-anywhere text-muted-foreground">{explanation}</p>
              </div>
              <span className="ml-auto shrink-0 rounded-full border border-border-strong px-2 py-0.5 font-mono text-[11px] font-semibold whitespace-nowrap text-muted-foreground">
                {tag}
              </span>
            </li>
          );
        })}
      </ul>

      <p className="border-t border-border-soft px-4 py-2.5 text-xs text-muted-foreground">
        Check these yourself or in the official briefing before flight.
      </p>
    </section>
  );
}
