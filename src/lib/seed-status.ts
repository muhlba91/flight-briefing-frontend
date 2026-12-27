import type { DefaultSeedStatus } from "@/api";
import { formatUtcDate } from "@/lib/time";

const SEED_END_WARNING_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function formatSeedDate(value: string | null | undefined): string {
  if (!value) {
    return "Unknown";
  }
  try {
    return formatUtcDate(value);
  } catch {
    return value;
  }
}

// the round trip rejects 2027-02-30, which Date.parse may roll over
function isUtcDate(value: string): boolean {
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && formatUtcDate(ms) === value;
}

export function resolveSeedStatus(
  serverStatus: DefaultSeedStatus | undefined,
  validFrom: string | null | undefined,
  validTo: string | null | undefined,
  now: Date,
): DefaultSeedStatus {
  const todayUtc = formatUtcDate(now);
  const isUnreadable = [validFrom, validTo].some((value) => value != null && !isUtcDate(value));
  if (serverStatus !== undefined) {
    if (serverStatus !== "ok") {
      return serverStatus;
    }
    if (!validTo || isUnreadable) {
      return "missing";
    }
    // the end can pass after the answer, which only ever takes an "ok" back
    return todayUtc > validTo ? "expired" : "ok";
  }
  if (isUnreadable) {
    return "missing";
  }
  if (validFrom && todayUtc < validFrom) {
    return "not_yet_effective";
  }
  if (!validTo) {
    return "missing";
  }
  return todayUtc > validTo ? "expired" : "ok";
}

export function seedEndWarning(
  status: DefaultSeedStatus,
  validTo: string | null | undefined,
  now: Date,
): { badge: string; detail: string } | null {
  if (status !== "ok" || !validTo || !isUtcDate(validTo)) {
    return null;
  }
  const daysLeft = (Date.parse(validTo) - Date.parse(formatUtcDate(now))) / DAY_MS;
  // false for an unreadable end too
  if (!Number.isInteger(daysLeft) || daysLeft < 0 || daysLeft > SEED_END_WARNING_DAYS) {
    return null;
  }
  let badge = `Ends in ${daysLeft} days`;
  if (daysLeft === 0) {
    badge = "Ends today";
  } else if (daysLeft === 1) {
    badge = "Ends tomorrow";
  }
  return {
    badge,
    detail: `Flights after ${validTo} are rated incomplete until the data is renewed.`,
  };
}

export function seedStatusBadgeLabel(status: DefaultSeedStatus): string | null {
  switch (status) {
    case "not_yet_effective":
      return "Not yet effective";
    case "expired":
      return "Expired";
    case "missing":
      return "Missing";
    case "ok":
      return null;
    // a state from a newer server must not look like "ok"
    default:
      return "Unknown";
  }
}
