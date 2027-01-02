import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw, Save } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";

import {
  getPersonalMinima,
  type PersonalMinimaData,
  type PersonalMinimaResponse,
  type PersonalMinimaUpdate,
  putPersonalMinima,
} from "@/api";
import { LockedFields } from "@/components/locked-fields";
import {
  MessageList,
  PlausibilityWarningsBanner,
} from "@/components/profiles/plausibility-messages";
import { computeRevisionDiff, RevisionDiff } from "@/components/profiles/revision-diff";
import { ReadFailedNotice } from "@/components/read-failed-notice";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { WriteBlockReason } from "@/components/write-block-reason";
import {
  explainErrorCode,
  extractValidationMessages,
  isApiErrorCode,
  isApiErrorStatus,
  isUnanswered,
  rejectionReason,
  saveFailureMessage,
  unwrapApiResult,
} from "@/lib/api-client";
import { closeErrorToast } from "@/lib/error-toast";
import { parseFiniteNumber, parseStrictInteger } from "@/lib/numbers";
import { PERSONAL_MINIMA_QUERY_KEY } from "@/lib/query-keys";
import { tryFormatAviationDateTime } from "@/lib/time";
import { useLateFailure } from "@/lib/use-dialog-request";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useShownLoadError } from "@/lib/use-shown-load-error";
import { useWriteBlock } from "@/lib/use-write-block";

interface MinimaDraftStrings {
  ceiling_aal_green_min_ft: string;
  visibility_green_min_km: string;
  crosswind_green_max_kt: string;
  tailwind_green_max_kt: string;
  surface_wind_green_max_kt: string;
  gust_spread_green_max_kt: string;
  temp_dewpoint_spread_green_min_c: string;
  headwind_enroute_green_max_kt: string;
  cloud_clearance_margin_ft: string;
  contingency_pct: string;
  extra_margin_min: string;
  final_reserve_min: string;
}

type MinimaFieldErrors = Partial<Record<keyof MinimaDraftStrings, string>>;

function minimaToRecord(data: PersonalMinimaData): Record<string, unknown> {
  return {
    personal_minima: {
      ...data.personal_minima,
      headwind_enroute_green_max_kt: data.personal_minima.headwind_enroute_green_max_kt ?? null,
      cloud_clearance_margin_ft: data.personal_minima.cloud_clearance_margin_ft ?? null,
    },
    fuel_margins: { ...data.fuel_margins },
  };
}

function minimaToDraftStrings(data: PersonalMinimaData): MinimaDraftStrings {
  const pm = data.personal_minima;
  const fm = data.fuel_margins;
  return {
    ceiling_aal_green_min_ft: String(pm.ceiling_aal_green_min_ft),
    visibility_green_min_km: String(pm.visibility_green_min_km),
    crosswind_green_max_kt: String(pm.crosswind_green_max_kt),
    tailwind_green_max_kt: String(pm.tailwind_green_max_kt),
    surface_wind_green_max_kt: String(pm.surface_wind_green_max_kt),
    gust_spread_green_max_kt: String(pm.gust_spread_green_max_kt),
    temp_dewpoint_spread_green_min_c: String(pm.temp_dewpoint_spread_green_min_c),
    headwind_enroute_green_max_kt:
      pm.headwind_enroute_green_max_kt !== null && pm.headwind_enroute_green_max_kt !== undefined
        ? String(pm.headwind_enroute_green_max_kt)
        : "",
    cloud_clearance_margin_ft:
      pm.cloud_clearance_margin_ft !== null && pm.cloud_clearance_margin_ft !== undefined
        ? String(pm.cloud_clearance_margin_ft)
        : "",
    contingency_pct: String(fm.contingency_pct),
    extra_margin_min: String(fm.extra_margin_min),
    final_reserve_min: String(fm.final_reserve_min),
  };
}

function validateRequiredInt(
  raw: string,
  field: keyof MinimaDraftStrings,
  errors: MinimaFieldErrors,
): number | null {
  if (raw.trim() === "") {
    errors[field] = "Required. Enter a whole number.";
    return null;
  }
  const value = parseStrictInteger(raw);
  if (value === null) {
    errors[field] = "Enter a whole number.";
    return null;
  }
  return value;
}

