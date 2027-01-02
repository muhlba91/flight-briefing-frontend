import type {
  BriefingSnapshotDetail,
  Finding,
  FlightRoute,
  SnapshotAerodrome,
  SubjectRole,
} from "@/api";
import {
  type EffectiveDirection,
  getEffectiveAutoDirection,
} from "@/components/aviation/staleness";
import type { AppNotCheckedItem } from "@/components/aviation/types";
import { isolate } from "@/lib/bidi";
import { resolveEffectiveFindingRating } from "@/lib/briefing-trust";
import { formatSubject } from "@/lib/flights";
import { type TimeDisplay, tryFormatFlightTime } from "@/lib/time";

export const ROLE_LABELS: Record<SubjectRole, string> = {
  quick_check: "Quick check",
  departure: "Departure",
  destination: "Destination",
  alternate: "Alternate",
};

// the same limit as the one by which the backend leaves such an alternate out of a briefing
const SAME_AERODROME_NM = 0.1;

export function isAlternateDestination(
  route: Pick<FlightRoute, "alternate" | "points" | "totals">,
): boolean {
  const { alternate, points, totals } = route;
  const destination = points.at(-1);
  if (!alternate || !destination) {
    return false;
  }
  const distance = totals.alternate_distance_nm;
  return (
    Boolean(alternate.icao && alternate.icao === destination.icao) ||
    (distance != null && distance <= SAME_AERODROME_NM)
  );
}

// the TAF trend of a ceiling is a rating of its own, which may be GREEN beside any other; it is
// marked as ended and keeps its rating, so that it is drawn as a "was GREEN"
export function endTrendGreens(findings: readonly Finding[]): Finding[] {
  return findings.map((finding) =>
    finding.values?.taf_trend_rating === "green"
      ? { ...finding, values: { ...finding.values, taf_trend_ended: true } }
      : finding,
  );
}

// a GREEN without an end is stale everywhere it is shown; other ratings stay as they are
export function endGreens(findings: readonly Finding[]): Finding[] {
  return endTrendGreens(findings).map((finding) =>
    finding.rating === "green" ? { ...finding, stale_at: null } : finding,
  );
}

export interface RouteAerodromeView {
  aerodrome: SnapshotAerodrome;
  blockId: string;
  subject: string;
  findings: Finding[];
  // null without aerodrome data, which has no rating
  direction: EffectiveDirection | null;
  hasExceedsRed: boolean;
  times: string;
}

function formatTimes(
  aerodrome: SnapshotAerodrome,
  timeDisplay: TimeDisplay,
  etdUtc: string,
): string {
  const { role, time_utc: time, window_start: start, window_end: end } = aerodrome;
  const label = role === "departure" ? "ETD" : "ETA";
  if (!time) {
    return "no arrival time";
  }
  const format = (iso: string) => tryFormatFlightTime(iso, etdUtc, timeDisplay);
  const at = `${label} ${format(time)}`;
  return aerodrome.reference_data && start && end
    ? `${format(start)} to ${format(end)} · ${at}`
    : at;
}

export function toRouteAerodromeViews(
  aerodromes: readonly SnapshotAerodrome[],
  findings: readonly Finding[],
  deviceNow: Date,
  forceStale: boolean,
  timeDisplay: TimeDisplay,
  etdUtc: string,
  isCheckedInTime = false,
): RouteAerodromeView[] {
  return aerodromes.map((aerodrome) => {
    const own = findings.filter((finding) => finding.subject_role === aerodrome.role);
    const checks = own
      .filter((finding) => finding.kind === "check")
      .map((finding) => ({
        finding,
        effective: resolveEffectiveFindingRating(finding, deviceNow, forceStale, isCheckedInTime),
      }));
    return {
      aerodrome,
      blockId: `aerodrome-${aerodrome.role}`,
      subject: formatSubject(aerodrome.subject),
      findings: own,
      direction: aerodrome.reference_data
        ? getEffectiveAutoDirection(aerodrome.rating, checks, forceStale)
        : null,
      hasExceedsRed: checks.some(({ finding }) => finding.exceeds_red),
      times: formatTimes(aerodrome, timeDisplay, etdUtc),
    };
  });
}

// the aerodrome which the backend names as deciding, with the reason of a check which has its rating
export function describeDeciding(
  deciding: BriefingSnapshotDetail["deciding"],
  sortedChecks: readonly Finding[],
  rating: SnapshotAerodrome["rating"] | undefined,
): string | null {
  if (!deciding) {
    return null;
  }
  const own = sortedChecks.filter((finding) => finding.subject_role === deciding.role);
  // the order of the findings is not the one by which the backend rates an aerodrome
  const quoted =
    own.find(
      (finding) =>
        finding.rating === rating?.rating &&
        (finding.sub_type ?? null) === (rating?.sub_type ?? null),
    ) ?? own[0];
  return quoted
    ? `${ROLE_LABELS[deciding.role]} ${isolate(formatSubject(deciding.subject))}: ${quoted.reason}`
    : `The ${deciding.role} cannot be checked.`;
}

// each entry of an aerodrome names it and its role; the others stay as they are
export function toRouteNotChecked(
  items: readonly AppNotCheckedItem[],
  aerodromes: readonly SnapshotAerodrome[],
): AppNotCheckedItem[] {
  return items.map((item) => {
    const aerodrome = aerodromes.find(({ role }) => role === item.subject_role);
    if (!aerodrome) {
      // an alternate which is the destination is not among the rated aerodromes
      return item.subject_role === "alternate" && item.reason === "not_provided" && item.subject
        ? {
            ...item,
            scope: ROLE_LABELS.alternate,
            item: isolate(formatSubject(item.subject)),
            detail: "Same as the destination",
          }
        : item;
    }
    const scope = ROLE_LABELS[aerodrome.role];
    const subject = isolate(formatSubject(aerodrome.subject));
    if (!aerodrome.reference_data) {
      const name = aerodrome.name ? `${subject} ${isolate(aerodrome.name)}` : subject;
      return { ...item, scope, item: name, detail: "Not in the aerodrome data" };
    }
    // the backend names the aerodrome in some of its texts, which the subject in front already does
    const text = item.item.split(`(${aerodrome.subject}): `).at(-1);
    return { ...item, scope, item: `${subject}: ${text}` };
  });
}

// for values which no longer hold: the way and its distances stay
export function withoutRouteTimes(route: FlightRoute): FlightRoute {
  const { totals, legs } = route;
  return {
    ...route,
    perf_options: null,
    legs: legs.map((leg) => ({ ...leg, ete_min: null, tas_kt: null })),
    totals: {
      ...totals,
      ete_min: null,
      eta_utc: null,
      alternate_ete_min: null,
      alternate_eta_utc: null,
    },
  };
}
