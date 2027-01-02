import { serverNow } from "@/lib/api-client";
import {
  formatDataAge,
  formatDaylightEventTime,
  formatDaylightMargin,
  type TimeDisplay,
  tryFormatAviationDateTime,
  tryFormatAviationTime,
  tryFormatFlightTime,
  tryFormatUtcDate,
} from "@/lib/time";

import {
  type Finding,
  type InputStatus,
  type InputsStatusMissingItem,
  parseCeilingValues,
  parseCrosswindValues,
  parseDaylightValues,
  readNumber,
  readString,
  type SnapshotInput,
  type StationCategory,
} from "./types";

interface ValuePair {
  label: string;
  value: string;
}

export interface StationGapItem {
  key: string;
  station: string;
  source: string;
  status: InputStatus;
  reason: string;
  substitute?: string | null;
  expectedAt?: string | null;
}

const STATION_CATEGORY_LABELS: Readonly<Record<StationCategory, string>> = {
  own: "Own",
  reference: "Reference",
  distant_proxy: "Distant proxy",
  distant_pin: "Distant pin",
};

const INPUT_STATUS_LABELS: Readonly<Record<InputStatus, string>> = {
  ok: "OK",
  missing: "Missing",
  stale: "Stale",
  failed: "Failed",
  not_yet_available: "Not yet available",
  not_provided: "Not provided",
};

const INPUT_STATUS_REASONS: Readonly<Record<InputStatus, string>> = {
  ok: "Report available",
  missing: "No report available from this station",
  stale: "Report is older than the freshness window",
  failed: "Could not be fetched or read",
  not_yet_available: "Report is not yet issued for this time window",
  not_provided: "Station does not publish this report",
};

export function formatStationCategory(category: StationCategory): string {
  return STATION_CATEGORY_LABELS[category];
}

export function formatInputStatus(status: InputStatus): string {
  return INPUT_STATUS_LABELS[status];
}

export function tryFormatTime(
  iso: string | null | undefined,
  timeDisplay: TimeDisplay,
  etdUtc?: string | null,
): string {
  return iso ? tryFormatFlightTime(iso, etdUtc, timeDisplay) : "-";
}

export function tryFormatAge(iso: string | null | undefined, deviceNow: Date): string | null {
  if (!iso) {
    return null;
  }
  try {
    return formatDataAge(iso, serverNow(deviceNow));
  } catch {
    return null;
  }
}

// whole miles as the server writes them in its sentences: a half goes to the even number
export function formatWholeNm(distanceNm: number): string {
  const floor = Math.floor(distanceNm);
  const rounded = distanceNm - floor === 0.5 ? floor + (floor % 2) : Math.round(distanceNm);
  return `${rounded} NM`;
}

export function formatSignedFt(feet: number): string {
  // rounds to 0 without a sign of its own
  const rounded = Math.round(feet) || 0;
  return `${rounded < 0 ? "" : "+"}${rounded.toLocaleString("en-US")} ft`;
}

export function formatDistanceElev(input: SnapshotInput): string {
  const parts: string[] = [];
  if (input.distance_nm !== null && input.distance_nm !== undefined) {
    const bearing =
      input.bearing_deg !== null && input.bearing_deg !== undefined
        ? ` (${String(Math.round(input.bearing_deg)).padStart(3, "0")}°)`
        : "";
    parts.push(`${input.distance_nm.toFixed(1)} NM${bearing}`);
  }
  if (input.elev_diff_ft !== null && input.elev_diff_ft !== undefined) {
    parts.push(formatSignedFt(input.elev_diff_ft));
  }
  return parts.length > 0 ? parts.join(", ") : "-";
}

function compareValidity(a: SnapshotInput, b: SnapshotInput): number {
  return (Date.parse(a.valid_from ?? "") || 0) - (Date.parse(b.valid_from ?? "") || 0);
}

// one line per station whose request failed, so that its earlier report was used
export function describeCarriedOver(
  inputs: readonly SnapshotInput[],
  timeDisplay: TimeDisplay,
  etdUtc: string | null | undefined,
): string[] {
  const stations = new Map<string, Map<string, string>>();
  for (const input of orderTafsByValidity(inputs)) {
    if (input.carried_over) {
      const time = tryFormatTime(input.issued_at, timeDisplay, etdUtc);
      const reports = stations.get(stationOf(input)) ?? new Map<string, string>();
      // the two ends of a route list the same report each
      reports.set(`${input.source} ${time}`, `${time} ${input.source.toUpperCase()}`);
      stations.set(stationOf(input), reports);
    }
  }
  return [...stations].map(([station, reports]) => {
    const named = [...reports.values()];
    const [only] = named.length === 1 ? [...reports.keys()] : [];
    const used = only
      ? `${only.slice(only.indexOf(" ") + 1)} report is`
      : `${named.slice(0, -1).join(", ")} and ${named.at(-1)} are`;
    return `${station} not fetched. Its ${used} used.`;
  });
}

