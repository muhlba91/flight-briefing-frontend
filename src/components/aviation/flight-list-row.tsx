import { Link } from "@tanstack/react-router";
import { ChevronRight, Clock, Trash2 } from "lucide-react";

import type { FlightDetail, FlightSummary } from "@/api";
import { Button } from "@/components/ui/button";
import {
  resolveEffectiveSummaryDirection,
  useFlightFailureState,
  useListFailureState,
} from "@/lib/briefing-trust";
import { formatFlightTitle } from "@/lib/flights";
import { formatAviationDateTime, formatAviationTime, type TimeDisplay } from "@/lib/time";

import { DirectionChip } from "./rating-chip";

export interface FlightListRowProps {
  flight: FlightSummary;
  deviceNow: Date;
  timeDisplay: TimeDisplay;
  cachedDetail?: FlightDetail;
  forceStale?: boolean;
  onDelete?: (flight: FlightSummary) => void;
  deleteDisabled?: boolean;
}

function tryFormatDateTime(iso: string, timeDisplay: TimeDisplay): string {
  try {
    return formatAviationDateTime(iso, timeDisplay);
  } catch {
    return iso;
  }
}

function tryFormatUtcTime(iso: string): string {
  try {
    return formatAviationTime(iso, "utc");
  } catch {
    return iso;
  }
}

export function FlightListRow({
  flight,
  deviceNow,
  timeDisplay,
  cachedDetail,
  forceStale = false,
  onDelete,
  deleteDisabled = false,
}: FlightListRowProps) {
  const flightFailure = useFlightFailureState(flight.id);
  const listFailure = useListFailureState();
  const effective = resolveEffectiveSummaryDirection(flight, deviceNow, {
    cachedDetail,
    forceStale,
    flightFailure,
    listFailure,
  });
  const title = formatFlightTitle(flight);
  const etdLabel = tryFormatDateTime(flight.etd_utc, timeDisplay);

  const linkContent = (
    <Link
      to="/flights/$flightId"
      params={{ flightId: flight.id }}
      className="group flex min-h-14 min-w-0 flex-1 items-center gap-3 bg-card px-3 py-2.5 transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
    >
      {effective ? (
        <span
          className="rating-rail shrink-0 self-stretch"
          data-rating={effective.rating}
          aria-hidden="true"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground">{title}</p>
        <p className="mt-0.5 font-mono text-xs text-muted-foreground">
          {[etdLabel, flight.registration].filter(Boolean).join(" · ")}
        </p>
        {effective?.isClockBehind ? (
          <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-destructive">
            <Clock className="size-3 shrink-0" aria-hidden="true" />
            <span>Device clock behind server</span>
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {effective ? (
          <DirectionChip
            rating={effective.rating}
            subType={effective.subType}
            hasExceedsRed={effective.hasExceedsRed}
            variant="compact"
          />
        ) : (
          <span className="font-mono text-xs text-muted-foreground">
            {`Briefing ${tryFormatUtcTime(flight.etd_utc)}`}
          </span>
        )}
        <ChevronRight
          className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </div>
    </Link>
  );

  if (!onDelete) {
    return <li>{linkContent}</li>;
  }

  return (
    <li className="flex items-stretch justify-between gap-1 bg-card">
      {linkContent}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={deleteDisabled}
        aria-label={`Delete ${title}`}
        onClick={() => onDelete(flight)}
        className="mr-1 min-h-11 min-w-11 shrink-0 self-center text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 className="size-4" aria-hidden="true" />
      </Button>
    </li>
  );
}