function validateOptionalInt(
  raw: string,
  field: keyof MinimaDraftStrings,
  errors: MinimaFieldErrors,
): number | null {
  if (raw.trim() === "") {
    return null;
  }
  const value = parseStrictInteger(raw);
  if (value === null) {
    errors[field] = "Enter a whole number, or leave blank.";
    return null;
  }
  return value;
}

function validateRequiredFloat(
  raw: string,
  field: keyof MinimaDraftStrings,
  errors: MinimaFieldErrors,
): number | null {
  if (raw.trim() === "") {
    errors[field] = "Required. Enter a valid number.";
    return null;
  }
  const value = parseFiniteNumber(raw);
  if (value === null) {
    errors[field] = "Enter a valid number.";
    return null;
  }
  return value;
}

function validateMinimaDraft(draft: MinimaDraftStrings): {
  data: PersonalMinimaData | null;
  fieldErrors: MinimaFieldErrors;
} {
  const fieldErrors: MinimaFieldErrors = {};

  const ceiling = validateRequiredInt(
    draft.ceiling_aal_green_min_ft,
    "ceiling_aal_green_min_ft",
    fieldErrors,
  );
  const visibility = validateRequiredFloat(
    draft.visibility_green_min_km,
    "visibility_green_min_km",
    fieldErrors,
  );
  const crosswind = validateRequiredInt(
    draft.crosswind_green_max_kt,
    "crosswind_green_max_kt",
    fieldErrors,
  );
  const tailwind = validateRequiredInt(
    draft.tailwind_green_max_kt,
    "tailwind_green_max_kt",
    fieldErrors,
  );
  const surfaceWind = validateRequiredInt(
    draft.surface_wind_green_max_kt,
    "surface_wind_green_max_kt",
    fieldErrors,
  );
  const gustSpread = validateRequiredInt(
    draft.gust_spread_green_max_kt,
    "gust_spread_green_max_kt",
    fieldErrors,
  );
  const dewpointSpread = validateRequiredFloat(
    draft.temp_dewpoint_spread_green_min_c,
    "temp_dewpoint_spread_green_min_c",
    fieldErrors,
  );
  const headwind = validateOptionalInt(
    draft.headwind_enroute_green_max_kt,
    "headwind_enroute_green_max_kt",
    fieldErrors,
  );
  const cloudMargin = validateOptionalInt(
    draft.cloud_clearance_margin_ft,
    "cloud_clearance_margin_ft",
    fieldErrors,
  );
  const contingency = validateRequiredFloat(draft.contingency_pct, "contingency_pct", fieldErrors);
  const extraMargin = validateRequiredInt(draft.extra_margin_min, "extra_margin_min", fieldErrors);
  const finalReserve = validateRequiredInt(
    draft.final_reserve_min,
    "final_reserve_min",
    fieldErrors,
  );

  if (
    Object.keys(fieldErrors).length > 0 ||
    ceiling === null ||
    visibility === null ||
    crosswind === null ||
    tailwind === null ||
    surfaceWind === null ||
    gustSpread === null ||
    dewpointSpread === null ||
    contingency === null ||
    extraMargin === null ||
    finalReserve === null
  ) {
    return { data: null, fieldErrors };
  }

  return {
    data: {
      personal_minima: {
        ceiling_aal_green_min_ft: ceiling,
        visibility_green_min_km: visibility,
        crosswind_green_max_kt: crosswind,
        tailwind_green_max_kt: tailwind,
        surface_wind_green_max_kt: surfaceWind,
        gust_spread_green_max_kt: gustSpread,
        temp_dewpoint_spread_green_min_c: dewpointSpread,
        headwind_enroute_green_max_kt: headwind,
        cloud_clearance_margin_ft: cloudMargin,
      },
      fuel_margins: {
        contingency_pct: contingency,
        extra_margin_min: extraMargin,
        final_reserve_min: finalReserve,
      },
    },
    fieldErrors,
  };
}

