import { cn } from "cn";
import { TriangleAlert } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";

import type { AppRatingSubType, Rating } from "./types";

// false from the end of the departure window, after which nothing is marked as expired
export const ExpiryMarkContext = createContext(true);

interface RatingChipProps {
  rating: Rating;
  subType?: AppRatingSubType | null;
  exceedsRed?: boolean;
  size?: "sm" | "lg";
  variant?: "standard" | "count";
  count?: number;
  // its data has passed its end, or the briefing is forced stale
  expired?: boolean;
  className?: string;
}

interface DirectionChipProps {
  rating: Rating;
  subType?: AppRatingSubType | null;
  hasExceedsRed?: boolean;
  variant?: "hero" | "compact";
  expired?: boolean;
  className?: string;
}

const RATING_SYMBOLS: Readonly<Record<Rating, string>> = {
  green: "●",
  amber: "▲",
  red: "■",
  purple: "◆",
  unknown: "?",
};

const STANDARD_TONE_CLASSES: Readonly<Record<Rating, string>> = {
  green: "border-rating-green-border bg-rating-green-tint text-rating-green-text",
  amber: "border-rating-amber-border bg-rating-amber-tint text-rating-amber-text",
  red: "border-rating-red-border bg-rating-red-tint text-rating-red-text",
  purple: "border-rating-purple-border bg-rating-purple-tint text-rating-purple-text",
  unknown:
    "rating-chip-unknown border-rating-unknown-border bg-rating-unknown-bg text-rating-unknown-fg",
};

// what is left of a GREEN which cannot be trusted
const WAS_GREEN_CLASSES =
  "border-2 border-dashed border-muted-foreground bg-transparent text-muted-foreground";

const COUNT_TONE_CLASSES: Readonly<Record<Rating, string>> = {
  green: "border-rating-green-border bg-rating-green-tint-subtle text-rating-green-text",
  amber: "border-rating-amber-border bg-rating-amber-tint-subtle text-rating-amber-text",
  red: "border-rating-red-border bg-rating-red-tint-subtle text-rating-red-text",
  purple: "border-rating-purple-border bg-rating-purple-tint-subtle text-rating-purple-text",
  unknown:
    "rating-chip-unknown border-rating-unknown-border bg-rating-unknown-bg text-rating-unknown-fg",
};

function formatStandardText(rating: Rating, subType?: AppRatingSubType | null): string {
  switch (rating) {
    case "green":
      return "GREEN";
    case "amber":
      return subType === "incomplete" ? "AMBER · incomplete" : "AMBER";
    case "red":
      return "RED";
    case "purple":
      if (subType === "judgement") {
        return "PURPLE · judgement";
      }
      if (subType === "incomplete") {
        return "PURPLE · incomplete";
      }
      return "PURPLE";
    case "unknown":
      return "UNKNOWN";
  }
}

function formatCountText(rating: Rating, count: number, subType?: AppRatingSubType | null): string {
  switch (rating) {
    case "green":
      return `${count} GREEN`;
    case "amber":
      return `${count} AMBER`;
    case "red":
      return `${count} RED`;
    case "purple":
      if (subType === "judgement") {
        return `${count} judgement`;
      }
      if (subType === "incomplete") {
        return `${count} incomplete`;
      }
      return `${count} PURPLE`;
    case "unknown":
      return `${count} UNKNOWN`;
  }
}

