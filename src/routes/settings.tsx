import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertCircle, Check, ChevronRight, Clock, Info, MapPin, Save, Star } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";

import {
  type AltitudeUnit,
  type DistanceUnit,
  type FuelUnit,
  getSettings,
  listStationPins,
  type MassUnit,
  type MeResponse,
  type Settings,
  type SettingsPatch,
  type StationPin,
  type StationPinList,
  type TemperatureUnit,
  type Theme,
  type TimeDisplay,
  type Units,
  type WindUnit,
} from "@/api";
import { LockedFields } from "@/components/locked-fields";
import { OfflineNotice } from "@/components/offline-notice";
import { isRegistrationEffectiveUnverified } from "@/components/profiles/aircraft-status";
import { ReadFailedNotice } from "@/components/read-failed-notice";
import { WRAPPING_ITEM, WRAPPING_TRIGGER } from "@/components/route/route-select";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { WriteBlockReason } from "@/components/write-block-reason";
import {
  explainErrorCode,
  extractValidationMessages,
  isApiErrorStatus,
  isUnanswered,
  rejectionReason,
  saveFailureMessage,
  unwrapApiResult,
} from "@/lib/api-client";
import { useAuth, useIsSessionExpired } from "@/lib/auth";
import { isolate } from "@/lib/bidi";
import { closeErrorToast } from "@/lib/error-toast";
import { DEFAULT_AFTER_MIN, DEFAULT_BEFORE_MIN } from "@/lib/flight-fields";
import { isSafeToMoveFocus } from "@/lib/focus";
import { parseStrictInteger } from "@/lib/numbers";
import { useIsOffline } from "@/lib/online";
import { aircraftTypesQueryOptions, registrationsQueryOptions, saveSettings } from "@/lib/queries";
import {
  ME_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
  SETTINGS_QUERY_KEY,
  STATION_PINS_QUERY_KEY,
} from "@/lib/query-keys";
import { useOptionalTheme } from "@/lib/theme";
import { countThemeChoices, keepDeviceTheme, subscribeThemeChoice } from "@/lib/theme-save";
import { formatAviationTime } from "@/lib/time";
import { useLateFailure } from "@/lib/use-dialog-request";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useShownLoadError } from "@/lib/use-shown-load-error";
import { useWriteBlock } from "@/lib/use-write-block";

const NONE_AIRCRAFT_VALUE = "__none__";
const TIME_PREVIEW_INSTANT = new Date("2026-12-19T12:00:00Z");

const THEME_OPTIONS: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const TIME_DISPLAY_OPTIONS: ReadonlyArray<{ value: TimeDisplay; label: string }> = [
  { value: "utc", label: "UTC only" },
  { value: "local", label: "UTC + Local (Vienna)" },
];

const DISTANCE_OPTIONS: ReadonlyArray<{ value: DistanceUnit; label: string }> = [
  { value: "nm", label: "Nautical miles (NM)" },
  { value: "km", label: "Kilometers (km)" },
];

const ALTITUDE_OPTIONS: ReadonlyArray<{ value: AltitudeUnit; label: string }> = [
  { value: "ft", label: "Feet (ft)" },
  { value: "m", label: "Meters (m)" },
];

const WIND_OPTIONS: ReadonlyArray<{ value: WindUnit; label: string }> = [
  { value: "kt", label: "Knots (kt)" },
  { value: "kmh", label: "km/h" },
  { value: "mps", label: "m/s" },
];

const MASS_OPTIONS: ReadonlyArray<{ value: MassUnit; label: string }> = [
  { value: "kg", label: "Kilograms (kg)" },
  { value: "lb", label: "Pounds (lb)" },
];

const FUEL_OPTIONS: ReadonlyArray<{ value: FuelUnit; label: string }> = [
  { value: "l", label: "Liters (l)" },
  { value: "usgal", label: "US gallons (gal)" },
];

const TEMPERATURE_OPTIONS: ReadonlyArray<{ value: TemperatureUnit; label: string }> = [
  { value: "degC", label: "Celsius (°C)" },
  { value: "degF", label: "Fahrenheit (°F)" },
];

const PIN_ROLE_LABELS: Record<StationPin["role"], string> = {
  own: "Own station",
  reference: "Reference METAR",
  taf: "TAF station",
};

