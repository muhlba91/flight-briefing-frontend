import type { DefaultSeedStatus } from "@/api";
import { formatUtcDate } from "@/lib/time";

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

export function resolveSeedStatus(
  serverStatus: DefaultSeedStatus | undefined,
  validFrom: string | null | undefined,
  validTo: string | null | undefined,
  now: Date = new Date(),
): DefaultSeedStatus {
  if (serverStatus) {
    return serverStatus;
  }
  const todayUtc = formatUtcDate(now);
  if (validFrom && todayUtc < validFrom) {
    return "not_yet_effective";
  }
  if (validTo && todayUtc > validTo) {
    return "expired";
  }
  if (!validFrom && !validTo) {
    return "missing";
  }
  return "ok";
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
  }
}
