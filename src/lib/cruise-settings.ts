// The cruise settings of an aircraft type and the choice among them. The times are the backend's.
import type { AircraftTypeDetail, PerfOptions, RegistrationDetail } from "@/api";
import { isolate } from "@/lib/bidi";

export const MAX_CRUISE_SETTINGS = 3;
// the backend takes no lower speed for a time
const MIN_CRUISE_KT = 10;

export interface CruiseOption {
  key: string;
  label: string;
  // the speeds of its table, null without any
  range: string | null;
}

export function cruiseOptions(type: AircraftTypeDetail | undefined): CruiseOption[] {
  const profiles = type?.current_revision.data.cruise_profiles?.profiles ?? {};
  return Object.entries(profiles)
    .map(([key, profile]) => {
      // only the points from which the backend takes a time
      const speeds = (profile.points ?? []).flatMap(({ pressure_alt_ft: altitude, tas_kt: tas }) =>
        Number.isFinite(altitude) && typeof tas === "number" && tas >= MIN_CRUISE_KT
          ? [Math.round(tas)]
          : [],
      );
      const [low, high] = [Math.min(...speeds), Math.max(...speeds)];
      const span = low === high ? `${low}` : `${low} to ${high}`;
      return {
        key,
        label: profile.label?.trim() || key,
        range: speeds.length > 0 ? `${span} kt by altitude` : null,
      };
    })
    .sort((one, other) => one.label.localeCompare(other.label, "en", { numeric: true }));
}

// a key which the type no longer has stands for itself
export function cruiseLabel(key: string, options: readonly CruiseOption[]): string {
  return isolate(options.find((option) => option.key === key)?.label ?? key);
}

export function defaultCruiseSetting(type: AircraftTypeDetail | undefined): PerfOptions | null {
  const key = type?.current_revision.data.cruise_default.profile;
  return key && cruiseOptions(type).some((option) => option.key === key)
    ? { options: [key], default: key }
    : null;
}

// what the backend gives a flight without a choice: the preferred settings, else the type's default
export function resolvePerfOptions(
  registration: RegistrationDetail | undefined,
  type: AircraftTypeDetail | undefined,
): PerfOptions | null {
  const preferred = registration?.preferred_perf_options;
  if (preferred) {
    // without their default the backend takes none of them
    const kept = pruneOptions(preferred, type ? cruiseOptions(type) : undefined);
    if (kept?.default === preferred.default) {
      return kept;
    }
  }
  return defaultCruiseSetting(type);
}

// without the settings which the type no longer has, which the server would refuse; undefined for a
// type which is not there, which says nothing about them
export function pruneOptions(
  value: PerfOptions | null,
  options: readonly CruiseOption[] | undefined,
): PerfOptions | null {
  if (!value || !options) {
    return value;
  }
  const kept = value.options.filter((key) => options.some((option) => option.key === key));
  const [first] = kept;
  return first
    ? { options: kept, default: kept.includes(value.default) ? value.default : first }
    : null;
}

// null with none left; the first one ticked is the default, which moves on when it is unticked
export function toggleOption(value: PerfOptions | null, key: string): PerfOptions | null {
  if (!value) {
    return { options: [key], default: key };
  }
  if (!value.options.includes(key)) {
    return value.options.length < MAX_CRUISE_SETTINGS
      ? { ...value, options: [...value.options, key] }
      : value;
  }
  const options = value.options.filter((option) => option !== key);
  const [first] = options;
  return first ? { options, default: value.default === key ? first : value.default } : null;
}

export function toggleDefault(value: PerfOptions | null, key: string): PerfOptions | null {
  return value && { ...value, default: key };
}

export function isSamePerfOptions(one: PerfOptions | null, other: PerfOptions | null): boolean {
  if (!one || !other) {
    return one === other;
  }
  return (
    one.default === other.default &&
    one.options.length === other.options.length &&
    one.options.every((key) => other.options.includes(key))
  );
}
