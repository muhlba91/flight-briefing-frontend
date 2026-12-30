import { useEffect, useState } from "react";

import { latestNowMs, recheckCorrectedClock, serverNowMs } from "@/lib/api-client";
import { isDeviceClockBehind } from "@/lib/time";

import {
  type AppRatingSubType,
  type BriefingSnapshotDetail,
  type Direction,
  type Finding,
  type Rating,
  readString,
} from "./types";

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

// the departure refresh window of a GREEN briefing, in minutes, when it is stale only because departure is within
// it and ETD is still ahead; else null
export function getEndedDepartureWindowMin(
  snapshot: BriefingSnapshotDetail,
  etdUtc: string,
  deviceNow: Date,
): number | null {
  const green = snapshot.findings.filter(
    (finding) => finding.kind === "check" && finding.rating === "green",
  );
  // NaN when one end is unreadable or without a GREEN check, which no window equals
  const firstEndMs = Math.min(...green.map((finding) => Date.parse(finding.stale_at ?? "")));
  // the backend names the time at which an early briefing ends, so that observations are read before departure
  const isDepartureEnd = green.some(
    (finding) =>
      Date.parse(finding.stale_at ?? "") === firstEndMs &&
      Date.parse(readString(finding.values, "departure_refresh_utc") ?? "") === firstEndMs,
  );
  const isEnded =
    snapshot.auto_direction.rating === "green" &&
    !hasGreenAerodromeWithoutCheck(snapshot) &&
    isDepartureEnd &&
    latestNowMs(deviceNow.getTime()) >= firstEndMs &&
    // from ETD on, "Before you go" says that the departure time has passed; it uses the same clock
    serverNowMs(deviceNow.getTime()) < Date.parse(etdUtc);
  return isEnded ? Math.round((Date.parse(etdUtc) - firstEndMs) / 60_000) : null;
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
