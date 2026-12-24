import { cn } from "cn";
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleMinus,
  Clock,
  Minus,
  RefreshCw,
} from "lucide-react";
import type { ReactNode, Ref } from "react";

import type { BriefingJobProgress, BriefingStationStatus } from "@/api";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

const STATIONS = {
  pending: { label: "Waiting", Icon: Clock },
  done: { label: "Done", Icon: Check },
  partial: { label: "Partial", Icon: CircleMinus },
  no_report: { label: "No report", Icon: Minus },
  failed: { label: "Failed", Icon: CircleAlert },
} as const satisfies Record<BriefingStationStatus, { label: string; Icon: typeof Check }>;

export function describeProgress(progress: BriefingJobProgress): string {
  switch (progress.stage) {
    case "queued":
      return "Waiting to start.";
    case "preparing":
      return "Preparing the check.";
    case "fetching":
      return "Fetching reports.";
    case "evaluating":
      return "Evaluating the reports.";
  }
}

function countStations(stations: BriefingJobProgress["stations"]): string {
  const count = (status: BriefingStationStatus) =>
    stations.filter((station) => station.status === status).length;
  return [
    `${stations.length - count("pending")} of ${stations.length} station${stations.length === 1 ? "" : "s"} finished`,
    count("partial") ? `${count("partial")} partial` : null,
    count("no_report") ? `${count("no_report")} without report` : null,
    count("failed") ? `${count("failed")} failed` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

// keyed by the run at the caller, so that the list stays open while the run is polled
export function StationProgress({
  progress,
  isCompact = false,
  describedBy,
}: {
  progress: BriefingJobProgress;
  // for a row of a list: no divider, and on wide screens `Details` stands next to the count
  isCompact?: boolean;
  // tells the triggers of several lists apart
  describedBy?: string;
}) {
  if (progress.stations.length === 0) {
    return null;
  }
  return (
    <Collapsible className={cn(isCompact ? "lg:max-w-xs" : "border-t border-border-soft")}>
      <CollapsibleTrigger
        aria-describedby={describedBy}
        className={cn(
          "group flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 text-left text-xs focus-visible:outline-2 focus-visible:outline-ring",
          isCompact && "lg:justify-start",
        )}
      >
        <span>{countStations(progress.stations)}</span>{" "}
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          Details
          <ChevronDown className="size-4 group-data-panel-open:rotate-180" aria-hidden="true" />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent
        render={({ style: _ignoredStyle, ...panelProps }) => <div {...panelProps} />}
      >
        <ul aria-label="Weather stations" className="divide-y divide-border-soft">
          {progress.stations.map((station) => {
            const { label, Icon } = STATIONS[station.status];
            // what did not work out stands out by weight, without a rating color
            const isShort = station.status === "partial" || station.status === "failed";
            return (
              <li
                key={station.icao}
                className="flex items-center justify-between gap-2 py-2 text-sm"
              >
                <span className="font-mono font-semibold">{station.icao}</span>
                <span
                  className={cn(
                    "flex items-center gap-1.5 text-xs",
                    isShort ? "font-semibold text-foreground" : "text-muted-foreground",
                  )}
                >
                  {label}
                  <Icon
                    className="size-3.5 shrink-0"
                    strokeWidth={isShort ? 2.5 : 2}
                    aria-hidden="true"
                  />
                </span>
              </li>
            );
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

export interface RunNoticeProps {
  title: string;
  detail?: ReactNode;
  actions?: ReactNode;
  tone?: "plain" | "info" | "error";
  role?: "status" | "alert";
  busy?: boolean;
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
}

const TONES = {
  plain: "border-border-soft bg-card",
  info: "border-info-border/60 bg-info-bg",
  error: "border-destructive/40 bg-destructive/10",
} as const;

// only the title is a live region, so that progress updates are not read out
export function RunNotice({
  title,
  detail,
  actions,
  tone = "plain",
  role = "status",
  busy = false,
  ref,
  children,
}: RunNoticeProps) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      data-slot="run-notice"
      className={cn(
        "flex flex-col gap-3 rounded-xl border p-4 shadow-card focus:outline-2 focus:outline-ring",
        TONES[tone],
      )}
    >
      <div className="space-y-1">
        <p
          role={role}
          className={cn(
            "flex items-center gap-2 text-sm font-bold",
            tone === "error" ? "text-destructive" : "text-foreground",
          )}
        >
          {busy ? (
            <RefreshCw
              className="size-4 shrink-0 animate-spin text-info-icon motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : null}
          {title}
        </p>
        {detail ? <p className="text-xs text-foreground/80">{detail}</p> : null}
      </div>
      {children}
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

// for a failed read which does not replace the screen around it
export function ReadFailedNotice({
  subject,
  onRetry,
  hasData = true,
}: {
  subject: string;
  onRetry: () => void;
  hasData?: boolean;
}) {
  return (
    <RunNotice
      role="alert"
      tone="error"
      title={`Could not ${hasData ? "update" : "load"} the ${subject}.`}
      detail={hasData ? "The data shown was loaded earlier." : undefined}
      actions={
        <Button
          type="button"
          variant="outline"
          onClick={onRetry}
          className="min-h-11 bg-background px-4 font-semibold text-foreground"
        >
          Retry
        </Button>
      }
    />
  );
}
