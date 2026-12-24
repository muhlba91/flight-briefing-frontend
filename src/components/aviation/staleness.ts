import { useEffect, useState } from "react";

import { latestNowMs } from "@/lib/api-client";
import { isDeviceClockBehind } from "@/lib/time";

import type { BriefingSnapshotDetail, Direction, Finding, Rating, RatingSubType } from "./types";

export interface EffectiveRating {
  rating: Rating | null;
  subType: RatingSubType | null;
  isStale: boolean;
}

export interface EffectiveDirection {
  rating: Rating;
  subType: RatingSubType | null;
  isStale: boolean;
}

export function useDeviceClock(intervalMs = 30_000, injectedNow?: Date): Date {
  const [now, setNow] = useState<Date>(() => injectedNow ?? new Date());

  useEffect(() => {
    if (injectedNow) {
      return;
    }
    const tick = () => setNow(new Date());
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        tick();
      }
    };
    const id = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", tick);
    };
  }, [intervalMs, injectedNow]);

  return injectedNow ?? now;
}

export function isSnapshotClockBehind(snapshot: BriefingSnapshotDetail, deviceNow: Date): boolean {
  if (
    isDeviceClockBehind(snapshot.oldest_input_at, deviceNow) ||
    isDeviceClockBehind(snapshot.created_at, deviceNow)
  ) {
    return true;
  }
  return snapshot.inputs.some((input) => isDeviceClockBehind(input.fetched_at, deviceNow));
}

export function getEffectiveFindingRating(
  finding: Finding,
  deviceNow: Date,
  isClockBehind = false,
): EffectiveRating {
  if (finding.kind === "note" || !finding.rating) {
    return { rating: null, subType: null, isStale: false };
  }

  const baseSubType = finding.sub_type ?? null;
  if (isClockBehind) {
    if (finding.rating === "green") {
      return { rating: "purple", subType: "stale", isStale: true };
    }
    return { rating: finding.rating, subType: baseSubType, isStale: true };
  }

  if (!finding.stale_at) {
    return { rating: finding.rating, subType: baseSubType, isStale: false };
  }

  const staleAt = new Date(finding.stale_at);
  const isStale =
    Number.isNaN(staleAt.getTime()) || latestNowMs(deviceNow.getTime()) >= staleAt.getTime();
  if (!isStale) {
    return { rating: finding.rating, subType: baseSubType, isStale: false };
  }

  // only GREEN degrades client-side when stale; worse ratings stand with isStale = true
  if (finding.rating === "green") {
    return { rating: "purple", subType: "stale", isStale: true };
  }

  return { rating: finding.rating, subType: baseSubType, isStale: true };
}

export function getEffectiveAutoDirection(
  autoDirection: Direction,
  effectiveFindings: ReadonlyArray<{ finding: Finding; effective: EffectiveRating }>,
  isClockBehind = false,
): EffectiveDirection {
  const anyTransitionedToStale = effectiveFindings.some(
    ({ finding, effective }) =>
      finding.rating === "green" &&
      effective.rating === "purple" &&
      effective.subType === "stale" &&
      effective.isStale,
  );
  const anyStale = isClockBehind || effectiveFindings.some(({ effective }) => effective.isStale);

  if (autoDirection.rating === "green" && (anyTransitionedToStale || isClockBehind)) {
    return { rating: "purple", subType: "stale", isStale: true };
  }

  return {
    rating: autoDirection.rating,
    subType: autoDirection.sub_type ?? null,
    isStale: anyStale,
  };
}

function displaySortRank(finding: Finding, deviceNow?: Date, isClockBehind = false): number {
  if (finding.kind === "note") {
    return 8;
  }

  const effective = deviceNow
    ? getEffectiveFindingRating(finding, deviceNow, isClockBehind)
    : { rating: finding.rating ?? null, subType: finding.sub_type ?? null, isStale: false };

  switch (effective.rating) {
    case "red":
      return 0;
    case "amber":
      return finding.exceeds_red ? 1 : 4;
    case "purple":
      if (effective.subType === "judgement") {
        return finding.exceeds_red ? 2 : 5;
      }
      return 6;
    case "unknown":
      return 3;
    case "green":
      return 7;
    case null:
      return 8;
  }
}

export function sortFindingsForDisplay<T extends Finding>(
  findings: readonly T[],
  deviceNow?: Date,
  isClockBehind = false,
): T[] {
  return [...findings].sort(
    (a, b) =>
      displaySortRank(a, deviceNow, isClockBehind) - displaySortRank(b, deviceNow, isClockBehind),
  );
}
