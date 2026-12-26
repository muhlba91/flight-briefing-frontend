import type {
  BriefingSnapshotDetail,
  Direction,
  Finding,
  FindingBasis,
  FindingKind,
  HeadingSource,
  InputStatus,
  InputsStatus,
  InputsStatusMissingItem,
  NotCheckedItem,
  NotCheckedReason,
  Rating,
  RatingSubType,
  SnapshotChangeItem,
  SnapshotInput,
  SnapshotReference,
  StationCategory,
} from "@/api";

export type {
  BriefingSnapshotDetail,
  Direction,
  Finding,
  FindingBasis,
  FindingKind,
  HeadingSource,
  InputStatus,
  InputsStatus,
  InputsStatusMissingItem,
  NotCheckedItem,
  NotCheckedReason,
  Rating,
  RatingSubType,
  SnapshotChangeItem,
  SnapshotInput,
  SnapshotReference,
  StationCategory,
};

// an entry of the server, or one which the app adds itself with its own texts
export interface AppNotCheckedItem extends NotCheckedItem {
  scope?: string;
  detail?: string;
}

// `stale` is only ever said by the app, which degrades a GREEN with it
export type AppRatingSubType = RatingSubType | "stale";

export interface RunwayEndEvaluation {
  designator: string;
  reciprocal?: string | null;
  heading_true_deg: number;
  heading_source?: HeadingSource | null;
  steady_crosswind_kt?: number | null;
  steady_crosswind_display_kt?: number | null;
  gust_crosswind_kt?: number | null;
  gust_crosswind_display_kt?: number | null;
  crosswind_side?: "L" | "R" | "" | null;
  steady_headwind_kt?: number | null;
  steady_headwind_display_kt?: number | null;
  steady_tailwind_kt?: number | null;
  steady_tailwind_display_kt?: number | null;
  gust_tailwind_kt?: number | null;
  gust_tailwind_display_kt?: number | null;
  surface?: string | null;
  length_m?: number | null;
  rating?: Rating | null;
  sub_type?: AppRatingSubType | null;
  exceeds_red?: boolean;
}

const CHECK_LABELS: Readonly<Record<string, string>> = {
  ceiling: "Ceiling",
  visibility: "Visibility",
  crosswind: "Crosswind",
  tailwind: "Tailwind",
  surface_wind: "Surface wind",
  gust_spread: "Gust spread",
  dewpoint_spread: "Dewpoint spread",
  thunderstorm: "Thunderstorm",
  freezing_precip: "Freezing precipitation",
  daylight: "Daylight",
};