interface SettingsDraft {
  displayName: string;
  theme: Theme;
  timeDisplay: TimeDisplay;
  units: Units;
  etdBeforeMin: string;
  etdAfterMin: string;
  preferredRegistrationId: string;
  officialBriefingUrl: string;
}

type SettingsEdits = Partial<Omit<SettingsDraft, "units">> & { units?: Partial<Units> };

function toDraft(settings: Settings): SettingsDraft {
  return {
    displayName: settings.display_name ?? "",
    theme: settings.theme,
    timeDisplay: settings.time_display,
    units: { ...settings.units },
    etdBeforeMin:
      settings.etd_before_min_default !== null && settings.etd_before_min_default !== undefined
        ? String(settings.etd_before_min_default)
        : "",
    etdAfterMin:
      settings.etd_after_min_default !== null && settings.etd_after_min_default !== undefined
        ? String(settings.etd_after_min_default)
        : "",
    preferredRegistrationId: settings.preferred_registration_id ?? NONE_AIRCRAFT_VALUE,
    officialBriefingUrl: settings.official_briefing_url ?? "",
  };
}

function parseOptionalNonNegativeInt(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  const value = parseStrictInteger(trimmed);
  if (value === null || value < 0) {
    return "invalid";
  }
  return value;
}

function groupPinsByAerodrome(pins: readonly StationPin[]): Array<[string, StationPin[]]> {
  const map = new Map<string, StationPin[]>();
  for (const pin of pins) {
    const existing = map.get(pin.aerodrome_icao);
    if (existing) {
      existing.push(pin);
    } else {
      map.set(pin.aerodrome_icao, [pin]);
    }
  }
  return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
}

const TOAST_ID = "save:settings";

const LINK_REFUSED =
  "Enter an https:// address with a host name, without user info, spaces or control characters, of at most 2048 bytes.";

const isLinkMessage = (message: { code: string }) =>
  message.code === "invalid_official_briefing_url";

