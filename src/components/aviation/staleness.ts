import { useEffect, useState } from "react";

import { latestNowMs, recheckCorrectedClock, serverNowMs } from "@/lib/api-client";
import { isDeviceClockBehind } from "@/lib/time";

import type { AppRatingSubType, BriefingSnapshotDetail, Direction, Finding, Rating } from "./types";

export interface EffectiveRating {
  rating: Rating | null;
  subType: AppRatingSubType | null;
  isStale: boolean;
}

export interface EffectiveDirection {
  rating: Rating;
  subType: AppRatingSubType | null;
  isStale: boolean;
}

export function useDeviceClock(intervalMs = 30_000, injectedNow?: Date): Date {
  const [now, setNow] = useState<Date>(() => injectedNow ?? new Date());

  useEffect(() => {
    if (injectedNow) {
      return;
    }
    const tick = () => {
      recheckCorrectedClock();
      setNow(new Date());
    };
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
    // a GREEN without an end is not known to hold at any time
    return finding.rating === "green"
      ? { rating: "purple", subType: "stale", isStale: true }
      : { rating: finding.rating, subType: baseSubType, isStale: false };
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

// a GREEN direction without a GREEN check is not known to hold at any time
export function isGreenWithoutCheck(
  direction: Direction,
  findings: ReadonlyArray<Finding>,
): boolean {
  return (
    direction.rating === "green" &&
    !findings.some((finding) => finding.kind === "check" && finding.rating === "green")
  );
}

// the same for one aerodrome of a route, which the GREEN checks of another do not cover
export function hasGreenAerodromeWithoutCheck(
  snapshot: Pick<BriefingSnapshotDetail, "aerodromes" | "findings">,
): boolean {
  return (snapshot.aerodromes ?? []).some(
    (aerodrome) =>
      aerodrome.reference_data &&
      isGreenWithoutCheck(
        aerodrome.rating,
        snapshot.findings.filter((finding) => finding.subject_role === aerodrome.role),
      ),
  );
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

  const hasNoGreenCheck = isGreenWithoutCheck(
    autoDirection,
    effectiveFindings.map(({ finding }) => finding),
  );
  if (
    hasNoGreenCheck ||
    (autoDirection.rating === "green" && (anyTransitionedToStale || isClockBehind))
  ) {
    return { rating: "purple", subType: "stale", isStale: true };
  }

  return {
    rating: autoDirection.rating,
    subType: autoDirection.sub_type ?? null,
    isStale: anyStale,
  };
}

// the backend ends the GREEN of an early briefing 2 h before ETD, so that observations are read before departure
const OBSERVATIONS_DUE_BEFORE_ETD_MS = 2 * 60 * 60 * 1000;

// whether a GREEN briefing is stale only because departure is within 2 h, and ETD is still ahead
export function isGreenEndedBeforeDeparture(
  snapshot: BriefingSnapshotDetail,
  etdUtc: string,
  deviceNow: Date,
): boolean {
  const dueMs = Date.parse(etdUtc) - OBSERVATIONS_DUE_BEFORE_ETD_MS;
  // NaN when one end is unreadable, and below dueMs when a GREEN ends earlier: neither equals dueMs
  const firstEndMs = Math.min(
    ...snapshot.findings
      .filter((finding) => finding.kind === "check" && finding.rating === "green")
      .map((finding) => Date.parse(finding.stale_at ?? "")),
  );
  return (
    snapshot.auto_direction.rating === "green" &&
    !hasGreenAerodromeWithoutCheck(snapshot) &&
    firstEndMs === dueMs &&
    latestNowMs(deviceNow.getTime()) >= dueMs &&
    // from ETD on, "Before you go" says that the departure time has passed; it uses the same clock
    serverNowMs(deviceNow.getTime()) < Date.parse(etdUtc)
  );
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
