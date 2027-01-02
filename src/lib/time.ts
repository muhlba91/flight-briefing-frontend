export type TimeDisplay = "utc" | "local";
export type DateInput = Date | string | number;

const LOCAL_TIME_ZONE = "Europe/Vienna";
export const CLOCK_SKEW_TOLERANCE_MS = 2 * 60 * 1000;

const UTC_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const viennaTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: LOCAL_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function toDate(value: DateInput): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("invalid date");
  }
  return date;
}

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatViennaHHMM(date: Date): string {
  const parts = viennaTimeFormatter.formatToParts(date);
  let hour = "00";
  let minute = "00";
  for (const part of parts) {
    if (part.type === "hour") {
      hour = part.value === "24" ? "00" : part.value.padStart(2, "0");
    } else if (part.type === "minute") {
      minute = part.value.padStart(2, "0");
    }
  }
  return `${hour}${minute}`;
}

export function ceilToWholeMinute(value: DateInput): Date {
  const date = toDate(value);
  return new Date(Math.ceil(date.getTime() / 60_000) * 60_000);
}

export function floorToWholeMinute(value: DateInput): Date {
  const date = toDate(value);
  return new Date(Math.floor(date.getTime() / 60_000) * 60_000);
}

export function formatAviationTime(value: DateInput, display: TimeDisplay = "utc"): string {
  const date = toDate(value);
  const utc = `${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}Z`;
  if (display === "utc") {
    return utc;
  }
  return `${utc} (${formatViennaHHMM(date)} LT)`;
}

export function formatAviationDateTime(value: DateInput, display: TimeDisplay = "utc"): string {
  const date = toDate(value);
  const day = pad2(date.getUTCDate());
  const month = UTC_MONTHS[date.getUTCMonth()];
  return `${day} ${month} ${formatAviationTime(date, display)}`;
}

// a time which cannot be parsed is shown as it came
export function tryFormatAviationTime(iso: string, display: TimeDisplay): string {
  try {
    return formatAviationTime(iso, display);
  } catch {
    return iso;
  }
}

export function tryFormatAviationDateTime(iso: string, display: TimeDisplay): string {
  try {
    return formatAviationDateTime(iso, display);
  } catch {
    return iso;
  }
}

// with the date unless it is from the UTC day of `nowMs`, a time on the server's clock, and of the
// departure where one is named
export function tryFormatSinceToday(
  iso: string,
  nowMs: number,
  display: TimeDisplay,
  etdUtc?: string | null,
): string {
  try {
    const day = formatUtcDate(iso);
    const isUndated = day === formatUtcDate(nowMs) && (!etdUtc || day === tryFormatUtcDate(etdUtc));
    return (isUndated ? formatAviationTime : formatAviationDateTime)(iso, display);
  } catch {
    return iso;
  }
}

// a report which is late is past its expected time, which is then no time to wait for
export function describeExpected(iso: string, nowMs: number): "since" | "around" {
  return Date.parse(iso) <= nowMs ? "since" : "around";
}

// short, with the date only for a time of another UTC day than the departure
export function tryFormatFlightTime(
  iso: string,
  etdUtc: string | null | undefined,
  display: TimeDisplay,
): string {
  return etdUtc && tryFormatUtcDate(iso) !== tryFormatUtcDate(etdUtc)
    ? tryFormatAviationDateTime(iso, display)
    : tryFormatAviationTime(iso, display);
}

export function formatDaylightEventTime(
  iso: string | null | undefined,
  mode: "morning" | "evening",
  timeDisplay: TimeDisplay = "utc",
): string {
  if (!iso) {
    return "";
  }
  try {
    const rounded = mode === "morning" ? ceilToWholeMinute(iso) : floorToWholeMinute(iso);
    return formatAviationTime(rounded, timeDisplay);
  } catch {
    return "";
  }
}

export function formatUtcDate(value: DateInput): string {
  const date = toDate(value);
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  return `${year}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function tryFormatUtcDate(iso: string): string {
  try {
    return formatUtcDate(iso);
  } catch {
    return iso;
  }
}

export function splitIsoToUtcDateAndTime(iso: string): { date: string; time: string } | null {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return {
    date: formatUtcDate(parsed),
    time: `${pad2(parsed.getUTCHours())}:${pad2(parsed.getUTCMinutes())}`,
  };
}

export function combineUtcDateAndTime(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return null;
  }
  const parsed = new Date(`${date}T${time}:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function addUtcDays(base: Date, days: number): string {
  const next = new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + days),
  );
  return formatUtcDate(next);
}

export function isDeviceClockBehind(
  referenceIso: string | null | undefined,
  now: DateInput,
): boolean {
  if (!referenceIso) {
    return false;
  }
  const refMs = Date.parse(referenceIso);
  if (Number.isNaN(refMs)) {
    return false;
  }
  return refMs - toDate(now).getTime() > CLOCK_SKEW_TOLERANCE_MS;
}

export function formatDataAge(from: DateInput, now: DateInput): string {
  const fromMs = toDate(from).getTime();
  const nowMs = toDate(now).getTime();
  if (fromMs - nowMs > CLOCK_SKEW_TOLERANCE_MS) {
    return "device clock behind server";
  }
  const diffMs = Math.max(0, nowMs - fromMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) {
    return "< 1 min ago";
  }
  if (totalMinutes < 60) {
    return `${totalMinutes} min ago`;
  }
  if (totalMinutes < 24 * 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes === 0 ? `${hours} h ago` : `${hours} h ${minutes} min ago`;
  }
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  return hours === 0 ? `${days} d ago` : `${days} d ${hours} h ago`;
}

export function formatDurationMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) {
    return `${mins} min`;
  }
  if (mins === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${mins} min`;
}

export function formatRunDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1_000));
  return seconds < 60 ? `${seconds} s` : formatDurationMinutes(Math.floor(seconds / 60));
}

export function formatDaylightMargin(minutes: number): string {
  if (!Number.isFinite(minutes)) {
    throw new RangeError("invalid daylight margin");
  }
  // floor keeps conservative margin before sunset
  const whole = Math.floor(minutes);
  if (whole < 0) {
    return `${formatDurationMinutes(Math.abs(whole))} after sunset`;
  }
  return `${formatDurationMinutes(whole)} before sunset`;
}