export function stationOf(input: SnapshotInput): string {
  return input.station_icao ?? input.subject;
}

// the TAFs of a station in the order of their validity, in the places which they take among all inputs
export function orderTafsByValidity(inputs: readonly SnapshotInput[]): SnapshotInput[] {
  const queues = new Map<string, SnapshotInput[]>();
  for (const input of inputs) {
    if (input.source === "taf") {
      queues.set(stationOf(input), [...(queues.get(stationOf(input)) ?? []), input]);
    }
  }
  for (const queue of queues.values()) {
    queue.sort(compareValidity);
  }
  return inputs.map((input) =>
    input.source === "taf" ? (queues.get(stationOf(input))?.shift() ?? input) : input,
  );
}

// only two TAFs of one station need their validity to be told apart
export function formatValidity(
  input: SnapshotInput,
  inputs: readonly SnapshotInput[],
  timeDisplay: TimeDisplay,
  etdUtc?: string | null,
): string | null {
  const tafs = inputs.filter(
    (other) => other.source === "taf" && stationOf(other) === stationOf(input),
  );
  if (input.source !== "taf" || tafs.length < 2 || !input.valid_from || !input.valid_to) {
    return null;
  }
  const days = new Set(
    tafs
      .flatMap((taf) => [taf.valid_from, taf.valid_to])
      .filter((iso) => typeof iso === "string")
      .map(tryFormatUtcDate),
  );
  if (etdUtc) {
    days.add(tryFormatUtcDate(etdUtc));
  }
  const format = days.size > 1 ? tryFormatAviationDateTime : tryFormatAviationTime;
  return `${format(input.valid_from, timeDisplay)} to ${format(input.valid_to, timeDisplay)}`;
}

