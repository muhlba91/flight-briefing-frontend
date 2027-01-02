import { cn } from "cn";
import { ChevronRight } from "lucide-react";

import { resolveEffectiveFindingRating } from "@/lib/briefing-trust";
import { formatDaylightEventTime, formatDaylightMargin, type TimeDisplay } from "@/lib/time";

import { RatingChip } from "./rating-chip";
import { isExpiredCheck } from "./staleness";
import { type Finding, parseDaylightValues } from "./types";

interface DaylightRowProps {
  finding: Finding;
  deviceNow: Date;
  isClockBehind?: boolean;
  forceStale?: boolean;
  isCheckedInTime?: boolean;
  isSelected?: boolean;
  timeDisplay?: TimeDisplay;
  onSelect?: (finding: Finding) => void;
  className?: string;
}

export function DaylightRow({
  finding,
  deviceNow,
  isClockBehind = false,
  forceStale = false,
  isCheckedInTime = false,
  isSelected = false,
  timeDisplay = "utc",
  onSelect,
  className,
}: DaylightRowProps) {
  const effective = resolveEffectiveFindingRating(
    finding,
    deviceNow,
    isClockBehind || forceStale,
    isCheckedInTime,
  );
  const parsed = parseDaylightValues(finding.values);

  const bcmt = formatDaylightEventTime(parsed.bcmtUtc, "morning", timeDisplay);
  const sunrise = formatDaylightEventTime(parsed.sunriseUtc, "morning", timeDisplay);
  const sunset = formatDaylightEventTime(parsed.sunsetUtc, "evening", timeDisplay);
  const ecet = formatDaylightEventTime(parsed.ecetUtc, "evening", timeDisplay);

  const sunItems = [
    bcmt ? `BCMT ${bcmt}` : null,
    sunrise ? `SR ${sunrise}` : null,
    sunset ? `SS ${sunset}` : null,
    ecet ? `ECET ${ecet}` : null,
  ].filter((item): item is string => item !== null);

  // beside a latest takeoff a sunset margin would read as time left until it
  const marginSummary =
    parsed.marginBeforeSunsetMin !== undefined && !parsed.latestTakeoffUtc
      ? formatDaylightMargin(parsed.marginBeforeSunsetMin)
      : null;
  const trimmedReason = finding.reason.trim();
  const isExactMarginMatch =
    marginSummary !== null && trimmedReason.toLowerCase() === marginSummary.trim().toLowerCase();
  const reasonHasSunsetMargin = /before sunset|after sunset/i.test(trimmedReason);
  const showMarginSummary =
    marginSummary !== null && (isExactMarginMatch || !reasonHasSunsetMargin);
  const showReason = trimmedReason.length > 0 && !isExactMarginMatch;

  const content = (
    <div className="flex w-full items-center justify-between gap-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm font-semibold text-foreground">Daylight</span>
          {showMarginSummary ? (
            <span className="text-xs font-medium text-muted-foreground">{marginSummary}</span>
          ) : null}
        </div>
        {sunItems.length > 0 ? (
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-xs text-muted-foreground">
            {sunItems.map((item) => (
              <span key={item} className="whitespace-nowrap">
                {item}
              </span>
            ))}
          </div>
        ) : null}
        {showReason ? <p className="text-xs text-muted-foreground">{finding.reason}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {effective.rating ? (
          <RatingChip
            rating={effective.rating}
            subType={effective.subType}
            exceedsRed={Boolean(finding.exceeds_red)}
            expired={isExpiredCheck(finding, effective)}
          />
        ) : null}
        {onSelect ? (
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        ) : null}
      </div>
    </div>
  );

  if (onSelect) {
    return (
      <button
        type="button"
        data-slot="daylight-row"
        onClick={() => onSelect(finding)}
        className={cn(
          "flex min-h-11 w-full cursor-pointer items-center border-t border-border-soft px-3.5 py-2.5 text-left transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring",
          isSelected && "bg-accent-soft",
          className,
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      data-slot="daylight-row"
      className={cn(
        "flex min-h-11 w-full items-center border-t border-border-soft px-3.5 py-2.5",
        className,
      )}
    >
      {content}
    </div>
  );
}
