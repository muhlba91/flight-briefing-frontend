import { useEffect, useState } from "react";

import { latestNowMs, recheckCorrectedClock } from "@/lib/api-client";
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
  // a rated check under it has passed its end, or the briefing is forced stale
  isExpired: boolean;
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

// PURPLE with `stale` is shown as "was GREEN": it is what is left of a GREEN which cannot be trusted
export function getEffectiveFindingRating(
  finding: Finding,
  deviceNow: Date,
  isForced = false,
  // an expired GREEN of a briefing which was checked in time keeps its color
  isCheckedInTime = false,
): EffectiveRating {
  if (finding.kind === "note" || !finding.rating) {
    return { rating: null, subType: null, isStale: false };
  }

  const kept = { rating: finding.rating, subType: finding.sub_type ?? null };
  const ended: EffectiveRating =
    finding.rating === "green"
      ? { rating: "purple", subType: "stale", isStale: true }
      : { ...kept, isStale: true };
  if (isForced) {
    return ended;
  }

  if (!finding.stale_at) {
    // a GREEN without an end is not known to hold at any time
    return finding.rating === "green" ? ended : { ...kept, isStale: false };
  }

  const staleAtMs = Date.parse(finding.stale_at);
  if (Number.isNaN(staleAtMs)) {
    return ended;
  }
  if (latestNowMs(deviceNow.getTime()) < staleAtMs) {
    return { ...kept, isStale: false };
  }
  return isCheckedInTime ? { ...kept, isStale: true } : ended;
}

// whether the pill of a check takes the expired mark; an UNKNOWN one has nothing which could expire
export function isExpiredCheck(finding: Finding, effective: EffectiveRating): boolean {
  return effective.isStale && finding.rating !== "unknown";
}

export interface WeatherEnd {
  iso: string;
  ms: number;
  // whether the next forecast being due is what ends it
  isForecastDue: boolean;
}

// the earliest end of the weather checks which have a rating, as the server names it for the list
export function earliestWeatherEnd(findings: ReadonlyArray<Finding>): WeatherEnd | null {
  let end = null as WeatherEnd | null;
  for (const finding of findings) {
    const { kind, check_code, rating, stale_at } = finding;
    if (kind !== "check" || check_code === "daylight" || !rating || rating === "unknown") {
      continue;
    }
    const ms = Date.parse(stale_at ?? "");
    if (!stale_at || Number.isNaN(ms) || (end && ms > end.ms)) {
      continue;
    }
    const isForecastDue =
      Date.parse(readString(finding.values, "next_forecast_due_utc") ?? "") === ms;
    const isDueToo: boolean = end?.ms === ms && end.isForecastDue;
    end = { iso: stale_at, ms, isForecastDue: isForecastDue || isDueToo };
  }
  return end;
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
  const isExpired =
    isClockBehind ||
    effectiveFindings.some(({ finding, effective }) => isExpiredCheck(finding, effective));
  if (
    hasNoGreenCheck ||
    (autoDirection.rating === "green" && (anyTransitionedToStale || isClockBehind))
  ) {
    return { rating: "purple", subType: "stale", isStale: true, isExpired };
  }

  return {
    rating: autoDirection.rating,
    subType: autoDirection.sub_type ?? null,
    isStale: anyStale,
    isExpired,
  };
}

function displaySortRank(
  finding: Finding,
  deviceNow?: Date,
  isForced = false,
  isCheckedInTime = false,
): number {
  if (finding.kind === "note") {
    return 8;
  }

  const effective = deviceNow
    ? getEffectiveFindingRating(finding, deviceNow, isForced, isCheckedInTime)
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
  isForced = false,
  isCheckedInTime = false,
): T[] {
  const rank = (finding: Finding) => displaySortRank(finding, deviceNow, isForced, isCheckedInTime);
  return [...findings].sort((a, b) => rank(a) - rank(b));
}
