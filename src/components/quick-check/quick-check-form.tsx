import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Info,
  Plane,
  RefreshCw,
  Star,
  WifiOff,
  X,
} from "lucide-react";
import {
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import {
  type AerodromeDetail,
  type AerodromeSummary,
  type AircraftTypeDetail,
  getAerodrome,
  type QuickCheckDefaults,
  type RegistrationDetail,
  type RegistrationList,
} from "@/api";
import { DepartureFields } from "@/components/departure-fields";
import {
  isRegistrationEffectiveUnverified,
  isRevisionUnverified,
} from "@/components/profiles/aircraft-status";
import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { ReadFailedNotice } from "@/components/read-failed-notice";
import { RetryButton } from "@/components/retry-button";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { describeLoadFailure, serverNow, serverNowMs, unwrapApiResult } from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import { describeMessage } from "@/lib/field-labels";
import {
  hasSubmitBanner,
  quickCheckSubmit,
  startQuickCheckSubmit,
  useQuickCheckSubmitState,
} from "@/lib/flight-submit";
import { formatCheckedWindow } from "@/lib/flights";
import { focusAlertIfSafe, isSafeToMoveFocus } from "@/lib/focus";
import { aerodromeDetailQueryKey } from "@/lib/query-keys";
import {
  ceilToWholeMinute,
  combineUtcDateAndTime,
  formatUtcDate,
  pad2,
  splitIsoToUtcDateAndTime,
  type TimeDisplay,
} from "@/lib/time";
import { useRefusedField } from "@/lib/use-refused-field";
import { useShownLoadError } from "@/lib/use-shown-load-error";

const ICAO_PATTERN = /^[A-Z0-9]{4}$/;

const windowMinutesSchema = z
  .number({ error: "Enter a value between 0 and 1440" })
  .nullable()
  .superRefine((value, ctx) => {
    if (value === null || !Number.isFinite(value)) {
      ctx.addIssue({
        code: "custom",
        message: "Enter a value between 0 and 1440",
      });
      return;
    }
    if (!Number.isInteger(value)) {
      ctx.addIssue({
        code: "custom",
        message: "Enter whole minutes",
      });
      return;
    }
    if (value < 0 || value > 1440) {
      ctx.addIssue({
        code: "custom",
        message: "Enter a value between 0 and 1440",
      });
    }
  });

const quickCheckSchema = z.object({
  targetAerodrome: z
    .string({ error: "Select an aerodrome" })
    .trim()
    .toUpperCase()
    .regex(ICAO_PATTERN, { error: "Enter a 4-character ICAO code" }),
  departureDate: z
    .string({ error: "Select a UTC departure date" })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Enter a valid UTC date" }),
  etdTimeUtc: z
    .string({ error: "Enter an ETD in UTC" })
    .regex(/^\d{2}:\d{2}$/, { error: "Enter a valid UTC time (HH:MM)" }),
  etdBeforeMin: windowMinutesSchema,
  etdAfterMin: windowMinutesSchema,
  registrationId: z.string().nullable(),
});

type QuickCheckFormValues = z.infer<typeof quickCheckSchema>;

const EMPTY_INITIAL_VALUES: QuickCheckFormValues = {
  targetAerodrome: "",
  departureDate: "",
  etdTimeUtc: "",
  etdBeforeMin: null,
  etdAfterMin: null,
  registrationId: null,
};

export interface QuickCheckFormHandle {
  selectAerodrome: (icao: string) => void;
}

interface QuickCheckFormProps {
  formRef?: Ref<QuickCheckFormHandle>;
  deviceNow: Date;
  timeDisplay: TimeDisplay;
  isOffline: boolean;
  isSessionExpired: boolean;
  defaults: QuickCheckDefaults | undefined;
  defaultsPending: boolean;
  defaultsFetchStatus?: "fetching" | "paused" | "idle";
  defaultsError: unknown;
  isDefaultsFetching: boolean;
  onRetryDefaults: () => void;
  registrations: RegistrationList | undefined;
  registrationsPending: boolean;
  registrationsFetchStatus?: "fetching" | "paused" | "idle";
  registrationsError: unknown;
  isRegistrationsFetching: boolean;
  onRetryRegistrations: () => void;
  typeById: ReadonlyMap<string, AircraftTypeDetail>;
  // then nothing is known about the types, so no aircraft is called unverified because of its type
  isTypesUnreadable?: boolean;
  knownAerodromesByIcao: ReadonlyMap<string, AerodromeSummary>;
  onSelectedIcaoChange?: (icao: string) => void;
}

// the ids of the fields which the server names
const FIELD_IDS = {
  target_aerodrome: "target-aerodrome",
  etd_utc: "departure-date",
  etd_before_min: "etd-before-min",
  etd_after_min: "etd-after-min",
  registration_id: "quick-check-aircraft",
};

// the values of the form which the server names
const FIELD_NAMES = {
  target_aerodrome: "targetAerodrome",
  etd_utc: "departureDate",
  etd_before_min: "etdBeforeMin",
  etd_after_min: "etdAfterMin",
  registration_id: "registrationId",
} as const;

export function QuickCheckForm({
  formRef,
  deviceNow,
  timeDisplay,
  isOffline,
  isSessionExpired,
  defaults,
  defaultsPending,
  defaultsFetchStatus = "idle",
  defaultsError,
  isDefaultsFetching,
  onRetryDefaults,
  registrations,
  registrationsPending,
  registrationsFetchStatus = "idle",
  registrationsError,
  isRegistrationsFetching,
  onRetryRegistrations,
  typeById,
  isTypesUnreadable = false,
  knownAerodromesByIcao,
  onSelectedIcaoChange,
}: QuickCheckFormProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const submitState = useQuickCheckSubmitState();
  const [localSubmitError, setLocalSubmitError] = useState<string | null>(null);
  const [explicitNoAircraft, setExplicitNoAircraft] = useState(false);
  const [latchedDefaults, setLatchedDefaults] = useState<QuickCheckDefaults | undefined>(
    () => defaults,
  );
  const [latchedRegistrationId, setLatchedRegistrationId] = useState<string | null | undefined>(
    undefined,
  );
  const submitStatusRef = useRef<HTMLDivElement | null>(null);
  const submitErrorRef = useRef<HTMLDivElement | null>(null);
  const wasPendingRef = useRef(false);
  const focusAtSubmitRef = useRef<Element | null>(null);

  const isCreatePending = submitState.status === "pending";
  const effectiveSubmitError = localSubmitError ?? submitState.errorMessage;
  // after a submit with Enter the focus is still on its field, from which the user did not move
  const canMoveToRefused = useCallback(
    () => isSafeToMoveFocus() || document.activeElement === focusAtSubmitRef.current,
    [],
  );
  // before the effect which focuses the error, which then leaves the focus on the field
  useRefusedField(submitState.refusals, FIELD_IDS, canMoveToRefused);

  useEffect(
    () =>
      quickCheckSubmit.registerView((flightId) => {
        return navigate({
          to: "/flights/$flightId",
          params: { flightId },
        });
      }),
    [navigate],
  );

  const mutationsBlocked = isOffline || isSessionExpired;
  const defaultsOfflinePaused = defaultsPending && (isOffline || defaultsFetchStatus === "paused");
  const registrationsOfflinePaused =
    registrationsPending && (isOffline || registrationsFetchStatus === "paused");
  const defaultsFailure =
    !isOffline && defaultsError
      ? describeLoadFailure(defaultsError, "quick check defaults", isSessionExpired)
      : null;
  const registrationsFailure =
    !isOffline && registrationsError
      ? describeLoadFailure(registrationsError, "aircraft registrations", isSessionExpired)
      : null;
  // a failed read which is tried again keeps its message instead
  const defaultsOnlyLoading = defaultsPending && !defaultsOfflinePaused && !defaultsError;
  const registrationsLoading =
    registrationsPending && !registrationsOfflinePaused && !registrationsError;

  useEffect(() => {
    if (defaultsError) {
      console.error("failed to load quick check defaults:", defaultsError);
    }
  }, [defaultsError]);

  useEffect(() => {
    if (registrationsError) {
      console.error("failed to load aircraft registrations:", registrationsError);
    }
  }, [registrationsError]);

  // latch initial defaults and registration once so background refetches never overwrite untouched inputs
  if (!latchedDefaults && defaults) {
    setLatchedDefaults(defaults);
  }
  const activeDefaults = latchedDefaults ?? defaults;
  if (
    !explicitNoAircraft &&
    latchedRegistrationId === undefined &&
    registrations &&
    (!defaultsPending || defaultsOfflinePaused)
  ) {
    const activeIds = new Set(registrations.items.filter((reg) => reg.active).map((reg) => reg.id));
    const candidate =
      activeDefaults !== undefined
        ? (activeDefaults.resolved_registration_id ?? null)
        : (registrations.resolved_registration_id ?? null);
    // the only active aircraft stands in when nothing else chooses one, not for a chosen one which
    // the list lacks
    const [only] = activeIds.size === 1 ? activeIds : [];
    const chosen = candidate && activeIds.has(candidate) ? candidate : null;
    // a list which is being read again can hold more than this one
    if (candidate || !only || !isRegistrationsFetching) {
      setLatchedRegistrationId(candidate ? chosen : (only ?? null));
    }
  }

  const hydratedFormValues = useMemo<QuickCheckFormValues | undefined>(() => {
    if (!latchedDefaults && latchedRegistrationId === undefined) {
      return undefined;
    }
    const split = latchedDefaults ? splitIsoToUtcDateAndTime(latchedDefaults.etd_utc) : null;
    return {
      targetAerodrome: EMPTY_INITIAL_VALUES.targetAerodrome,
      departureDate: split?.date ?? "",
      etdTimeUtc: split?.time ?? "",
      etdBeforeMin: latchedDefaults ? latchedDefaults.etd_before_min : null,
      etdAfterMin: latchedDefaults ? latchedDefaults.etd_after_min : null,
      registrationId: latchedRegistrationId ?? null,
    };
  }, [latchedDefaults, latchedRegistrationId]);

  const {
    control,
    handleSubmit,
    setValue,
    setError,
    clearErrors,
    getFieldState,
    formState: { errors },
  } = useForm<QuickCheckFormValues>({
    resolver: zodResolver(quickCheckSchema),
    defaultValues: EMPTY_INITIAL_VALUES,
    values: hydratedFormValues,
    resetOptions: { keepDirtyValues: true },
  });

  // the server's reason stands at its field too, as the box above the button can be off the screen
  useEffect(() => {
    let shown: ReadonlyArray<(typeof FIELD_NAMES)[keyof typeof FIELD_NAMES]> = [];
    const showRefusals = () => {
      // an error of the form's own check may have taken its place
      for (const name of shown) {
        if (getFieldState(name).error?.type === "server") {
          clearErrors(name);
        }
      }
      const reasons = new Map<(typeof shown)[number], string[]>();
      for (const { severity, field, message } of quickCheckSubmit.getState().refusals) {
        if (severity === "error" && typeof field === "string" && field in FIELD_NAMES) {
          const name = FIELD_NAMES[field as keyof typeof FIELD_NAMES];
          reasons.set(name, [...(reasons.get(name) ?? []), describeMessage({ field, message })]);
        }
      }
      for (const [name, messages] of reasons) {
        setError(name, { type: "server", message: messages.join(" ") });
      }
      shown = [...reasons.keys()];
    };
    // also a refusal which came while the page was left
    showRefusals();
    return quickCheckSubmit.subscribe(showRefusals);
  }, [setError, clearErrors, getFieldState]);

  // what the server refused is not what the form says now
  const handleEdit = () => {
    focusAtSubmitRef.current = null;
    setLocalSubmitError(null);
    quickCheckSubmit.clearError();
  };

  const handleSelectAerodrome = (icao: string) => {
    const upper = icao.toUpperCase();
    setValue("targetAerodrome", upper, { shouldDirty: true, shouldValidate: true });
    clearErrors("targetAerodrome");
    handleEdit();
    onSelectedIcaoChange?.(upper);
  };

  useImperativeHandle(formRef, () => ({
    selectAerodrome: handleSelectAerodrome,
  }));

  const watchedTargetAerodrome = useWatch({ control, name: "targetAerodrome" });
  const watchedDate = useWatch({ control, name: "departureDate" });
  const watchedTime = useWatch({ control, name: "etdTimeUtc" });
  const watchedBeforeMin = useWatch({ control, name: "etdBeforeMin" });
  const watchedAfterMin = useWatch({ control, name: "etdAfterMin" });
  const watchedRegistrationId = useWatch({ control, name: "registrationId" });

  const normalizedIcao = (watchedTargetAerodrome ?? "").trim().toUpperCase();
  const selectedAerodrome = knownAerodromesByIcao.get(normalizedIcao) ?? null;

  const selectedAerodromeDetailQuery = useQuery<AerodromeDetail>({
    queryKey: aerodromeDetailQueryKey(selectedAerodrome?.icao ?? ""),
    enabled: selectedAerodrome !== null,
    queryFn: async ({ signal }) =>
      unwrapApiResult(
        await getAerodrome({
          path: { icao: selectedAerodrome?.icao ?? "" },
          signal,
        }),
      ),
  });

  const isUnverified = (reg: RegistrationDetail) =>
    isTypesUnreadable
      ? isRevisionUnverified(reg.current_revision.status)
      : isRegistrationEffectiveUnverified(reg, typeById);
  const activeRegistrations = (registrations?.items ?? []).filter((reg) => reg.active);
  const selectedRegistration =
    watchedRegistrationId !== null
      ? (activeRegistrations.find((reg) => reg.id === watchedRegistrationId) ?? null)
      : null;
  const selectedRegistrationUnverified = selectedRegistration
    ? isUnverified(selectedRegistration)
    : false;
  const preferredInactive = Boolean(
    defaults?.preferred_inactive || registrations?.preferred_inactive,
  );

  const recentChips: string[] = [];
  if (defaults) {
    if (defaults.recent_aerodromes.length > 0) {
      recentChips.push(...defaults.recent_aerodromes);
    } else if (defaults.home_base) {
      recentChips.push(defaults.home_base);
    }
  }

  const hasExplicitNoAircraft = explicitNoAircraft && watchedRegistrationId === null;
  const blockedByRegistrationsPending = registrationsLoading && !hasExplicitNoAircraft;
  const blockedByRegistrationsError = Boolean(registrationsFailure) && !hasExplicitNoAircraft;
  const defaultsLoading = defaultsOnlyLoading || blockedByRegistrationsPending;

  const previewEtd = combineUtcDateAndTime(watchedDate ?? "", watchedTime ?? "");
  const previewWindow =
    previewEtd &&
    typeof watchedBeforeMin === "number" &&
    typeof watchedAfterMin === "number" &&
    Number.isFinite(watchedBeforeMin) &&
    Number.isFinite(watchedAfterMin)
      ? formatCheckedWindow(previewEtd, watchedBeforeMin, watchedAfterMin, timeDisplay)
      : null;

  const windowAfterMin =
    typeof watchedAfterMin === "number" && Number.isFinite(watchedAfterMin) ? watchedAfterMin : 0;
  const windowEndMs = previewEtd ? previewEtd.getTime() + windowAfterMin * 60_000 : null;
  const nowMs = serverNowMs(deviceNow.getTime());
  const isWindowEnded = windowEndMs !== null && windowEndMs < nowMs;
  const isEtdInPast = previewEtd !== null && !isWindowEnded && previewEtd.getTime() < nowMs;

  const handleResetEtdToNow = () => {
    const nextNow = ceilToWholeMinute(serverNow(deviceNow));
    const nextDate = formatUtcDate(nextNow);
    const nextTime = `${pad2(nextNow.getUTCHours())}:${pad2(nextNow.getUTCMinutes())}`;
    setValue("departureDate", nextDate, { shouldDirty: true, shouldValidate: true });
    setValue("etdTimeUtc", nextTime, { shouldDirty: true, shouldValidate: true });
    handleEdit();
  };

  useEffect(() => {
    if (isCreatePending) {
      wasPendingRef.current = true;
      focusAlertIfSafe(submitStatusRef.current);
      return;
    }
    if (wasPendingRef.current) {
      wasPendingRef.current = false;
      if (effectiveSubmitError) {
        focusAlertIfSafe(submitErrorRef.current);
      }
    }
  }, [isCreatePending, effectiveSubmitError]);

  const onSubmit = handleSubmit((values) => {
    if (isCreatePending) {
      return;
    }
    setLocalSubmitError(null);
    quickCheckSubmit.clearError();
    if (isWindowEnded) {
      setLocalSubmitError("Departure window has already ended. Update the ETD or reset to now.");
      return;
    }
    if (blockedByRegistrationsError) {
      setLocalSubmitError(
        "Aircraft registrations failed to load. Retry loading aircraft or choose No aircraft.",
      );
      return;
    }
    if (blockedByRegistrationsPending) {
      setLocalSubmitError("Aircraft registrations are still loading. Wait or choose No aircraft.");
      return;
    }
    if (
      values.registrationId !== null &&
      !activeRegistrations.some((reg) => reg.id === values.registrationId)
    ) {
      setLocalSubmitError("Selected aircraft is not available. Choose an aircraft or No aircraft.");
      return;
    }
    const upperIcao = values.targetAerodrome.trim().toUpperCase();
    if (knownAerodromesByIcao.size > 0 && !knownAerodromesByIcao.has(upperIcao)) {
      setError("targetAerodrome", {
        type: "manual",
        message: "Aerodrome not in active reference data",
      });
      return;
    }
    const etd = combineUtcDateAndTime(values.departureDate, values.etdTimeUtc);
    if (!etd) {
      setLocalSubmitError("Enter a valid UTC departure date and time.");
      return;
    }
    if (values.etdBeforeMin === null || values.etdAfterMin === null) {
      setLocalSubmitError("Enter a value between 0 and 1440");
      return;
    }
    startQuickCheckSubmit({
      targetAerodrome: upperIcao,
      etdUtc: etd.toISOString(),
      etdBeforeMin: values.etdBeforeMin,
      etdAfterMin: values.etdAfterMin,
      registrationId: values.registrationId,
      queryClient,
    });
  });

  const aerodromeDetailError = useShownLoadError(selectedAerodromeDetailQuery);

  const openRunways = (selectedAerodromeDetailQuery.data?.runways ?? []).filter(
    (rwy) => rwy.status === "open" && rwy.eligible_for_powered,
  );

  const createdTitle =
    submitState.createdFlightTitle ??
    (submitState.icao ? `Quick check: ${submitState.icao}` : "Quick check");
  const submitLabel = isCreatePending
    ? "Checking weather..."
    : defaultsLoading
      ? "Loading defaults..."
      : "Run quick check";

  return (
    <section
      aria-label="Create quick check"
      className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card sm:p-5"
    >
      <form
        onSubmit={(event) => {
          // an Enter while a request runs sends nothing, and so does not count
          if (!isCreatePending) {
            focusAtSubmitRef.current = document.activeElement;
          }
          void onSubmit(event);
        }}
        onChange={handleEdit}
        noValidate
        className="flex flex-col gap-5"
      >
        {defaultsFailure ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
              <span>{defaultsFailure.text}</span>
            </div>
            {defaultsFailure.canRetry ? (
              <RetryButton isRetrying={isDefaultsFetching} onClick={onRetryDefaults} />
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-3">
          <Field data-invalid={!!errors.targetAerodrome}>
            <FieldLabel htmlFor="target-aerodrome">Target aerodrome (ICAO)</FieldLabel>
            <Controller
              control={control}
              name="targetAerodrome"
              render={({ field }) => (
                <Input
                  id="target-aerodrome"
                  value={field.value}
                  onChange={(event) => {
                    const upper = event.target.value.toUpperCase();
                    field.onChange(upper);
                    onSelectedIcaoChange?.(upper.trim());
                  }}
                  onBlur={field.onBlur}
                  ref={field.ref}
                  placeholder="e.g. LZA1"
                  maxLength={4}
                  autoCapitalize="characters"
                  aria-invalid={!!errors.targetAerodrome}
                  aria-describedby={errors.targetAerodrome ? "target-aerodrome-error" : undefined}
                  className="min-h-11 font-mono uppercase"
                />
              )}
            />
            <FieldDescription>
              Enter an ICAO code or pick an aerodrome from recent fields or the reference list
              below.
            </FieldDescription>
            <FieldError id="target-aerodrome-error" errors={[errors.targetAerodrome]} />
          </Field>

          {recentChips.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-muted-foreground">Recent:</span>
              {recentChips.map((icao) => {
                const selected = normalizedIcao === icao.toUpperCase();
                return (
                  <button
                    key={icao}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectAerodrome(icao)}
                    className={cn(
                      "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border px-3 font-mono text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                      selected
                        ? "border-primary bg-accent text-accent-foreground"
                        : "border-border bg-surface-subtle text-foreground hover:border-primary/50",
                    )}
                  >
                    {selected ? <Check className="size-3.5" aria-hidden="true" /> : null}
                    <span>{icao}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {selectedAerodrome ? (
            <div
              data-slot="selected-aerodrome-summary"
              className="rounded-xl border border-border-soft bg-surface-subtle p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-sm font-bold text-foreground">
                    {selectedAerodrome.icao}
                  </span>
                  <bdi className="font-semibold text-foreground">{selectedAerodrome.name}</bdi>
                </div>
                <span className="font-mono text-muted-foreground tabular-nums">
                  {selectedAerodrome.elevation_ft} ft
                </span>
              </div>

              {aerodromeDetailError !== null && !selectedAerodromeDetailQuery.data ? (
                <div className="mt-2">
                  <ReadFailedNotice
                    isOfflineSaid
                    subject={`runways of ${selectedAerodrome.icao}`}
                    hasData={false}
                    error={aerodromeDetailError}
                    isRetrying={selectedAerodromeDetailQuery.isFetching}
                    onRetry={() => void selectedAerodromeDetailQuery.refetch()}
                  />
                </div>
              ) : openRunways.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {openRunways.map((rwy) => (
                    <span
                      key={rwy.designator}
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 font-mono text-[11px] font-semibold text-foreground"
                    >
                      <span>{`RWY ${rwy.designator}`}</span>
                      <span className="text-muted-foreground">·</span>
                      <span className="text-muted-foreground">{rwy.surface}</span>
                      {rwy.length_m ? (
                        <>
                          <span className="text-muted-foreground">·</span>
                          <span className="text-muted-foreground">{`${rwy.length_m} m`}</span>
                        </>
                      ) : null}
                      {rwy.heading_source === "estimated" ? (
                        <span className="text-muted-foreground">(est.)</span>
                      ) : null}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <Controller
          control={control}
          name="departureDate"
          render={({ field: date }) => (
            <Controller
              control={control}
              name="etdTimeUtc"
              render={({ field: time }) => (
                <DepartureFields
                  date={date}
                  time={time}
                  onPickDate={(picked) => {
                    setValue("departureDate", picked, { shouldDirty: true, shouldValidate: true });
                    handleEdit();
                  }}
                  deviceNow={deviceNow}
                  timeDisplay={timeDisplay}
                  dateError={errors.departureDate}
                  timeError={errors.etdTimeUtc}
                />
              )}
            />
          )}
        />

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field data-invalid={!!errors.etdBeforeMin}>
              <FieldLabel htmlFor="etd-before-min">Before ETD (min)</FieldLabel>
              <Controller
                control={control}
                name="etdBeforeMin"
                render={({ field }) => (
                  <NumberField
                    id="etd-before-min"
                    min={0}
                    max={1440}
                    step={5}
                    value={field.value}
                    onValueChange={(value) => {
                      field.onChange(value);
                      handleEdit();
                    }}
                    onBlur={field.onBlur}
                    inputRef={field.ref}
                    aria-invalid={!!errors.etdBeforeMin}
                    aria-describedby={errors.etdBeforeMin ? "etd-before-min-error" : undefined}
                  />
                )}
              />
              <FieldError id="etd-before-min-error" errors={[errors.etdBeforeMin]} />
            </Field>

            <Field data-invalid={!!errors.etdAfterMin}>
              <FieldLabel htmlFor="etd-after-min">After ETD (min)</FieldLabel>
              <Controller
                control={control}
                name="etdAfterMin"
                render={({ field }) => (
                  <NumberField
                    id="etd-after-min"
                    min={0}
                    max={1440}
                    step={5}
                    value={field.value}
                    onValueChange={(value) => {
                      field.onChange(value);
                      handleEdit();
                    }}
                    onBlur={field.onBlur}
                    inputRef={field.ref}
                    aria-invalid={!!errors.etdAfterMin}
                    aria-describedby={errors.etdAfterMin ? "etd-after-min-error" : undefined}
                  />
                )}
              />
              <FieldError id="etd-after-min-error" errors={[errors.etdAfterMin]} />
            </Field>
          </div>

          {previewWindow ? (
            <p className="font-mono text-xs text-muted-foreground">
              {`Checks cover ${previewWindow}`}
            </p>
          ) : null}

          {isWindowEnded || isEtdInPast ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
            >
              <div className="flex items-start gap-2">
                <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p className="font-semibold">
                  {isWindowEnded
                    ? "Departure window has already ended. Update the ETD or reset to now before running a quick check."
                    : "Selected ETD is in the past. The departure window is still open, or reset to now."}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={handleResetEtdToNow}
                className="min-h-11 shrink-0"
              >
                Reset to now
              </Button>
            </div>
          ) : null}
        </div>

        <fieldset
          id="quick-check-aircraft"
          tabIndex={-1}
          aria-describedby={errors.registrationId ? "quick-check-aircraft-error" : undefined}
          aria-invalid={errors.registrationId ? true : undefined}
          className="flex flex-col gap-2.5 rounded-lg focus:outline-2 focus:outline-ring aria-invalid:ring-3 aria-invalid:ring-destructive/20"
        >
          {/* floated, so that it stands inside the outline of the refused fieldset */}
          <legend className="float-left w-full text-sm font-medium text-foreground">
            Aircraft
          </legend>
          <FieldError id="quick-check-aircraft-error" errors={[errors.registrationId]} />
          {registrationsFailure ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                <span>{registrationsFailure.text}</span>
              </div>
              {registrationsFailure.canRetry ? (
                <RetryButton isRetrying={isRegistrationsFetching} onClick={onRetryRegistrations} />
              ) : null}
            </div>
          ) : null}
          {preferredInactive ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-info-border/60 bg-info-bg px-3 py-2 text-xs text-foreground"
            >
              <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
              <span>
                Your preferred aircraft is currently inactive. Using fallback selection for this
                quick check.
              </span>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {activeRegistrations.map((reg) => {
              const selected = watchedRegistrationId === reg.id;
              const unverified = isUnverified(reg);
              return (
                <button
                  key={reg.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setExplicitNoAircraft(false);
                    setValue("registrationId", reg.id, { shouldDirty: true, shouldValidate: true });
                    handleEdit();
                  }}
                  className={cn(
                    "inline-flex min-h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                    selected
                      ? "border-primary bg-accent text-accent-foreground"
                      : "border-border bg-surface-subtle text-foreground hover:border-primary/50",
                  )}
                >
                  {reg.is_preferred ? (
                    <Star
                      className="size-3.5 shrink-0 fill-current text-star"
                      aria-label="Preferred aircraft"
                    />
                  ) : (
                    <Plane className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span dir="auto" className="min-w-0 font-mono font-bold wrap-anywhere">
                    {reg.registration}
                  </span>
                  <span dir="auto" className="min-w-0 wrap-anywhere text-muted-foreground">
                    {reg.type_code}
                  </span>
                  {unverified ? (
                    <span className="rounded-full border border-dashed border-muted-foreground px-1.5 py-0 text-[10px] font-semibold text-foreground">
                      unverified
                    </span>
                  ) : null}
                </button>
              );
            })}

            <button
              type="button"
              aria-pressed={
                watchedRegistrationId === null &&
                (registrations !== undefined || explicitNoAircraft)
              }
              onClick={() => {
                setExplicitNoAircraft(true);
                setLatchedRegistrationId(null);
                setValue("registrationId", null, { shouldDirty: true, shouldValidate: true });
                handleEdit();
              }}
              className={cn(
                "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                watchedRegistrationId === null &&
                  (registrations !== undefined || explicitNoAircraft)
                  ? "border-primary bg-accent text-accent-foreground"
                  : "border-border bg-surface-subtle text-foreground hover:border-primary/50",
              )}
            >
              <span>No aircraft</span>
            </button>
          </div>

          {registrations && activeRegistrations.length === 0 ? (
            <p className="text-xs text-foreground">
              No active aircraft, so no aircraft limits are checked.{" "}
              <Link to="/profiles" className="font-semibold text-primary underline">
                Add one in Aircraft & Profiles
              </Link>
              .
            </p>
          ) : null}

          {selectedRegistration && selectedRegistrationUnverified ? (
            <UnverifiedBanner
              registration={selectedRegistration.registration}
              onReview={() =>
                void navigate({
                  to: "/profiles",
                  search: { review: selectedRegistration.id },
                })
              }
              reviewLabel="Review"
            />
          ) : null}
        </fieldset>

        {submitState.status === "succeeded" && submitState.createdFlightId && !hasSubmitBanner() ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-info-border/60 bg-info-bg px-3.5 py-2.5 text-xs text-foreground"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0 text-info-icon" aria-hidden="true" />
              <span className="font-semibold">
                {`Weather check started for ${isolate(createdTitle)}.`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/flights/$flightId"
                params={{ flightId: submitState.createdFlightId }}
                onClick={() => quickCheckSubmit.dismiss()}
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
              >
                Open flight
              </Link>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Dismiss quick check notice"
                onClick={() => quickCheckSubmit.dismiss()}
                className="min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : null}

        {effectiveSubmitError ? (
          <div
            ref={submitErrorRef}
            tabIndex={-1}
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive focus:outline-2 focus:outline-ring"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="font-semibold">{effectiveSubmitError}</span>
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <Button
            type="submit"
            disabled={
              mutationsBlocked ||
              defaultsLoading ||
              blockedByRegistrationsError ||
              isWindowEnded ||
              isCreatePending
            }
            className="min-h-11 w-full font-semibold sm:w-auto sm:self-start sm:px-6"
          >
            {submitLabel}
          </Button>
          {isCreatePending ? (
            <div
              ref={submitStatusRef}
              tabIndex={-1}
              role="status"
              className="flex items-center gap-2 text-xs font-semibold text-foreground focus:outline-2 focus:outline-ring"
            >
              <RefreshCw
                className="size-3.5 shrink-0 animate-spin text-info-icon motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>Checking weather...</span>
            </div>
          ) : defaultsLoading ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
            >
              <span>Loading default departure time and aircraft...</span>
              <RetryButton
                isRetrying={false}
                onClick={() => {
                  onRetryDefaults();
                  onRetryRegistrations();
                }}
              />
            </div>
          ) : isOffline ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-dashed border-info-border bg-info-bg px-3.5 py-2.5 text-xs font-semibold text-foreground"
            >
              <WifiOff className="size-4 shrink-0 text-info-icon" aria-hidden="true" />
              <span>Offline: running a new quick check requires an internet connection.</span>
            </div>
          ) : isSessionExpired ? (
            <p className="text-xs text-muted-foreground">Sign in again to run a quick check.</p>
          ) : blockedByRegistrationsError ? (
            <p className="text-xs text-muted-foreground">
              Retry loading aircraft registrations, or choose No aircraft to continue without one.
            </p>
          ) : null}
        </div>
      </form>
    </section>
  );
}