function lateFailureMessage(error: unknown): string {
  if (isUnanswered(error)) {
    return "Your settings may have been saved. Check them before you save again.";
  }
  if (isApiErrorStatus(error, 401)) {
    return "Your settings were not saved, as your session expired. Sign in again and save them again.";
  }
  const messages = extractValidationMessages(error);
  // the message of the backend names the field as the contract does
  const rejected = messages.some(isLinkMessage)
    ? messages.map((item) => (isLinkMessage(item) ? LINK_REFUSED : `${item.message}.`)).join(" ")
    : rejectionReason(error);
  if (rejected) {
    return `Your settings were not saved. ${rejected} Correct them and save again.`;
  }
  return `Your settings were not saved. ${explainErrorCode(error) ?? "Open Settings and save them again."}`;
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const auth = useAuth();
  const isOffline = useIsOffline();
  const isSessionExpired = useIsSessionExpired();
  const writeBlock = useWriteBlock("save");
  useDocumentTitle("Settings");
  const themeController = useOptionalTheme();

  const settingsQuery = useQuery<Settings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: async ({ signal }) => unwrapApiResult(await getSettings({ signal })),
  });

  const registrationsQuery = useQuery(registrationsQueryOptions);

  const typesQuery = useQuery(aircraftTypesQueryOptions);

  const pinsQuery = useQuery<StationPinList>({
    queryKey: STATION_PINS_QUERY_KEY,
    queryFn: async ({ signal }) => unwrapApiResult(await listStationPins({ signal })),
  });

  // only the fields changed here: the others follow the account
  const [edits, setEdits] = useState<SettingsEdits>({});
  // fields of saves which may have arrived, so they are sent again also when set back
  const [unsure, setUnsure] = useState<SettingsPatch>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  // of a choice here and one with the theme toggle, the later one counts
  useEffect(
    () =>
      subscribeThemeChoice(() => {
        setEdits(({ theme, ...others }) => others);
        setUnsure(({ theme, ...others }) => others);
      }),
    [],
  );
  const choicesAtSaveRef = useRef(0);

  const settingsError = useShownLoadError(settingsQuery);
  const registrationsError = useShownLoadError(registrationsQuery);
  const typesError = useShownLoadError(typesQuery);
  const pinsError = useShownLoadError(pinsQuery);
  // of the aircraft which are shown from an earlier read
  const listError =
    (registrationsQuery.data ? registrationsError : null) ?? (typesQuery.data ? typesError : null);

  const reportLateFailure = useLateFailure();
  // the refusal of the link ends with its next edit, the other reasons of the answer stay
  const [isLinkEdited, setLinkEdited] = useState(false);
  const saveMutation = useSessionMutation<Settings, SettingsPatch>({
    mutationFn: (patch) => saveSettings(patch, queryClient),
    onMutate: () => closeErrorToast(TOAST_ID),
    onSuccess: (updated, patch) => {
      setEdits({});
      setUnsure({});
      setFormError(null);
      setSavedNotice(true);
      queryClient.setQueryData(SETTINGS_QUERY_KEY, updated);
      // a choice with the toggle since the save was sent is newer than the theme of this answer
      if (choicesAtSaveRef.current !== countThemeChoices()) {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });
      } else {
        if (patch.theme) {
          themeController?.setPreference(updated.theme);
        }
        queryClient.setQueryData<MeResponse>(ME_QUERY_KEY, (me) =>
          me ? { ...me, settings: updated } : me,
        );
      }
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: REGISTRATIONS_QUERY_KEY });
      toast.add({ title: "Settings saved" });
    },
    onError: (error, patch) => {
      if (isUnanswered(error)) {
        // a theme chosen with the toggle since the save was sent replaces the one of the save
        const { theme, ...others } = patch;
        const isThemeReplaced = choicesAtSaveRef.current !== countThemeChoices();
        setUnsure((fields) => ({ ...fields, ...(isThemeReplaced ? others : patch) }));
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      } else if (explainErrorCode(error)) {
        void queryClient.invalidateQueries({ queryKey: REGISTRATIONS_QUERY_KEY });
      }
      reportLateFailure(TOAST_ID, error, () => lateFailureMessage(error));
      setSavedNotice(false);
      setFormError(saveFailureMessage(error, "Could not save settings."));
      setLinkEdited(false);
    },
  });

  const isLinkRefused =
    !isLinkEdited && extractValidationMessages(saveMutation.error).some(isLinkMessage);
  const linkRef = useRef<HTMLInputElement>(null);
  // after the locked fields have given the focus back to where the save was sent from
  useEffect(() => {
    const link = linkRef.current;
    // unless the focus has left the form meanwhile
    if (isLinkRefused && (isSafeToMoveFocus() || link?.form?.contains(document.activeElement))) {
      link?.focus();
    }
  }, [isLinkRefused]);

  // settings which cannot be read are shown as of sign-in, and nothing of them can be changed
  const isReadOnly = !settingsQuery.data && (settingsError !== null || isOffline);
  const shownSettings = settingsQuery.data ?? (isReadOnly ? auth.settings : null);

  if (!shownSettings) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading settings...
      </p>
    );
  }

  const baseDraft = toDraft(shownSettings);
  const draft = { ...baseDraft, ...edits, units: { ...baseDraft.units, ...edits.units } };
  const updateDraft = (change: SettingsEdits) => {
    setSavedNotice(false);
    setEdits((previous) => ({
      ...previous,
      ...change,
      units: { ...previous.units, ...change.units },
    }));
  };

  const typeById = new Map((typesQuery.data?.items ?? []).map((item) => [item.id, item]));
  const allRegistrations = registrationsQuery.data?.items ?? [];
  const activeRegistrations = allRegistrations.filter((item) => item.active);
  const inactivePreferred =
    baseDraft.preferredRegistrationId !== NONE_AIRCRAFT_VALUE
      ? allRegistrations.find(
          (item) => item.id === baseDraft.preferredRegistrationId && !item.active,
        )
      : undefined;

  const aircraftItems = [
    { value: NONE_AIRCRAFT_VALUE, label: "None (fall back to most recently used)" },
    ...(inactivePreferred
      ? [
          {
            value: inactivePreferred.id,
            label: isRegistrationEffectiveUnverified(inactivePreferred, typeById)
              ? `${isolate(inactivePreferred.registration)} (${isolate(inactivePreferred.type_code)}, inactive, unverified)`
              : `${isolate(inactivePreferred.registration)} (${isolate(inactivePreferred.type_code)}, inactive)`,
          },
        ]
      : []),
    ...activeRegistrations.map((reg) => {
      const unverified = isRegistrationEffectiveUnverified(reg, typeById);
      return {
        value: reg.id,
        label: unverified
          ? `${isolate(reg.registration)} (${isolate(reg.type_code)}, unverified)`
          : `${isolate(reg.registration)} (${isolate(reg.type_code)})`,
      };
    }),
  ];

  const groupedPins = groupPinsByAerodrome(pinsQuery.data?.items ?? []);
  const validationMessages = extractValidationMessages(saveMutation.error);
  // said at the field instead of in the list
  const listedMessages = validationMessages.filter((msg) => !isLinkMessage(msg));

  const handleThemeChange = (nextTheme: Theme) => {
    updateDraft({ theme: nextTheme });
    keepDeviceTheme();
    themeController?.setPreference(nextTheme);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavedNotice(false);
    saveMutation.reset();

    const before = parseOptionalNonNegativeInt(draft.etdBeforeMin);
    const after = parseOptionalNonNegativeInt(draft.etdAfterMin);
    if (before === "invalid" || after === "invalid") {
      setFormError(
        "Enter whole non-negative minutes for departure window defaults, or leave blank.",
      );
      return;
    }

    // only what was changed here, so that nothing undoes a change made elsewhere meanwhile, and
    // what an unanswered save may have changed
    const patch: SettingsPatch = {};
    if (draft.displayName !== baseDraft.displayName || "display_name" in unsure) {
      patch.display_name = draft.displayName.trim();
    }
    if (draft.theme !== baseDraft.theme || "theme" in unsure) {
      patch.theme = draft.theme;
    }
    if (draft.timeDisplay !== baseDraft.timeDisplay || "time_display" in unsure) {
      patch.time_display = draft.timeDisplay;
    }
    const unitKeys = Object.keys(draft.units) as (keyof Units)[];
    const hasUnitChange = unitKeys.some((unit) => draft.units[unit] !== baseDraft.units[unit]);
    if (hasUnitChange || "units" in unsure) {
      patch.units = draft.units;
    }
    if (
      draft.preferredRegistrationId !== baseDraft.preferredRegistrationId ||
      "preferred_registration_id" in unsure
    ) {
      patch.preferred_registration_id =
        draft.preferredRegistrationId === NONE_AIRCRAFT_VALUE
          ? null
          : draft.preferredRegistrationId;
    }
    if (draft.etdBeforeMin !== baseDraft.etdBeforeMin || "etd_before_min_default" in unsure) {
      patch.etd_before_min_default = before;
    }
    if (draft.etdAfterMin !== baseDraft.etdAfterMin || "etd_after_min_default" in unsure) {
      patch.etd_after_min_default = after;
    }
    if (
      draft.officialBriefingUrl !== baseDraft.officialBriefingUrl ||
      "official_briefing_url" in unsure
    ) {
      patch.official_briefing_url = draft.officialBriefingUrl.trim() || null;
    }

    setFormError(null);
    choicesAtSaveRef.current = countThemeChoices();
    saveMutation.mutate(patch);
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Display preferences, units, departure window defaults, preferred aircraft, official
          briefing link, and station pins.
        </p>
      </header>

      {isReadOnly || settingsError !== null ? (
        <ReadFailedNotice
          error={settingsError}
          hasData={!isReadOnly}
          shownInstead={
            isReadOnly ? "Shown read only, as of sign-in. Nothing can be changed." : undefined
          }
          isRetrying={settingsQuery.isFetching}
          subject="settings"
          onRetry={() => void settingsQuery.refetch()}
        />
      ) : isOffline && !isSessionExpired ? (
        <OfflineNotice
          title="Offline. Reconnect to save settings."
          detail="The settings shown were loaded earlier."
        />
      ) : null}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
        <LockedFields isLocked={saveMutation.isPending || isReadOnly}>
          <section
            aria-label="Profile and appearance"
            className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
          >
            <h2 className="mb-4 text-base font-bold tracking-tight">Display & Time</h2>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="settings-display-name">Display name</FieldLabel>
                <Input
                  id="settings-display-name"
                  dir="auto"
                  type="text"
                  value={draft.displayName}
                  onChange={(event) => {
                    updateDraft({ displayName: event.target.value });
                  }}
                  placeholder="Pilot name shown in the navigation sidebar"
                  className="min-h-11"
                />
              </Field>

              <FieldSet className="gap-2">
                <FieldLegend variant="label">Theme</FieldLegend>
                <div className="grid grid-cols-3 gap-2">
                  {THEME_OPTIONS.map((option) => {
                    const selected = draft.theme === option.value;
                    return (
                      <Button
                        key={option.value}
                        type="button"
                        variant={selected ? "default" : "outline"}
                        aria-pressed={selected}
                        onClick={() => handleThemeChange(option.value)}
                        className="min-h-11"
                      >
                        {option.label}
                      </Button>
                    );
                  })}
                </div>
                <FieldDescription>
                  Switches immediately on this device and persists when saved.
                </FieldDescription>
              </FieldSet>

              <FieldSet className="gap-2">
                <FieldLegend variant="label">Time display</FieldLegend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {TIME_DISPLAY_OPTIONS.map((option) => {
                    const selected = draft.timeDisplay === option.value;
                    return (
                      <Button
                        key={option.value}
                        type="button"
                        variant={selected ? "default" : "outline"}
                        aria-pressed={selected}
                        onClick={() => {
                          updateDraft({ timeDisplay: option.value });
                        }}
                        className="min-h-11"
                      >
                        {option.label}
                      </Button>
                    );
                  })}
                </div>
                <div className="mt-1 flex items-center gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2 text-xs text-muted-foreground">
                  <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>Preview:</span>
                  <span
                    data-testid="time-display-preview"
                    className="font-mono font-semibold text-foreground tabular-nums"
                  >
                    {formatAviationTime(TIME_PREVIEW_INSTANT, draft.timeDisplay)}
                  </span>
                </div>
              </FieldSet>
            </FieldGroup>
          </section>

          <section
            aria-label="Units"
            className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
          >
            <h2 className="mb-4 text-base font-bold tracking-tight">Units</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="unit-distance">Distance</FieldLabel>
                <Select
                  items={DISTANCE_OPTIONS}
                  value={draft.units.distance}
                  onValueChange={(value) => {
                    const match = DISTANCE_OPTIONS.find((item) => item.value === value);
                    if (!match) return;
                    updateDraft({ units: { distance: match.value } });
                  }}
                >
                  <SelectTrigger id="unit-distance" className="min-h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DISTANCE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value} className="min-h-11">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="unit-altitude">Altitude</FieldLabel>
                <Select
                  items={ALTITUDE_OPTIONS}
                  value={draft.units.altitude}
                  onValueChange={(value) => {
                    const match = ALTITUDE_OPTIONS.find((item) => item.value === value);
                    if (!match) return;
                    updateDraft({ units: { altitude: match.value } });
                  }}
                >
                  <SelectTrigger id="unit-altitude" className="min-h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALTITUDE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value} className="min-h-11">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="unit-wind">Wind</FieldLabel>
                <Select
                  items={WIND_OPTIONS}
                  value={draft.units.wind}
                  onValueChange={(value) => {
                    const match = WIND_OPTIONS.find((item) => item.value === value);
                    if (!match) return;
                    updateDraft({ units: { wind: match.value } });
                  }}
                >
                  <SelectTrigger id="unit-wind" className="min-h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WIND_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value} className="min-h-11">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="unit-mass">Mass</FieldLabel>
                <Select
                  items={MASS_OPTIONS}
                  value={draft.units.mass}
                  onValueChange={(value) => {
                    const match = MASS_OPTIONS.find((item) => item.value === value);
                    if (!match) return;
                    updateDraft({ units: { mass: match.value } });
                  }}
                >
                  <SelectTrigger id="unit-mass" className="min-h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MASS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value} className="min-h-11">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="unit-fuel">Fuel</FieldLabel>
                <Select
                  items={FUEL_OPTIONS}
                  value={draft.units.fuel}
                  onValueChange={(value) => {
                    const match = FUEL_OPTIONS.find((item) => item.value === value);
                    if (!match) return;
                    updateDraft({ units: { fuel: match.value } });
                  }}
                >
                  <SelectTrigger id="unit-fuel" className="min-h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FUEL_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value} className="min-h-11">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="unit-temperature">Temperature</FieldLabel>
                <Select
                  items={TEMPERATURE_OPTIONS}
                  value={draft.units.temperature}
                  onValueChange={(value) => {
                    const match = TEMPERATURE_OPTIONS.find((item) => item.value === value);
                    if (!match) return;
                    updateDraft({ units: { temperature: match.value } });
                  }}
                >
                  <SelectTrigger id="unit-temperature" className="min-h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TEMPERATURE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value} className="min-h-11">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </section>

          <section
            aria-label="Departure window and preferred aircraft"
            className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
          >
            <h2 className="mb-4 text-base font-bold tracking-tight">
              Flight Defaults & Preferred Aircraft
            </h2>
            <FieldGroup>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="etd-before-min">Window before ETD (minutes)</FieldLabel>
                  <Input
                    id="etd-before-min"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={draft.etdBeforeMin}
                    onChange={(event) => {
                      updateDraft({ etdBeforeMin: event.target.value });
                    }}
                    placeholder={`Default: ${DEFAULT_BEFORE_MIN}`}
                    aria-describedby="etd-before-min-help"
                    className="min-h-11 font-mono tabular-nums"
                  />
                  <FieldDescription id="etd-before-min-help">
                    {`Empty uses ${DEFAULT_BEFORE_MIN}. At most 1,440.`}
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="etd-after-min">Window after ETD (minutes)</FieldLabel>
                  <Input
                    id="etd-after-min"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={draft.etdAfterMin}
                    onChange={(event) => {
                      updateDraft({ etdAfterMin: event.target.value });
                    }}
                    placeholder={`Default: ${DEFAULT_AFTER_MIN}`}
                    aria-describedby="etd-after-min-help"
                    className="min-h-11 font-mono tabular-nums"
                  />
                  <FieldDescription id="etd-after-min-help">
                    {`Empty uses ${DEFAULT_AFTER_MIN}. At most 1,440.`}
                  </FieldDescription>
                </Field>
              </div>

              <Field>
                <FieldLabel htmlFor="preferred-aircraft">
                  <Star className="size-4 text-star" aria-hidden="true" />
                  <span>Preferred aircraft</span>
                </FieldLabel>
                {registrationsError !== null && !registrationsQuery.data ? (
                  <ReadFailedNotice
                    subject="aircraft registrations"
                    hasData={false}
                    error={registrationsError}
                    isRetrying={registrationsQuery.isFetching}
                    onRetry={() => void registrationsQuery.refetch()}
                  />
                ) : (
                  <Select
                    items={aircraftItems}
                    value={draft.preferredRegistrationId}
                    onValueChange={(value) => {
                      if (typeof value !== "string") return;
                      updateDraft({ preferredRegistrationId: value });
                    }}
                  >
                    <SelectTrigger id="preferred-aircraft" className={WRAPPING_TRIGGER}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {aircraftItems.map((option) => (
                        <SelectItem
                          key={option.value}
                          value={option.value}
                          className={WRAPPING_ITEM}
                        >
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {typesError !== null && !typesQuery.data ? (
                  <ReadFailedNotice
                    subject="aircraft types"
                    hasData={false}
                    error={typesError}
                    isRetrying={typesQuery.isFetching}
                    onRetry={() => void typesQuery.refetch()}
                  />
                ) : null}
                {listError !== null ? (
                  <ReadFailedNotice
                    error={listError}
                    subject="aircraft list"
                    isRetrying={registrationsQuery.isFetching || typesQuery.isFetching}
                    onRetry={() => {
                      void registrationsQuery.refetch();
                      void typesQuery.refetch();
                    }}
                  />
                ) : null}
                <FieldDescription>
                  Pre-fills new flights and quick checks with your starred active registration,
                  falling back to the most recently used active aircraft.
                </FieldDescription>
                {registrationsQuery.data?.preferred_inactive ? (
                  <p
                    role="status"
                    className="rounded-lg border border-dashed border-info-border bg-info-bg px-3 py-2 text-xs text-foreground"
                  >
                    Your previously preferred registration is inactive; flight pickers currently
                    fall back to the most recently used active aircraft.
                  </p>
                ) : null}
              </Field>
            </FieldGroup>
          </section>

          <section
            aria-label="Official briefing"
            className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
          >
            <h2 className="mb-4 text-base font-bold tracking-tight">Official briefing</h2>
            <Field data-invalid={isLinkRefused}>
              <FieldLabel htmlFor="official-briefing-url">Official briefing link</FieldLabel>
              <Input
                ref={linkRef}
                id="official-briefing-url"
                type="url"
                value={draft.officialBriefingUrl}
                onChange={(event) => {
                  // without another reason the alert of the form has nothing left to say
                  if (isLinkRefused && listedMessages.length === 0) {
                    setFormError(null);
                  }
                  setLinkEdited(true);
                  updateDraft({ officialBriefingUrl: event.target.value });
                }}
                aria-invalid={isLinkRefused}
                aria-describedby={
                  isLinkRefused
                    ? "official-briefing-help official-briefing-error"
                    : "official-briefing-help"
                }
                className="min-h-11"
              />
              <FieldDescription id="official-briefing-help">
                Shown as the button "Official briefing". Leave empty to show no button. Starts with
                https://.
              </FieldDescription>
              {isLinkRefused ? (
                <FieldError id="official-briefing-error">{LINK_REFUSED}</FieldError>
              ) : null}
            </Field>
          </section>

          {formError ? (
            <div
              role="alert"
              className="flex flex-col gap-1.5 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              <div className="flex items-center gap-2 font-semibold">
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
              {listedMessages.length > 0 ? (
                <ul className="list-disc pl-6 text-xs">
                  {listedMessages.map((msg, index) => (
                    <li key={`${msg.code}-${msg.field ?? index}`}>
                      {msg.field ? `${msg.field}: ` : ""}
                      {msg.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              disabled={saveMutation.isPending || writeBlock !== null}
              aria-describedby={writeBlock ? "settings-save-block" : undefined}
              className="min-h-11 gap-2 px-5 font-semibold"
            >
              <Save className="size-4" aria-hidden="true" />
              <span>{saveMutation.isPending ? "Saving..." : "Save settings"}</span>
            </Button>
            <WriteBlockReason id="settings-save-block" reason={writeBlock} />
            {savedNotice ? (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground"
              >
                <Check className="size-4 text-primary" aria-hidden="true" />
                <span>Saved</span>
              </span>
            ) : null}
          </div>
        </LockedFields>
      </form>

      <section
        aria-label="Station pins"
        className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-bold tracking-tight">Station Pins</h2>
            <p className="text-sm text-muted-foreground">
              Weather stations pinned to aerodromes for briefings.
            </p>
          </div>
          <span className="rounded-full border border-border-strong bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
            Read-only
          </span>
        </div>

        <div className="mb-4 flex items-start gap-2 rounded-lg border border-info-border/60 bg-info-bg px-3 py-2 text-xs text-foreground">
          <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
          <span>Station pins are currently read-only.</span>
        </div>

        {pinsError !== null && pinsQuery.data ? (
          <div className="mb-4">
            <ReadFailedNotice
              error={pinsError}
              isRetrying={pinsQuery.isFetching}
              subject="station pins"
              onRetry={() => void pinsQuery.refetch()}
            />
          </div>
        ) : null}

        {pinsQuery.isPending && pinsError === null ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading station pins...
          </p>
        ) : pinsError !== null && !pinsQuery.data ? (
          <ReadFailedNotice
            subject="station pins"
            hasData={false}
            error={pinsError}
            isRetrying={pinsQuery.isFetching}
            onRetry={() => void pinsQuery.refetch()}
          />
        ) : groupedPins.length === 0 ? (
          <p className="text-sm text-muted-foreground">No station pins configured yet.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {groupedPins.map(([aerodromeIcao, pins]) => (
              <div
                key={aerodromeIcao}
                className="rounded-lg border border-border bg-surface-subtle p-3"
              >
                <h3 className="mb-2 flex items-center gap-1.5 font-mono text-sm font-bold">
                  <MapPin className="size-3.5 text-primary" aria-hidden="true" />
                  <span>{aerodromeIcao}</span>
                </h3>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {pins.map((pin) => (
                    <li
                      key={pin.id}
                      className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1.5 first:border-t-0 first:pt-0"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold">{pin.station_icao}</span>
                        <span className="rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                          {PIN_ROLE_LABELS[pin.role]}
                        </span>
                      </div>
                      {pin.note ? (
                        <span
                          dir="auto"
                          className="min-w-0 text-xs wrap-anywhere text-muted-foreground"
                        >
                          {pin.note}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* from md up the sidebar has it */}
      <Link
        to="/about"
        className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-primary shadow-card md:hidden"
      >
        About and Privacy
        <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
      </Link>
    </div>
  );
}
