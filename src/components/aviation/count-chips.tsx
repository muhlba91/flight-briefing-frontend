import { cn } from "cn";

import { resolveEffectiveFindingRating } from "@/lib/briefing-trust";

import { RatingChip } from "./rating-chip";
import type { Finding } from "./types";

interface RatingCountChipsProps {
  findings: readonly Finding[];
  deviceNow?: Date;
  isClockBehind?: boolean;
  forceStale?: boolean;
  isCheckedInTime?: boolean;
  notCheckedCount?: number;
  notCheckedHref?: string;
  onNotCheckedClick?: () => void;
  className?: string;
}

export function RatingCountChips({
  findings,
  deviceNow,
  isClockBehind = false,
  forceStale = false,
  isCheckedInTime = false,
  notCheckedCount = 0,
  notCheckedHref = "#not-checked",
  onNotCheckedClick,
  className,
}: RatingCountChipsProps) {
  const degradeGreenToStale = isClockBehind || forceStale;
  let judgementCount = 0;
  let judgementExceedsRed = false;
  let redCount = 0;
  let unknownCount = 0;
  let amberCount = 0;
  let amberExceedsRed = false;
  let incompleteCount = 0;
  let staleCount = 0;
  let otherPurpleCount = 0;
  let greenCount = 0;

  for (const finding of findings) {
    if (finding.kind === "note") {
      continue;
    }
    const effective = deviceNow
      ? resolveEffectiveFindingRating(finding, deviceNow, degradeGreenToStale, isCheckedInTime)
      : { rating: finding.rating ?? null, subType: finding.sub_type ?? null, isStale: false };

    switch (effective.rating) {
      case "red":
        redCount += 1;
        break;
      case "unknown":
        unknownCount += 1;
        break;
      case "amber":
        amberCount += 1;
        if (finding.exceeds_red) {
          amberExceedsRed = true;
        }
        break;
      case "purple":
        if (effective.subType === "judgement") {
          judgementCount += 1;
          if (finding.exceeds_red) {
            judgementExceedsRed = true;
          }
        } else if (effective.subType === "stale") {
          staleCount += 1;
        } else if (effective.subType === "incomplete") {
          incompleteCount += 1;
        } else {
          otherPurpleCount += 1;
        }
        break;
      case "green":
        greenCount += 1;
        break;
      case null:
        break;
    }
  }

  const showNotCheckedLink = notCheckedCount > 0;
  const trailingParts: string[] = [];
  if (greenCount > 0) {
    trailingParts.push(`${greenCount} GREEN`);
  }
  if (showNotCheckedLink) {
    trailingParts.push(`${notCheckedCount} not checked ↓`);
  }
  const trailingText = trailingParts.join(" · ");

  return (
    <div
      data-slot="rating-count-chips"
      className={cn("flex flex-wrap items-center gap-1.5", className)}
    >
      {judgementCount > 0 ? (
        <RatingChip
          rating="purple"
          subType="judgement"
          exceedsRed={judgementExceedsRed}
          variant="count"
          count={judgementCount}
        />
      ) : null}
      {redCount > 0 ? <RatingChip rating="red" variant="count" count={redCount} /> : null}
      {unknownCount > 0 ? (
        <RatingChip rating="unknown" variant="count" count={unknownCount} />
      ) : null}
      {amberCount > 0 ? (
        <RatingChip
          rating="amber"
          exceedsRed={amberExceedsRed}
          variant="count"
          count={amberCount}
        />
      ) : null}
      {staleCount > 0 ? (
        <RatingChip rating="purple" subType="stale" variant="count" count={staleCount} />
      ) : null}
      {incompleteCount > 0 ? (
        <RatingChip rating="purple" subType="incomplete" variant="count" count={incompleteCount} />
      ) : null}
      {otherPurpleCount > 0 ? (
        <RatingChip rating="purple" variant="count" count={otherPurpleCount} />
      ) : null}
      {showNotCheckedLink ? (
        <a
          href={notCheckedHref}
          onClick={onNotCheckedClick}
          className="inline-flex min-h-11 items-center rounded-md px-1.5 text-xs font-medium text-primary underline-offset-4 visited:text-primary hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring active:text-primary"
        >
          {trailingText}
        </a>
      ) : greenCount > 0 ? (
        <span className="inline-flex items-center px-1 text-xs font-medium text-muted-foreground">
          {trailingText}
        </span>
      ) : null}
    </div>
  );
}