export function RatingChip({
  rating,
  subType = null,
  exceedsRed = false,
  size = "sm",
  variant = "standard",
  count,
  expired = false,
  className,
}: RatingChipProps) {
  const isMarkShown = useContext(ExpiryMarkContext);
  const isCount = variant === "count";
  const isWasGreen = rating === "purple" && subType === "stale";
  const isExpired = expired && isMarkShown && !isCount && !isWasGreen;
  const isJudgement = !isCount && rating === "purple" && subType === "judgement";
  const showExceedsRedIcon =
    exceedsRed && (rating === "amber" || (rating === "purple" && subType === "judgement"));

  const symbol = RATING_SYMBOLS[rating];
  const text =
    isCount && count !== undefined
      ? formatCountText(rating, count, subType)
      : formatStandardText(rating, subType);
  let content: ReactNode = `${symbol} ${text}`;
  if (isWasGreen) {
    content = isCount ? `${count} was GREEN` : "was GREEN";
  } else if (showExceedsRedIcon) {
    content = (
      <>
        {`${symbol} `}
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
        {` ${text}`}
        <span className="sr-only">, exceeds RED limit</span>
      </>
    );
  }

  return (
    <span
      data-slot="rating-chip"
      data-rating={rating}
      data-sub-type={subType ?? undefined}
      data-exceeds-red={showExceedsRedIcon ? "true" : undefined}
      data-expired={isExpired ? "true" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full leading-none tracking-[0.015em] whitespace-nowrap",
        isCount ? "border px-2 font-semibold" : "border-[1.5px] font-bold",
        size === "lg" ? "h-[34px] px-3 text-sm" : "h-6 px-2.5 text-[11px]",
        isWasGreen
          ? WAS_GREEN_CLASSES
          : isCount
            ? COUNT_TONE_CLASSES[rating]
            : STANDARD_TONE_CLASSES[rating],
        // the mark replaces the inner ring of a judgement
        isJudgement && !isExpired && "rating-chip-judgement",
        isExpired && "rating-chip-expired border-2 border-dashed",
        // half a pixel less for the wider border, so that the pill keeps its size
        isExpired && (size === "lg" ? "px-[11.5px]" : "px-[9.5px]"),
        className,
      )}
    >
      {content}
      {isExpired ? <span className="sr-only">, expired</span> : null}
    </span>
  );
}

export function DirectionChip({
  rating,
  subType = null,
  hasExceedsRed = false,
  variant = "hero",
  expired = false,
  className,
}: DirectionChipProps) {
  const isMarkShown = useContext(ExpiryMarkContext);
  const isExpired = expired && isMarkShown;
  const isHero = variant === "hero";
  const isSplitJudgement =
    hasExceedsRed && (rating === "amber" || (rating === "purple" && subType === "judgement"));

  if (isSplitJudgement) {
    const leftText = rating === "amber" ? "▲ AMBER" : "◆ PURPLE";
    const ariaLabel = `${rating === "amber" ? "AMBER" : "PURPLE"}, judgement needed, exceeds RED limit${isExpired ? ", expired" : ""}`;
    const leftTone =
      rating === "amber"
        ? "bg-rating-amber-tint text-rating-amber-text"
        : "bg-rating-purple-tint text-rating-purple-text";
    const outerBorder =
      rating === "amber" ? "border-rating-amber-border" : "border-rating-purple-border";

    return (
      <span
        role="img"
        data-slot="direction-chip"
        data-rating={rating}
        data-split="judgement"
        data-expired={isExpired ? "true" : undefined}
        aria-label={ariaLabel}
        className={cn(
          "inline-flex shrink-0 items-stretch overflow-hidden rounded-full border-[1.5px] leading-none font-bold tracking-[0.015em] whitespace-nowrap",
          isHero ? "h-[34px] text-sm" : "h-6 text-[11px]",
          outerBorder,
          isExpired && "border-2 border-dashed",
          className,
        )}
      >
        <span
          className={cn(
            "inline-flex items-center",
            isHero ? "pr-2.5 pl-3" : "pr-1.5 pl-2.5",
            leftTone,
            isExpired &&
              (rating === "amber" ? "rating-half-expired-amber" : "rating-half-expired-purple"),
          )}
        >
          {leftText}
        </span>
        <span
          className={cn(
            "inline-flex items-center gap-1 border-l border-rating-purple-border bg-rating-purple-tint font-bold text-rating-purple-text",
            isHero ? "pr-3 pl-2 text-xs" : "pr-2.5 pl-1.5",
            isExpired && "rating-half-expired-purple",
          )}
        >
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          {isHero ? <span>judgement</span> : null}
        </span>
      </span>
    );
  }

  return (
    <RatingChip
      rating={rating}
      subType={subType}
      exceedsRed={false}
      size={isHero ? "lg" : "sm"}
      variant="standard"
      expired={expired}
      className={className}
    />
  );
}
