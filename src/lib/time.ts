export type TimeDisplay = "utc" | "local";
export type DateInput = Date | string | number;

export const LOCAL_TIME_ZONE = "Europe/Vienna";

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

function pad2(value: number): string {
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

export function formatAviationTime(value: DateInput, display: TimeDisplay = "utc"): string {
  const date = toDate(value);
  const utc = `${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}Z`;
  if (display === "utc") {
    return utc;
  }
  return `${utc} (${formatViennaHHMM(date)} LT)`;
}

export function formatUtcDate(value: DateInput): string {
  const date = toDate(value);
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  return `${year}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function formatDataAge(from: DateInput, now: DateInput): string {
  const diffMs = Math.max(0, toDate(now).getTime() - toDate(from).getTime());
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

function formatDurationMinutes(totalMinutes: number): string {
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
