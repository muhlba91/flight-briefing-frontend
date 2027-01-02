import { cn } from "cn";
import { AlertCircle, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

export const UNVERIFIED_AIRCRAFT_MESSAGE =
  "Aircraft profile unverified: verify against POH/weighing report";

interface UnverifiedBannerProps {
  registration?: ReactNode;
  onReview?: () => void;
  reviewLabel?: string;
  isReviewDisabled?: boolean;
  className?: string;
}

export function UnverifiedBanner({
  registration,
  onReview,
  reviewLabel = "Review",
  isReviewDisabled = false,
  className,
}: UnverifiedBannerProps) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-2.5 rounded-xl border border-dashed border-muted-foreground bg-card px-3 py-2 text-sm text-card-foreground",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-full bg-note text-note-foreground"
      >
        <AlertCircle className="size-3.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        {registration ? (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <bdi className="min-w-0 font-mono text-xs font-semibold wrap-anywhere text-foreground">
              {registration}
            </bdi>
            <span className="rounded-full border border-dashed border-muted-foreground px-1.5 py-0 text-[11px] font-semibold text-foreground">
              unverified
            </span>
          </span>
        ) : null}
        <span className="font-semibold text-foreground">{UNVERIFIED_AIRCRAFT_MESSAGE}</span>
      </div>
      {onReview ? (
        <Button
          type="button"
          variant="ghost"
          disabled={isReviewDisabled}
          onClick={onReview}
          className="ml-auto min-h-11 shrink-0 gap-1 px-3 text-sm font-semibold text-primary hover:bg-accent hover:text-accent-foreground"
        >
          <span>{reviewLabel}</span>
          <ChevronRight className="size-4" aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