const TOAST_ID = "save:minima";

// for a failure which comes when the form is not shown
function lateFailureMessage(error: unknown): string {
  if (isUnanswered(error)) {
    return "Your new personal minima may have been saved. Check them before you save again.";
  }
  if (isApiErrorStatus(error, 401)) {
    return "Your new personal minima were not saved, as your session expired, so briefings still use the old ones. Sign in again and save them again.";
  }
  const rejected = rejectionReason(error);
  if (rejected) {
    return `Your new personal minima were not saved, so briefings still use the old ones. ${rejected} Correct them and save again.`;
  }
  const reason = isApiErrorCode(error, "stale_revision")
    ? "They were updated elsewhere. Open Personal Minima, check your values and save them again."
    : explainErrorCode(error);
  return `Your new personal minima were not saved, so briefings still use the old ones. ${
    reason ?? "Open Personal Minima and save them again."
  }`;
}

export function PersonalMinimaPanel({
  timeDisplay,
  isHidden = false,
}: {
  timeDisplay: "utc" | "local";
  // the panel stays mounted behind another tab
  isHidden?: boolean;
}) {
  const queryClient = useQueryClient();
  const minimaQuery = useQuery<PersonalMinimaResponse>({
    queryKey: PERSONAL_MINIMA_QUERY_KEY,
    queryFn: async ({ signal }) => unwrapApiResult(await getPersonalMinima({ signal })),
  });

  const loadError = useShownLoadError(minimaQuery);

  const [editedState, setEditedState] = useState<{
    draft: MinimaDraftStrings;
    baseRevNo: number;
    baseRecord: Record<string, unknown>;
  } | null>(null);
  const latestEdits = useRef(editedState);
  useEffect(() => {
    latestEdits.current = editedState;
  }, [editedState]);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [dismissedWarningsFor, setDismissedWarningsFor] = useState<PersonalMinimaResponse | null>(
    null,
  );

  const reportLateFailure = useLateFailure(isHidden);
  const writeBlock = useWriteBlock("save");
  const saveMutation = useSessionMutation<PersonalMinimaResponse, PersonalMinimaUpdate>({
    changesBriefings: true,
    mutationFn: async (body) => unwrapApiResult(await putPersonalMinima({ body })),
    onMutate: () => closeErrorToast(TOAST_ID),
    onSuccess: (updated) => {
      queryClient.setQueryData(PERSONAL_MINIMA_QUERY_KEY, updated);
      setEditedState(null);
      setFormError(null);
      setSavedNotice(true);
      setDismissedWarningsFor(null);
      toast.add({ title: `Personal minima saved (rev ${updated.current.rev_no})` });
    },
    onError: (error) => {
      if (isUnanswered(error)) {
        void queryClient.invalidateQueries({ queryKey: PERSONAL_MINIMA_QUERY_KEY });
      }
      reportLateFailure(TOAST_ID, error, () => lateFailureMessage(error));
      setSavedNotice(false);
      setFormError(saveFailureMessage(error, "Could not save personal minima."));
    },
  });

  if (minimaQuery.isPending || !minimaQuery.data) {
    if (loadError !== null) {
      return (
        <ReadFailedNotice
          subject="personal minima"
          hasData={false}
          error={loadError}
          isRetrying={minimaQuery.isFetching}
          onRetry={() => void minimaQuery.refetch()}
        />
      );
    }
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading personal minima...
      </p>
    );
  }

  const currentRevision = minimaQuery.data.current;
  const baseDraft = minimaToDraftStrings(currentRevision.data);
  const draft = editedState?.draft ?? baseDraft;
  const isDirty = editedState !== null;
  const { data: parsedDraft, fieldErrors } = validateMinimaDraft(draft);
  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  const showInlineValidation = isDirty && hasFieldErrors;
  const currentRecord = minimaToRecord(currentRevision.data);
  const diffBaseRecord = editedState?.baseRecord ?? currentRecord;
  const nextRecord = parsedDraft ? minimaToRecord(parsedDraft) : diffBaseRecord;
  const pendingDiffEntries = parsedDraft ? computeRevisionDiff(diffBaseRecord, nextRecord) : [];
  const validationMessages = extractValidationMessages(saveMutation.error);
  const isConflict = isApiErrorCode(saveMutation.error, "stale_revision");
  const rawWarnings = minimaQuery.data.messages ?? [];
  const activeWarnings = dismissedWarningsFor === minimaQuery.data ? [] : rawWarnings;

  const updateField = (key: keyof MinimaDraftStrings, value: string) => {
    setSavedNotice(false);
    setFormError(null);
    setEditedState((prev) =>
      prev
        ? { ...prev, draft: { ...prev.draft, [key]: value } }
        : {
            draft: { ...baseDraft, [key]: value },
            baseRevNo: currentRevision.rev_no,
            baseRecord: currentRecord,
          },
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavedNotice(false);
    if (!parsedDraft) {
      setFormError("Fix the highlighted validation errors before saving personal minima.");
      return;
    }
    setFormError(null);
    saveMutation.mutate({
      base_rev_no: editedState?.baseRevNo ?? currentRevision.rev_no,
      ...parsedDraft,
    });
  };

  // drops the edits only when the read succeeded and nothing was typed meanwhile; otherwise edits and conflict stay
  const handleReloadLatest = () => {
    const edits = editedState;
    void minimaQuery.refetch().then(({ isError }) => {
      if (!isError && latestEdits.current === edits) {
        saveMutation.reset();
        setEditedState(null);
        setFormError(null);
        setDismissedWarningsFor(null);
      }
    });
  };

  const fieldErrorMessage = (key: keyof MinimaDraftStrings): string | undefined =>
    showInlineValidation ? fieldErrors[key] : undefined;

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
      <LockedFields isLocked={saveMutation.isPending}>
        {loadError !== null ? (
          <ReadFailedNotice
            error={loadError}
            isRetrying={minimaQuery.isFetching}
            subject="personal minima"
            onRetry={() => void minimaQuery.refetch()}
          />
        ) : null}

        <section
          aria-label="Personal minima thresholds"
          className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
        >
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold tracking-tight">Personal Minima</h2>
              <p className="text-sm text-muted-foreground">
                Adjust green/amber thresholds within fixed legal, aircraft, and safety red limits.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
              <span className="rounded-full border border-border bg-surface-subtle px-2 py-0.5 font-semibold text-foreground">
                rev {currentRevision.rev_no}
              </span>
              <span>{tryFormatAviationDateTime(currentRevision.created_at, timeDisplay)}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field data-invalid={Boolean(fieldErrorMessage("ceiling_aal_green_min_ft"))}>
              <FieldLabel htmlFor="minima-ceiling">Ceiling minimum (ft AAL)</FieldLabel>
              <Input
                id="minima-ceiling"
                type="number"
                min={1500}
                step={100}
                aria-invalid={Boolean(fieldErrorMessage("ceiling_aal_green_min_ft"))}
                value={draft.ceiling_aal_green_min_ft}
                onChange={(e) => updateField("ceiling_aal_green_min_ft", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("ceiling_aal_green_min_ft") ? (
                <FieldError>{fieldErrorMessage("ceiling_aal_green_min_ft")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("visibility_green_min_km"))}>
              <FieldLabel htmlFor="minima-visibility">Visibility minimum (km)</FieldLabel>
              <Input
                id="minima-visibility"
                type="number"
                min={5}
                step={0.5}
                aria-invalid={Boolean(fieldErrorMessage("visibility_green_min_km"))}
                value={draft.visibility_green_min_km}
                onChange={(e) => updateField("visibility_green_min_km", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("visibility_green_min_km") ? (
                <FieldError>{fieldErrorMessage("visibility_green_min_km")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("crosswind_green_max_kt"))}>
              <FieldLabel htmlFor="minima-crosswind">Crosswind max (kt)</FieldLabel>
              <Input
                id="minima-crosswind"
                type="number"
                min={0}
                step={1}
                aria-invalid={Boolean(fieldErrorMessage("crosswind_green_max_kt"))}
                value={draft.crosswind_green_max_kt}
                onChange={(e) => updateField("crosswind_green_max_kt", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("crosswind_green_max_kt") ? (
                <FieldError>{fieldErrorMessage("crosswind_green_max_kt")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("tailwind_green_max_kt"))}>
              <FieldLabel htmlFor="minima-tailwind">Tailwind max (kt)</FieldLabel>
              <Input
                id="minima-tailwind"
                type="number"
                min={0}
                max={10}
                step={1}
                aria-invalid={Boolean(fieldErrorMessage("tailwind_green_max_kt"))}
                value={draft.tailwind_green_max_kt}
                onChange={(e) => updateField("tailwind_green_max_kt", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("tailwind_green_max_kt") ? (
                <FieldError>{fieldErrorMessage("tailwind_green_max_kt")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("surface_wind_green_max_kt"))}>
              <FieldLabel htmlFor="minima-surface-wind">Surface wind max (kt)</FieldLabel>
              <Input
                id="minima-surface-wind"
                type="number"
                min={0}
                max={25}
                step={1}
                aria-invalid={Boolean(fieldErrorMessage("surface_wind_green_max_kt"))}
                value={draft.surface_wind_green_max_kt}
                onChange={(e) => updateField("surface_wind_green_max_kt", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("surface_wind_green_max_kt") ? (
                <FieldError>{fieldErrorMessage("surface_wind_green_max_kt")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("gust_spread_green_max_kt"))}>
              <FieldLabel htmlFor="minima-gust-spread">Gust spread max (kt)</FieldLabel>
              <Input
                id="minima-gust-spread"
                type="number"
                min={0}
                max={15}
                step={1}
                aria-invalid={Boolean(fieldErrorMessage("gust_spread_green_max_kt"))}
                value={draft.gust_spread_green_max_kt}
                onChange={(e) => updateField("gust_spread_green_max_kt", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("gust_spread_green_max_kt") ? (
                <FieldError>{fieldErrorMessage("gust_spread_green_max_kt")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("temp_dewpoint_spread_green_min_c"))}>
              <FieldLabel htmlFor="minima-dewpoint">Temp/dewpoint spread min (°C)</FieldLabel>
              <Input
                id="minima-dewpoint"
                type="number"
                min={0}
                step={0.5}
                aria-invalid={Boolean(fieldErrorMessage("temp_dewpoint_spread_green_min_c"))}
                value={draft.temp_dewpoint_spread_green_min_c}
                onChange={(e) => updateField("temp_dewpoint_spread_green_min_c", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("temp_dewpoint_spread_green_min_c") ? (
                <FieldError>{fieldErrorMessage("temp_dewpoint_spread_green_min_c")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("headwind_enroute_green_max_kt"))}>
              <FieldLabel htmlFor="minima-headwind">Enroute headwind max (kt, optional)</FieldLabel>
              <Input
                id="minima-headwind"
                type="number"
                min={0}
                max={25}
                step={1}
                aria-invalid={Boolean(fieldErrorMessage("headwind_enroute_green_max_kt"))}
                value={draft.headwind_enroute_green_max_kt}
                onChange={(e) => updateField("headwind_enroute_green_max_kt", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("headwind_enroute_green_max_kt") ? (
                <FieldError>{fieldErrorMessage("headwind_enroute_green_max_kt")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("cloud_clearance_margin_ft"))}>
              <FieldLabel htmlFor="minima-cloud-clearance">
                Cloud clearance margin (ft, optional)
              </FieldLabel>
              <Input
                id="minima-cloud-clearance"
                type="number"
                min={0}
                step={100}
                aria-invalid={Boolean(fieldErrorMessage("cloud_clearance_margin_ft"))}
                value={draft.cloud_clearance_margin_ft}
                onChange={(e) => updateField("cloud_clearance_margin_ft", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("cloud_clearance_margin_ft") ? (
                <FieldError>{fieldErrorMessage("cloud_clearance_margin_ft")}</FieldError>
              ) : null}
            </Field>
          </div>
        </section>

        <section
          aria-label="Fuel margins"
          className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
        >
          <div className="mb-4">
            <h2 className="text-base font-bold tracking-tight">Fuel Margins (Raise-only)</h2>
            <p className="text-sm text-muted-foreground">
              Floors are enforced by the backend: contingency at least 5%, extra margin at least 0
              min, final reserve at least 30 min.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field data-invalid={Boolean(fieldErrorMessage("contingency_pct"))}>
              <FieldLabel htmlFor="fuel-contingency">Contingency (%)</FieldLabel>
              <Input
                id="fuel-contingency"
                type="number"
                min={5}
                step={0.5}
                aria-invalid={Boolean(fieldErrorMessage("contingency_pct"))}
                value={draft.contingency_pct}
                onChange={(e) => updateField("contingency_pct", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("contingency_pct") ? (
                <FieldError>{fieldErrorMessage("contingency_pct")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("extra_margin_min"))}>
              <FieldLabel htmlFor="fuel-extra">Extra margin (min)</FieldLabel>
              <Input
                id="fuel-extra"
                type="number"
                min={0}
                step={5}
                aria-invalid={Boolean(fieldErrorMessage("extra_margin_min"))}
                value={draft.extra_margin_min}
                onChange={(e) => updateField("extra_margin_min", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("extra_margin_min") ? (
                <FieldError>{fieldErrorMessage("extra_margin_min")}</FieldError>
              ) : null}
            </Field>

            <Field data-invalid={Boolean(fieldErrorMessage("final_reserve_min"))}>
              <FieldLabel htmlFor="fuel-final-reserve">Final reserve (min)</FieldLabel>
              <Input
                id="fuel-final-reserve"
                type="number"
                min={30}
                step={5}
                aria-invalid={Boolean(fieldErrorMessage("final_reserve_min"))}
                value={draft.final_reserve_min}
                onChange={(e) => updateField("final_reserve_min", e.target.value)}
                className="min-h-11 font-mono tabular-nums"
              />
              {fieldErrorMessage("final_reserve_min") ? (
                <FieldError>{fieldErrorMessage("final_reserve_min")}</FieldError>
              ) : null}
            </Field>
          </div>
        </section>

        <RevisionDiff
          previous={diffBaseRecord}
          next={nextRecord}
          title="Diff before saving"
          emptyMessage="Edit any field above to review the diff before saving a new revision."
        />

        <PlausibilityWarningsBanner
          title="Personal minima warnings"
          messages={activeWarnings}
          onDismiss={
            activeWarnings.length > 0 ? () => setDismissedWarningsFor(minimaQuery.data) : undefined
          }
        />

        {showInlineValidation && !formError ? (
          <div
            role="alert"
            className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm font-semibold text-destructive"
          >
            Fix the highlighted fields before saving. Integer fields require whole numbers.
          </div>
        ) : null}

        {formError || isConflict ? (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <p className="font-semibold">
              {isConflict
                ? "Personal minima were updated elsewhere. Reload the latest revision before saving again."
                : formError}
            </p>
            <MessageList messages={validationMessages} />
            {isConflict ? (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={writeBlock !== null}
                  onClick={handleReloadLatest}
                  className="min-h-11 gap-1.5"
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  <span>Reload latest</span>
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            aria-describedby={writeBlock ? "minima-save-block" : undefined}
            disabled={
              writeBlock !== null ||
              saveMutation.isPending ||
              pendingDiffEntries.length === 0 ||
              !parsedDraft
            }
            className="min-h-11 gap-2 px-5 font-semibold"
          >
            <Save className="size-4" aria-hidden="true" />
            <span>{saveMutation.isPending ? "Saving..." : "Save minima revision"}</span>
          </Button>
          <WriteBlockReason id="minima-save-block" reason={writeBlock} />
          {savedNotice ? (
            <span role="status" className="inline-flex items-center gap-1.5 text-sm font-medium">
              <Check className="size-4 text-primary" aria-hidden="true" />
              <span>Saved rev {currentRevision.rev_no}</span>
            </span>
          ) : null}
        </div>
      </LockedFields>
    </form>
  );
}