export function getCheckLabel(checkCode?: string | null): string {
  if (!checkCode) {
    return "Check";
  }
  const known = CHECK_LABELS[checkCode];
  if (known) {
    return known;
  }
  return checkCode
    .split("_")
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readString(
  record: Record<string, unknown> | null | undefined,
  key: string,
): string | undefined {
  if (!record) {
    return undefined;
  }
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function readNumber(
  record: Record<string, unknown> | null | undefined,
  key: string,
): number | undefined {
  if (!record) {
    return undefined;
  }
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function readBoolean(
  record: Record<string, unknown> | null | undefined,
  key: string,
): boolean | undefined {
  if (!record) {
    return undefined;
  }
  const value = record[key];
  return typeof value === "boolean" ? value : undefined;
}

export function readHeadingSource(
  record: Record<string, unknown> | null | undefined,
  key = "heading_source",
): HeadingSource | undefined {
  const value = readString(record, key);
  if (value === "published" || value === "chart" || value === "estimated") {
    return value;
  }
  return undefined;
}

export function readRating(value: unknown): Rating | undefined {
  if (
    value === "green" ||
    value === "amber" ||
    value === "red" ||
    value === "purple" ||
    value === "unknown"
  ) {
    return value;
  }
  return undefined;
}

export function readRatingSubType(value: unknown): AppRatingSubType | undefined {
  if (value === "incomplete" || value === "judgement" || value === "stale") {
    return value;
  }
  return undefined;
}

function readCrosswindSide(value: unknown): "L" | "R" | "" | undefined {
  if (value === "L" || value === "R" || value === "") {
    return value;
  }
  return undefined;
}

export function readRunwayEnds(
  record: Record<string, unknown> | null | undefined,
  key = "runway_ends",
): RunwayEndEvaluation[] {
  if (!record) {
    return [];
  }
  const raw = record[key];
  if (!Array.isArray(raw)) {
    return [];
  }
  const ends: RunwayEndEvaluation[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    const designator = readString(item, "designator");
    const heading = readNumber(item, "heading_true_deg");
    if (!designator || heading === undefined) {
      continue;
    }
    ends.push({
      designator,
      reciprocal: readString(item, "reciprocal") ?? null,
      heading_true_deg: heading,
      heading_source: readHeadingSource(item, "heading_source") ?? null,
      steady_crosswind_kt: readNumber(item, "steady_crosswind_kt") ?? null,
      steady_crosswind_display_kt: readNumber(item, "steady_crosswind_display_kt") ?? null,
      gust_crosswind_kt: readNumber(item, "gust_crosswind_kt") ?? null,
      gust_crosswind_display_kt: readNumber(item, "gust_crosswind_display_kt") ?? null,
      crosswind_side: readCrosswindSide(item.crosswind_side) ?? null,
      steady_headwind_kt: readNumber(item, "steady_headwind_kt") ?? null,
      steady_headwind_display_kt: readNumber(item, "steady_headwind_display_kt") ?? null,
      steady_tailwind_kt: readNumber(item, "steady_tailwind_kt") ?? null,
      steady_tailwind_display_kt: readNumber(item, "steady_tailwind_display_kt") ?? null,
      gust_tailwind_kt: readNumber(item, "gust_tailwind_kt") ?? null,
      gust_tailwind_display_kt: readNumber(item, "gust_tailwind_display_kt") ?? null,
      surface: readString(item, "surface") ?? null,
      length_m: readNumber(item, "length_m") ?? null,
      rating: readRating(item.rating) ?? null,
      sub_type: readRatingSubType(item.sub_type) ?? null,
      exceeds_red: readBoolean(item, "exceeds_red"),
    });
  }
  return ends;
}

export interface ParsedCrosswindValues {
  designator?: string;
  reciprocal?: string;
  headingTrueDeg?: number;
  headingSource?: HeadingSource;
  surface?: string;
  lengthM?: number;
  steadyCrosswindKt?: number;
  steadyCrosswindDisplayKt?: number;
  gustCrosswindKt?: number;
  gustCrosswindDisplayKt?: number;
  crosswindSide?: "L" | "R" | "";
  steadyHeadwindKt?: number;
  steadyHeadwindDisplayKt?: number;
  steadyTailwindKt?: number;
  steadyTailwindDisplayKt?: number;
  gustTailwindKt?: number;
  gustTailwindDisplayKt?: number;
  windDirTrueDeg?: number;
  windSpeedKt?: number;
  windGustKt?: number;
  isCalm?: boolean;
  isVariable?: boolean;
  varFromDeg?: number;
  varToDeg?: number;
  personalLimitKt?: number;
  redLimitKt?: number;
  pohLimitKt?: number;
  unverifiedAircraft?: boolean;
  assumedReason?: string;
  runwayEnds: RunwayEndEvaluation[];
}

export function parseCrosswindValues(
  values: Record<string, unknown> | null | undefined,
): ParsedCrosswindValues {
  return {
    designator: readString(values, "chosen_designator") ?? readString(values, "runway_designator"),
    reciprocal: readString(values, "reciprocal_designator"),
    headingTrueDeg:
      readNumber(values, "heading_true_deg") ?? readNumber(values, "runway_heading_deg"),
    headingSource: readHeadingSource(values, "heading_source"),
    surface: readString(values, "surface"),
    lengthM: readNumber(values, "length_m"),
    steadyCrosswindKt: readNumber(values, "steady_crosswind_kt"),
    steadyCrosswindDisplayKt:
      readNumber(values, "steady_crosswind_display_kt") ??
      readNumber(values, "crosswind_display_kt"),
    gustCrosswindKt: readNumber(values, "gust_crosswind_kt"),
    gustCrosswindDisplayKt: readNumber(values, "gust_crosswind_display_kt"),
    crosswindSide: readCrosswindSide(values?.crosswind_side),
    steadyHeadwindKt: readNumber(values, "steady_headwind_kt"),
    steadyHeadwindDisplayKt:
      readNumber(values, "steady_headwind_display_kt") ?? readNumber(values, "headwind_display_kt"),
    steadyTailwindKt: readNumber(values, "steady_tailwind_kt"),
    steadyTailwindDisplayKt:
      readNumber(values, "steady_tailwind_display_kt") ?? readNumber(values, "tailwind_display_kt"),
    gustTailwindKt: readNumber(values, "gust_tailwind_kt"),
    gustTailwindDisplayKt: readNumber(values, "gust_tailwind_display_kt"),
    windDirTrueDeg: readNumber(values, "wind_dir_true_deg") ?? readNumber(values, "dir_true_deg"),
    windSpeedKt: readNumber(values, "wind_speed_kt") ?? readNumber(values, "speed_kt"),
    windGustKt: readNumber(values, "wind_gust_kt") ?? readNumber(values, "gust_kt"),
    isCalm: readBoolean(values, "is_calm"),
    isVariable: readBoolean(values, "is_variable"),
    varFromDeg: readNumber(values, "var_from_deg"),
    varToDeg: readNumber(values, "var_to_deg"),
    personalLimitKt: readNumber(values, "personal_limit_kt"),
    redLimitKt: readNumber(values, "red_limit_kt"),
    pohLimitKt:
      readNumber(values, "poh_limit_kt") ?? readNumber(values, "max_demonstrated_crosswind_kt"),
    unverifiedAircraft: readBoolean(values, "unverified_aircraft"),
    assumedReason: readString(values, "assumed_reason"),
    runwayEnds: readRunwayEnds(values, "runway_ends"),
  };
}

export type CeilingState = "measured" | "no_ceiling" | "unreadable" | "unavailable";

export function readCeilingState(
  record: Record<string, unknown> | null | undefined,
  key = "ceiling_state",
): CeilingState | undefined {
  const value = readString(record, key);
  if (
    value === "measured" ||
    value === "no_ceiling" ||
    value === "unreadable" ||
    value === "unavailable"
  ) {
    return value;
  }
  return undefined;
}

export interface ParsedCeilingValues {
  ceilingState?: CeilingState;
  ceilingFieldFt?: number;
  ceilingDisplayFt?: number;
  baseStationFt?: number;
  cloudLabel?: string;
  cavok?: boolean;
  personalLimitFt?: number;
  redLimitFt?: number;
  tafTrendLabel?: string;
  tafTrendRating?: Rating;
  windowLabel?: string;
  sourceLabel?: string;
}

export function parseCeilingValues(
  values: Record<string, unknown> | null | undefined,
): ParsedCeilingValues {
  const rawCeilingFieldFt =
    readNumber(values, "ceiling_at_field_ft") ?? readNumber(values, "ceiling_ft");
  const ceilingDisplayFt =
    readNumber(values, "ceiling_display_ft") ??
    (rawCeilingFieldFt !== undefined ? Math.max(0, rawCeilingFieldFt) : undefined);

  return {
    ceilingState: readCeilingState(values),
    ceilingFieldFt: rawCeilingFieldFt ?? ceilingDisplayFt,
    ceilingDisplayFt,
    baseStationFt: readNumber(values, "base_at_station_ft"),
    cloudLabel: readString(values, "cloud_label") ?? readString(values, "sky_group"),
    cavok: readBoolean(values, "cavok"),
    personalLimitFt: readNumber(values, "personal_limit_ft"),
    redLimitFt: readNumber(values, "red_limit_ft"),
    tafTrendLabel: readString(values, "taf_trend_label"),
    tafTrendRating: readRating(values?.taf_trend_rating),
    windowLabel: readString(values, "window_label"),
    sourceLabel: readString(values, "source_label"),
  };
}

export interface ParsedDaylightValues {
  bcmtUtc?: string;
  sunriseUtc?: string;
  sunsetUtc?: string;
  ecetUtc?: string;
  marginBeforeSunsetMin?: number;
  marginBeforeSunsetRawMin?: number;
  marginBeforeEcetMin?: number;
  marginBeforeEcetRawMin?: number;
}

export function parseDaylightValues(
  values: Record<string, unknown> | null | undefined,
): ParsedDaylightValues {
  return {
    bcmtUtc: readString(values, "bcmt_utc"),
    sunriseUtc: readString(values, "sunrise_utc"),
    sunsetUtc: readString(values, "sunset_utc"),
    ecetUtc: readString(values, "ecet_utc"),
    marginBeforeSunsetMin: readNumber(values, "margin_before_sunset_min"),
    marginBeforeSunsetRawMin: readNumber(values, "margin_before_sunset_min_raw"),
    marginBeforeEcetMin: readNumber(values, "margin_before_ecet_min"),
    marginBeforeEcetRawMin: readNumber(values, "margin_before_ecet_min_raw"),
  };
}