function formatLimitNumber(value: number, unit: string): string {
  if (unit === "ft") {
    return `${Math.round(value).toLocaleString("en-US")} ft`;
  }
  const formatted = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${formatted} ${unit}`;
}

function readLimitPair(
  values: Record<string, unknown>,
  prefix: "personal_limit" | "red_limit",
): string | null {
  const candidates: ReadonlyArray<readonly [string, string]> = [
    [`${prefix}_kt`, "kt"],
    [`${prefix}_km`, "km"],
    [`${prefix}_ft`, "ft"],
    [`${prefix}_c`, "°C"],
    [`${prefix}_min`, "min"],
  ];
  for (const [key, unit] of candidates) {
    const num = readNumber(values, key);
    if (num !== undefined) {
      return formatLimitNumber(num, unit);
    }
  }
  return null;
}

export function buildValuePairs(finding: Finding, timeDisplay: TimeDisplay): ValuePair[] {
  const values = finding.values;
  if (!values) {
    return [];
  }

  const pairs: ValuePair[] = [];

  if (finding.check_code === "crosswind" || finding.check_code === "tailwind") {
    const parsed = parseCrosswindValues(values);
    if (parsed.designator) {
      const headingText =
        parsed.headingTrueDeg !== undefined ? ` (${Math.round(parsed.headingTrueDeg)}° T)` : "";
      pairs.push({ label: "Assumed runway", value: `RWY ${parsed.designator}${headingText}` });
    }
    if (parsed.steadyCrosswindKt !== undefined) {
      const display = parsed.steadyCrosswindDisplayKt ?? Math.ceil(parsed.steadyCrosswindKt);
      const side = parsed.crosswindSide ? ` ${parsed.crosswindSide}` : "";
      pairs.push({
        label: "Steady crosswind",
        value: `${display} kt${side} display (${parsed.steadyCrosswindKt.toFixed(1)} kt raw)`,
      });
    }
    if (parsed.gustCrosswindKt !== undefined) {
      const display = parsed.gustCrosswindDisplayKt ?? Math.ceil(parsed.gustCrosswindKt);
      pairs.push({
        label: "Gust crosswind",
        value: `${display} kt display (${parsed.gustCrosswindKt.toFixed(1)} kt raw)`,
      });
    }
    if (parsed.steadyHeadwindKt !== undefined) {
      const display = parsed.steadyHeadwindDisplayKt ?? Math.floor(parsed.steadyHeadwindKt);
      pairs.push({
        label: "Headwind",
        value: `${display} kt display (${parsed.steadyHeadwindKt.toFixed(1)} kt raw)`,
      });
    }
    if (
      parsed.steadyTailwindKt !== undefined &&
      (finding.check_code === "tailwind" || parsed.steadyTailwindKt > 0)
    ) {
      const display = parsed.steadyTailwindDisplayKt ?? Math.ceil(parsed.steadyTailwindKt);
      pairs.push({
        label: "Steady tailwind",
        value: `${display} kt display (${parsed.steadyTailwindKt.toFixed(1)} kt raw)`,
      });
    }
    if (
      parsed.gustTailwindKt !== undefined &&
      (finding.check_code === "tailwind" || parsed.gustTailwindKt > 0)
    ) {
      const display = parsed.gustTailwindDisplayKt ?? Math.ceil(parsed.gustTailwindKt);
      pairs.push({
        label: "Gust tailwind",
        value: `${display} kt display (${parsed.gustTailwindKt.toFixed(1)} kt raw)`,
      });
    }
    if (parsed.personalLimitKt !== undefined) {
      pairs.push({ label: "Personal limit", value: `${parsed.personalLimitKt} kt` });
    }
    if (parsed.redLimitKt !== undefined) {
      pairs.push({ label: "RED limit", value: `${parsed.redLimitKt} kt` });
    }
    if (parsed.pohLimitKt !== undefined) {
      pairs.push({ label: "POH demonstrated", value: `${parsed.pohLimitKt} kt` });
    }
    return pairs;
  }

  if (finding.check_code === "ceiling") {
    const parsed = parseCeilingValues(values);
    const fieldDisplayFt = parsed.ceilingDisplayFt ?? parsed.ceilingFieldFt;
    if (fieldDisplayFt !== undefined) {
      pairs.push({
        label: "Field ceiling",
        value: `${Math.round(fieldDisplayFt).toLocaleString("en-US")} ft AAL`,
      });
    }
    if (parsed.baseStationFt !== undefined) {
      pairs.push({
        label: "Station cloud base",
        value: `${Math.round(parsed.baseStationFt).toLocaleString("en-US")} ft`,
      });
    }
    if (parsed.personalLimitFt !== undefined) {
      pairs.push({
        label: "Personal limit",
        value: `${Math.round(parsed.personalLimitFt).toLocaleString("en-US")} ft`,
      });
    }
    if (parsed.redLimitFt !== undefined) {
      pairs.push({
        label: "Legal RED limit",
        value: `${Math.round(parsed.redLimitFt).toLocaleString("en-US")} ft`,
      });
    }
    return pairs;
  }

  if (finding.check_code === "daylight") {
    const parsed = parseDaylightValues(values);
    if (parsed.bcmtUtc) {
      pairs.push({
        label: "BCMT",
        value: formatDaylightEventTime(parsed.bcmtUtc, "morning", timeDisplay) || parsed.bcmtUtc,
      });
    }
    if (parsed.sunriseUtc) {
      pairs.push({
        label: "Sunrise",
        value:
          formatDaylightEventTime(parsed.sunriseUtc, "morning", timeDisplay) || parsed.sunriseUtc,
      });
    }
    if (parsed.sunsetUtc) {
      pairs.push({
        label: "Sunset",
        value:
          formatDaylightEventTime(parsed.sunsetUtc, "evening", timeDisplay) || parsed.sunsetUtc,
      });
    }
    if (parsed.ecetUtc) {
      pairs.push({
        label: "ECET",
        value: formatDaylightEventTime(parsed.ecetUtc, "evening", timeDisplay) || parsed.ecetUtc,
      });
    }
    if (parsed.latestTakeoffUtc) {
      pairs.push({
        label: "Latest takeoff",
        value:
          formatDaylightEventTime(parsed.latestTakeoffUtc, "evening", timeDisplay) ||
          parsed.latestTakeoffUtc,
      });
    }
    if (parsed.marginBeforeSunsetMin !== undefined) {
      const rawNote =
        parsed.marginBeforeSunsetRawMin !== undefined
          ? ` (${parsed.marginBeforeSunsetRawMin.toFixed(1)} min raw)`
          : "";
      pairs.push({
        label: "Sunset margin",
        value: `${formatDaylightMargin(parsed.marginBeforeSunsetMin)}${rawNote}`,
      });
    }
    return pairs;
  }

  const rawValue = readNumber(values, "raw_value");
  const displayValue = readString(values, "display_value");
  const unit = readString(values, "unit");
  if (displayValue || rawValue !== undefined) {
    const suffix = unit ? ` ${unit}` : "";
    const formatted =
      displayValue && rawValue !== undefined
        ? `${displayValue}${suffix} (${rawValue.toFixed(1)}${suffix} raw)`
        : displayValue
          ? `${displayValue}${suffix}`
          : `${rawValue?.toFixed(1) ?? ""}${suffix}`;
    pairs.push({ label: "Measured value", value: formatted });
  }

  const tempC = readNumber(values, "temp_c");
  if (tempC !== undefined) {
    pairs.push({ label: "Temperature", value: `${tempC.toFixed(1)} °C` });
  }
  const dewpointC = readNumber(values, "dewpoint_c");
  if (dewpointC !== undefined) {
    pairs.push({ label: "Dewpoint", value: `${dewpointC.toFixed(1)} °C` });
  }

  const personalLimit = readLimitPair(values, "personal_limit");
  if (personalLimit) {
    pairs.push({ label: "Personal limit", value: personalLimit });
  }
  const redLimit = readLimitPair(values, "red_limit");
  if (redLimit) {
    pairs.push({ label: "RED limit", value: redLimit });
  }

  return pairs;
}

export function buildStationGaps(
  finding: Finding,
  inputs: readonly SnapshotInput[],
  missingInputs: readonly InputsStatusMissingItem[],
): StationGapItem[] {
  if (finding.kind !== "check" || finding.check_code === "daylight") {
    return [];
  }

  // the two ends of a round trip share their subject
  const isOfOtherRole = (input: SnapshotInput) =>
    Boolean(finding.subject_role && input.subject_role) &&
    input.subject_role !== finding.subject_role;

  const subjectStationIcaos = new Set<string>();
  const subjectNonOkInputs: SnapshotInput[] = [];
  for (const input of inputs) {
    if (input.subject !== finding.subject || isOfOtherRole(input)) {
      continue;
    }
    if (input.station_icao) {
      subjectStationIcaos.add(input.station_icao);
    }
    if (input.status !== "ok" && input.source !== "aircraft" && input.source !== "reference") {
      subjectNonOkInputs.push(input);
    }
  }

  const subjectMissing = missingInputs.filter((item) => {
    // what the aircraft or the reference data lack is no gap of a station
    if (item.source === "aircraft" || item.source === "reference") {
      return false;
    }
    if (item.subject !== finding.subject && !subjectStationIcaos.has(item.subject)) {
      return false;
    }
    if (finding.subject_role && item.subject_role) {
      return item.subject_role === finding.subject_role;
    }
    // without a role, as in an older briefing, the inputs say which end it belongs to
    const matches = inputs.filter(
      (input) =>
        (input.station_icao === item.subject || input.subject === item.subject) &&
        input.source === item.source &&
        input.status === item.status,
    );
    return matches.length === 0 || !matches.every(isOfOtherRole);
  });

  const gaps: StationGapItem[] = [];
  const coveredKeys = new Set<string>();

  for (const item of subjectMissing) {
    const matchingInput =
      subjectNonOkInputs.find(
        (input) =>
          input.station_icao === item.subject &&
          input.source === item.source &&
          input.status === item.status,
      ) ??
      subjectNonOkInputs.find(
        (input) =>
          input.subject === item.subject &&
          input.source === item.source &&
          input.status === item.status,
      );
    const station = matchingInput?.station_icao ?? item.subject;
    coveredKeys.add(`${station}:${item.source}:${item.status}`);
    gaps.push({
      key: `missing-${station}-${item.source}-${item.status}-${item.substitute ?? ""}`,
      station,
      source: item.source.toUpperCase(),
      status: item.status,
      reason: INPUT_STATUS_REASONS[item.status],
      substitute: item.substitute ?? null,
      expectedAt: item.expected_at ?? matchingInput?.expected_at ?? null,
    });
  }

  for (const input of subjectNonOkInputs) {
    const station = stationOf(input);
    if (coveredKeys.has(`${station}:${input.source}:${input.status}`)) {
      continue;
    }
    gaps.push({
      key: `input-${input.id}`,
      station,
      source: input.source.toUpperCase(),
      status: input.status,
      reason: INPUT_STATUS_REASONS[input.status],
      substitute: null,
      expectedAt: input.expected_at ?? null,
    });
  }

  return gaps;
}
