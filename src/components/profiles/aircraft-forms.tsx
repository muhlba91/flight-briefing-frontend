import { Info, RefreshCw } from "lucide-react";
import { type FormEvent, useState } from "react";

import {
  type AircraftTypeData,
  type AircraftTypeDetail,
  type AircraftTypeUpdate,
  type AircraftTypeUpsert,
  createAircraftType,
  createRegistration,
  type RegistrationData,
  type RegistrationDetail,
  type RegistrationUpdate,
  type RegistrationUpsert,
  updateAircraftType,
  updateRegistration,
} from "@/api";
import { LockedFields } from "@/components/locked-fields";
import { MessageList } from "@/components/profiles/plausibility-messages";
import { WRAPPING_ITEM, WRAPPING_TRIGGER } from "@/components/route/route-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogError,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WriteBlockReason } from "@/components/write-block-reason";
import {
  explainErrorCode,
  extractValidationMessages,
  isApiErrorCode,
  isApiErrorStatus,
  isGone,
  isUnanswered,
  noLongerExists,
  rejectionReason,
  saveFailureMessage,
  sessionExpiredFailure,
  unwrapApiResult,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import { closeErrorToast } from "@/lib/error-toast";
import { parseFiniteNumber } from "@/lib/numbers";
import { useLateFailure, useReportPending } from "@/lib/use-dialog-request";
import { useRefusedField } from "@/lib/use-refused-field";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useWriteBlock } from "@/lib/use-write-block";

function numberToInputString(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

export function isValidIsoCalendarDate(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function hasStoredValue(record: Record<string, unknown> | undefined, key: string): boolean {
  if (!record || !Object.hasOwn(record, key)) {
    return false;
  }
  const value = record[key];
  return value !== undefined && value !== null;
}

function dropCompanionKeys(
  sectionName: string,
  existingSection: Record<string, unknown> | undefined,
  nextSection: Record<string, unknown>,
  keys: readonly string[],
  dropped: string[],
): void {
  for (const key of keys) {
    if (hasStoredValue(existingSection, key)) {
      dropped.push(`${sectionName}.${key}`);
    }
    delete nextSection[key];
  }
}

export function reconcileAircraftTypeCompanions(
  existingData: AircraftTypeData | undefined,
  nextData: AircraftTypeData,
): { data: AircraftTypeData; dropped: string[] } {
  if (!existingData) {
    return { data: nextData, dropped: [] };
  }

  const dropped: string[] = [];
  const limitations: Record<string, unknown> = { ...nextData.limitations };
  const fuel: Record<string, unknown> = { ...nextData.fuel };
  const cruiseDefault: Record<string, unknown> = { ...nextData.cruise_default };

  const existingLimits = existingData.limitations as Record<string, unknown> | undefined;
  const existingFuel = existingData.fuel as Record<string, unknown> | undefined;
  const existingCruise = existingData.cruise_default as Record<string, unknown> | undefined;

  if (!Object.is(existingData.limitations?.mtow_kg, nextData.limitations.mtow_kg)) {
    dropCompanionKeys(
      "limitations",
      existingLimits,
      limitations,
      ["mtow_native_lb", "mtow_native_kg"],
      dropped,
    );
  }
  if (!Object.is(existingData.limitations?.max_ramp_kg, nextData.limitations.max_ramp_kg)) {
    dropCompanionKeys("limitations", existingLimits, limitations, ["max_ramp_native_lb"], dropped);
  }
  if (!Object.is(existingData.limitations?.max_baggage_kg, nextData.limitations.max_baggage_kg)) {
    dropCompanionKeys(
      "limitations",
      existingLimits,
      limitations,
      ["max_baggage_native_lb"],
      dropped,
    );
  }

  if (!Object.is(existingData.fuel?.total_l, nextData.fuel.total_l)) {
    dropCompanionKeys(
      "fuel",
      existingFuel,
      fuel,
      ["total_native_gal", "total_per_tank_l"],
      dropped,
    );
  }
  if (!Object.is(existingData.fuel?.usable_l, nextData.fuel.usable_l)) {
    dropCompanionKeys(
      "fuel",
      existingFuel,
      fuel,
      ["usable_native_gal", "usable_per_tank_l"],
      dropped,
    );
  }
  if (!Object.is(existingData.fuel?.unusable_l, nextData.fuel.unusable_l)) {
    dropCompanionKeys(
      "fuel",
      existingFuel,
      fuel,
      ["unusable_native_gal", "unusable_per_tank_l"],
      dropped,
    );
  }
  if (!Object.is(existingData.fuel?.taxi_fuel_l, nextData.fuel.taxi_fuel_l)) {
    dropCompanionKeys("fuel", existingFuel, fuel, ["taxi_fuel_native_lb"], dropped);
  }

  if (
    !Object.is(existingData.cruise_default?.fuel_flow_l_h, nextData.cruise_default.fuel_flow_l_h)
  ) {
    dropCompanionKeys("cruise_default", existingCruise, cruiseDefault, ["fuel_flow_gph"], dropped);
  }

  return {
    data: {
      ...nextData,
      limitations: limitations as AircraftTypeData["limitations"],
      fuel: fuel as AircraftTypeData["fuel"],
      cruise_default: cruiseDefault as AircraftTypeData["cruise_default"],
    },
    dropped,
  };
}

interface CompanionNoticeProps {
  dropped: readonly string[];
}

function CompanionFieldsNotice({ dropped }: CompanionNoticeProps) {
  if (dropped.length === 0) {
    return null;
  }

  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-lg border border-info-border/60 bg-info-bg px-3 py-2 text-xs text-foreground"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
      <p>
        Saving will remove stale companion fields because their base values changed:{" "}
        <span className="font-mono font-semibold">{dropped.join(", ")}</span>.
      </p>
    </div>
  );
}

interface AircraftTypeDialogProps {
  open: boolean;
  editing: AircraftTypeDetail | null;
  onClose: () => void;
  onSaved: (saved: AircraftTypeDetail) => void;
  onReload: () => void;
}

// for a failure which comes when the page is gone, with its dialog
function lateSaveFailureMessage(error: unknown, name: string, isNew: boolean): string {
  const subject = isolate(name);
  if (isUnanswered(error)) {
    return `${subject} may have been saved. Check your aircraft before you try again.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return sessionExpiredFailure(subject, "saved", "save");
  }
  const rejected = rejectionReason(error);
  if (rejected) {
    return `${subject} was not saved. ${rejected} Correct it and save again.`;
  }
  if (isApiErrorCode(error, "stale_revision")) {
    return `${subject} was updated elsewhere, so your changes were not saved. Edit it again, check your values and save them.`;
  }
  if (
    isApiErrorCode(error, "duplicate_aircraft_type_code") ||
    isApiErrorCode(error, "duplicate_registration")
  ) {
    return `${subject} was not saved, as another aircraft already uses that name. Use another one.`;
  }
  const reason = explainErrorCode(error);
  if (reason) {
    return `${subject} was not saved. ${reason}`;
  }
  if (!isNew && isGone(error)) {
    return noLongerExists(subject, "your changes were not saved");
  }
  return `Could not save ${subject}. ${isNew ? "Add" : "Edit"} it again.`;
}

// the ids of the fields which the server names
const TYPE_FIELD_IDS = {
  code: "type-code",
  name: "type-name",
  "limitations.max_demonstrated_crosswind_kt": "type-xwind",
  "limitations.mtow_kg": "type-mtow",
  fuel: "type-total-fuel",
  "fuel.total_l": "type-total-fuel",
  "fuel.usable_l": "type-usable-fuel",
  "fuel.unusable_l": "type-unusable-fuel",
  "cruise_default.tas_kt": "type-cruise-tas",
  "cruise_default.fuel_flow_l_h": "type-cruise-flow",
};

function AircraftTypeEditorForm({
  editing,
  onClose,
  onSaved,
  onReload,
  onPendingChange,
}: {
  editing: AircraftTypeDetail | null;
  onClose: () => void;
  onSaved: (saved: AircraftTypeDetail) => void;
  onReload: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [initialData] = useState(() => editing?.current_revision.data);
  const [baseRevNo] = useState<number | null>(() => editing?.current_revision.rev_no ?? null);

  const [code, setCode] = useState(editing?.code ?? "");
  const [name, setName] = useState(editing?.name ?? "");
  const [maxCrosswind, setMaxCrosswind] = useState(
    numberToInputString(initialData?.limitations?.max_demonstrated_crosswind_kt),
  );
  const [mtow, setMtow] = useState(numberToInputString(initialData?.limitations?.mtow_kg));
  const [totalFuel, setTotalFuel] = useState(numberToInputString(initialData?.fuel?.total_l));
  const [unusableFuel, setUnusableFuel] = useState(
    numberToInputString(initialData?.fuel?.unusable_l),
  );
  const [usableFuel, setUsableFuel] = useState(numberToInputString(initialData?.fuel?.usable_l));
  const [cruiseTas, setCruiseTas] = useState(
    numberToInputString(initialData?.cruise_default?.tas_kt),
  );
  const [cruiseFlow, setCruiseFlow] = useState(
    numberToInputString(initialData?.cruise_default?.fuel_flow_l_h),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);
  const [showReloadLatest, setShowReloadLatest] = useState(false);
  const [isRemoved, setIsRemoved] = useState(false);

  // an older revision stays refused, whatever is edited
  const clearConflict = () => {
    if (isConflict && !showReloadLatest) {
      setIsConflict(false);
    }
  };

  const reportLateFailure = useLateFailure();
  const toastId = `save-type:${editing?.id ?? "new"}`;
  const writeBlock = useWriteBlock("save");
  const mutation = useSessionMutation<AircraftTypeDetail, AircraftTypeUpsert | AircraftTypeUpdate>({
    changesBriefings: true,
    mutationFn: async (body) => {
      if (editing && "base_rev_no" in body) {
        return unwrapApiResult(await updateAircraftType({ path: { id: editing.id }, body }));
      }
      return unwrapApiResult(await createAircraftType({ body }));
    },
    onSuccess: (saved) => {
      setFormError(null);
      setIsConflict(false);
      setShowReloadLatest(false);
      onSaved(saved);
      onClose();
    },
    onMutate: () => closeErrorToast(toastId),
    onError: (error, body) => {
      const name = editing?.code ?? body.code;
      const gone = Boolean(editing) && isGone(error);
      if (gone || isUnanswered(error)) {
        onReload();
      }
      if (reportLateFailure(toastId, error, () => lateSaveFailureMessage(error, name, !editing))) {
        return;
      }
      setIsRemoved(gone);
      if (gone) {
        setFormError(noLongerExists(isolate(name), "your changes were not saved"));
        return;
      }
      const isStale = isApiErrorCode(error, "stale_revision");
      setIsConflict(isApiErrorStatus(error, 409));
      setShowReloadLatest(isStale);
      setFormError(
        isStale
          ? "Could not save: this aircraft type was updated elsewhere. Reload the latest revision before saving again."
          : isApiErrorCode(error, "duplicate_aircraft_type_code")
            ? "Could not save: another aircraft type already uses this code. Change the code to save."
            : saveFailureMessage(error, "Could not save aircraft type."),
      );
    },
  });

  const previewTypeCompanions = (() => {
    if (!initialData) {
      return { dropped: [] as string[] };
    }
    const mtowVal = parseFiniteNumber(mtow) ?? initialData.limitations.mtow_kg;
    const totalVal = parseFiniteNumber(totalFuel) ?? initialData.fuel.total_l;
    const usableVal = parseFiniteNumber(usableFuel) ?? initialData.fuel.usable_l;
    const unusableVal = parseFiniteNumber(unusableFuel) ?? initialData.fuel.unusable_l;
    const flowVal = parseFiniteNumber(cruiseFlow) ?? initialData.cruise_default.fuel_flow_l_h;
    const previewData: AircraftTypeData = {
      ...initialData,
      limitations: { ...initialData.limitations, mtow_kg: mtowVal },
      fuel: {
        ...initialData.fuel,
        total_l: totalVal,
        usable_l: usableVal,
        unusable_l: unusableVal,
      },
      cruise_default: { ...initialData.cruise_default, fuel_flow_l_h: flowVal },
    };
    return reconcileAircraftTypeCompanions(initialData, previewData);
  })();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const xwind = parseFiniteNumber(maxCrosswind);
    const mtowVal = parseFiniteNumber(mtow);
    const totalVal = parseFiniteNumber(totalFuel);
    const unusableVal = parseFiniteNumber(unusableFuel);
    const usableVal = parseFiniteNumber(usableFuel);
    const tasVal = parseFiniteNumber(cruiseTas);
    const flowVal = parseFiniteNumber(cruiseFlow);

    if (
      !code.trim() ||
      !name.trim() ||
      xwind === null ||
      mtowVal === null ||
      totalVal === null ||
      unusableVal === null ||
      usableVal === null ||
      tasVal === null ||
      flowVal === null
    ) {
      setIsConflict(false);
      setShowReloadLatest(false);
      setFormError("Fill in code, name, and valid numeric limitations, fuel, and cruise values.");
      return;
    }

    const normalizedCode = code.trim().toUpperCase();
    const normalizedName = name.trim();
    const existingData = initialData;

    const rawData: AircraftTypeData = {
      ...(existingData ?? {}),
      identity: {
        ...(existingData?.identity ?? {}),
        code: normalizedCode,
        name: normalizedName,
      },
      limitations: {
        ...(existingData?.limitations ?? {}),
        max_demonstrated_crosswind_kt: xwind,
        mtow_kg: mtowVal,
      },
      fuel: {
        ...(existingData?.fuel ?? {}),
        total_l: totalVal,
        unusable_l: unusableVal,
        usable_l: usableVal,
      },
      cruise_default: {
        ...(existingData?.cruise_default ?? {}),
        tas_kt: tasVal,
        fuel_flow_l_h: flowVal,
      },
    };
    const { data } = reconcileAircraftTypeCompanions(existingData, rawData);

    if (editing) {
      mutation.mutate({
        base_rev_no: baseRevNo ?? editing.current_revision.rev_no,
        code: normalizedCode,
        name: normalizedName,
        data,
      });
    } else {
      mutation.mutate({
        code: normalizedCode,
        name: normalizedName,
        data,
      });
    }
  };

  useReportPending(mutation.isPending, onPendingChange);
  useRefusedField(extractValidationMessages(mutation.error), TYPE_FIELD_IDS);

  return (
    <form onSubmit={handleSubmit} noValidate className="contents">
      <LockedFields isLocked={mutation.isPending}>
        <DialogBody className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="type-code">Type code</FieldLabel>
              <Input
                id="type-code"
                value={code}
                onChange={(e) => {
                  clearConflict();
                  setCode(e.target.value.toUpperCase());
                }}
                placeholder="e.g. PA-28-TST"
                className="min-h-11 font-mono uppercase"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="type-name">Display name</FieldLabel>
              <Input
                id="type-name"
                value={name}
                onChange={(e) => {
                  clearConflict();
                  setName(e.target.value);
                }}
                placeholder="e.g. PA-28 Test Trainer"
                className="min-h-11"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="type-xwind">Max crosswind (kt)</FieldLabel>
              <Input
                id="type-xwind"
                type="number"
                min={1}
                step={1}
                value={maxCrosswind}
                onChange={(e) => {
                  clearConflict();
                  setMaxCrosswind(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="type-mtow">MTOW (kg)</FieldLabel>
              <Input
                id="type-mtow"
                type="number"
                min={1}
                step={1}
                value={mtow}
                onChange={(e) => {
                  clearConflict();
                  setMtow(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="type-total-fuel">Total fuel (l)</FieldLabel>
              <Input
                id="type-total-fuel"
                type="number"
                min={1}
                step={0.5}
                value={totalFuel}
                onChange={(e) => {
                  clearConflict();
                  setTotalFuel(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="type-usable-fuel">Usable fuel (l)</FieldLabel>
              <Input
                id="type-usable-fuel"
                type="number"
                min={1}
                step={0.5}
                value={usableFuel}
                onChange={(e) => {
                  clearConflict();
                  setUsableFuel(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="type-unusable-fuel">Unusable fuel (l)</FieldLabel>
              <Input
                id="type-unusable-fuel"
                type="number"
                min={0}
                step={0.5}
                value={unusableFuel}
                onChange={(e) => {
                  clearConflict();
                  setUnusableFuel(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="type-cruise-tas">Cruise TAS (kt)</FieldLabel>
              <Input
                id="type-cruise-tas"
                type="number"
                min={1}
                step={1}
                value={cruiseTas}
                onChange={(e) => {
                  clearConflict();
                  setCruiseTas(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="type-cruise-flow">Cruise fuel flow (l/h)</FieldLabel>
              <Input
                id="type-cruise-flow"
                type="number"
                min={1}
                step={0.5}
                value={cruiseFlow}
                onChange={(e) => {
                  clearConflict();
                  setCruiseFlow(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>
          </div>

          <CompanionFieldsNotice dropped={previewTypeCompanions.dropped} />
        </DialogBody>
        {formError ? (
          <DialogError>
            <p className="font-semibold wrap-anywhere">{formError}</p>
            <MessageList messages={extractValidationMessages(mutation.error)} />
            {showReloadLatest ? (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={writeBlock !== null}
                  onClick={() => {
                    onReload();
                    onClose();
                  }}
                  className="min-h-11 gap-1.5"
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  <span>Reload latest</span>
                </Button>
              </div>
            ) : null}
          </DialogError>
        ) : null}

        <WriteBlockReason id="type-save-block" reason={writeBlock} inDialog />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={mutation.isPending}
            onClick={onClose}
            className="min-h-11"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            aria-describedby={writeBlock ? "type-save-block" : undefined}
            disabled={writeBlock !== null || mutation.isPending || isConflict || isRemoved}
            className="min-h-11 font-semibold"
          >
            {mutation.isPending ? "Saving..." : "Save aircraft type"}
          </Button>
        </DialogFooter>
      </LockedFields>
    </form>
  );
}

export function AircraftTypeEditorDialog({
  open,
  editing,
  onClose,
  onSaved,
  onReload,
}: AircraftTypeDialogProps) {
  const [isPending, setIsPending] = useState(false);

  return (
    <Dialog open={open} onOpenChange={(isOpen) => (!isOpen && !isPending ? onClose() : undefined)}>
      <DialogContent className="max-h-[85dvh] sm:max-w-lg" showCloseButton={!isPending}>
        <DialogHeader>
          <DialogTitle>
            {editing ? (
              <>
                Edit <bdi>{editing.code}</bdi>
              </>
            ) : (
              "Add aircraft type"
            )}
          </DialogTitle>
          <DialogDescription>
            Every saved aircraft type revision starts as unverified until confirmed against the POH.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <AircraftTypeEditorForm
            key={editing ? editing.id : "new-type"}
            editing={editing}
            onClose={onClose}
            onSaved={onSaved}
            onReload={onReload}
            onPendingChange={setIsPending}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface RegistrationDialogProps {
  open: boolean;
  editing: RegistrationDetail | null;
  types: readonly AircraftTypeDetail[];
  onClose: () => void;
  onSaved: (saved: RegistrationDetail) => void;
  onReload: () => void;
}

function reconcileRegistrationWeightAndBalance(
  existingWb: RegistrationData["weight_and_balance"] | undefined,
  massVal: number | null,
  armVal: number | null,
): {
  weightAndBalance: Record<string, unknown>;
  dropped: string[];
} {
  const nextWb: Record<string, unknown> = { ...(existingWb ?? {}) };
  if (massVal !== null) {
    nextWb.empty_mass_kg = massVal;
  }
  if (armVal !== null) {
    nextWb.empty_arm_m = armVal;
  }

  if (!existingWb) {
    return { weightAndBalance: nextWb, dropped: [] };
  }

  const existingRecord = existingWb as Record<string, unknown>;
  const massChanged = massVal !== null && !Object.is(existingWb.empty_mass_kg, massVal);
  const armChanged = armVal !== null && !Object.is(existingWb.empty_arm_m, armVal);
  const dropped: string[] = [];

  if (massChanged) {
    dropCompanionKeys(
      "weight_and_balance",
      existingRecord,
      nextWb,
      ["empty_mass_lb", "empty_mass_native_lb"],
      dropped,
    );
  }
  if (armChanged) {
    dropCompanionKeys("weight_and_balance", existingRecord, nextWb, ["empty_arm_in"], dropped);
  }
  if (massChanged || armChanged) {
    dropCompanionKeys(
      "weight_and_balance",
      existingRecord,
      nextWb,
      ["empty_arm_computed_m", "empty_arm_computed_in", "empty_moment_kg_m", "empty_moment_in_lb"],
      dropped,
    );
  }

  return { weightAndBalance: nextWb, dropped };
}

const REGISTRATION_FIELD_IDS = {
  registration: "reg-callsign",
  type_id: "reg-type",
  "weight_and_balance.empty_mass_kg": "reg-empty-mass",
  "weight_and_balance.empty_arm_m": "reg-empty-arm",
  "weight_and_balance.weighing_date": "reg-weighing-date",
  fuel_flow_factor_pct: "reg-fuel-factor",
};

function RegistrationEditorForm({
  editing,
  types,
  onClose,
  onSaved,
  onReload,
  onPendingChange,
}: {
  editing: RegistrationDetail | null;
  types: readonly AircraftTypeDetail[];
  onClose: () => void;
  onSaved: (saved: RegistrationDetail) => void;
  onReload: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [initialData] = useState(() => editing?.current_revision.data);
  const initialWb = initialData?.weight_and_balance;
  const [baseRevNo] = useState<number | null>(() => editing?.current_revision.rev_no ?? null);

  const [registration, setRegistration] = useState(editing?.registration ?? "");
  const [typeId, setTypeId] = useState(editing?.type_id ?? "");
  const [active, setActive] = useState(editing?.active ?? true);
  const [emptyMass, setEmptyMass] = useState(numberToInputString(initialWb?.empty_mass_kg));
  const [emptyArm, setEmptyArm] = useState(numberToInputString(initialWb?.empty_arm_m));
  const [fuelFlowFactor, setFuelFlowFactor] = useState(
    numberToInputString(initialData?.fuel_flow_factor_pct),
  );
  const [weighingDate, setWeighingDate] = useState(initialWb?.weighing_date ?? "");
  const [formError, setFormError] = useState<string | null>(null);
  const [fuelFactorError, setFuelFactorError] = useState<string | null>(null);
  const [weighingDateError, setWeighingDateError] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);
  const [showReloadLatest, setShowReloadLatest] = useState(false);
  const [isRemoved, setIsRemoved] = useState(false);

  // an older revision stays refused, whatever is edited
  const clearConflict = () => {
    if (isConflict && !showReloadLatest) {
      setIsConflict(false);
    }
  };

  const reportLateFailure = useLateFailure();
  const toastId = `save-registration:${editing?.id ?? "new"}`;
  const writeBlock = useWriteBlock("save");
  const mutation = useSessionMutation<RegistrationDetail, RegistrationUpsert | RegistrationUpdate>({
    changesBriefings: true,
    mutationFn: async (body) => {
      if (editing && "base_rev_no" in body) {
        return unwrapApiResult(await updateRegistration({ path: { id: editing.id }, body }));
      }
      return unwrapApiResult(await createRegistration({ body }));
    },
    onSuccess: (saved) => {
      setFormError(null);
      setIsConflict(false);
      setShowReloadLatest(false);
      onSaved(saved);
      onClose();
    },
    onMutate: () => closeErrorToast(toastId),
    onError: (error, body) => {
      const name = editing?.registration ?? body.registration;
      const gone = Boolean(editing) && isGone(error);
      if (gone || isUnanswered(error) || isApiErrorCode(error, "aircraft_type_not_found")) {
        onReload();
      }
      if (reportLateFailure(toastId, error, () => lateSaveFailureMessage(error, name, !editing))) {
        return;
      }
      setIsRemoved(gone);
      if (gone) {
        setFormError(noLongerExists(isolate(name), "your changes were not saved"));
        return;
      }
      const isStale = isApiErrorCode(error, "stale_revision");
      setIsConflict(isApiErrorStatus(error, 409));
      setShowReloadLatest(isStale);
      setFormError(
        isStale
          ? "Could not save: this registration was updated elsewhere. Reload the latest revision before saving again."
          : isApiErrorCode(error, "duplicate_registration")
            ? "Could not save: another aircraft already uses this registration. Change it to save."
            : saveFailureMessage(error, "Could not save registration."),
      );
    },
  });

  const typeOptions = types.map((type) => ({
    value: type.id,
    label: `${isolate(type.code)} (${isolate(type.name)})`,
  }));

  const parsedMassPreview = parseFiniteNumber(emptyMass);
  const parsedArmPreview = parseFiniteNumber(emptyArm);
  const previewWbCompanions = reconcileRegistrationWeightAndBalance(
    initialWb,
    parsedMassPreview,
    parsedArmPreview,
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const massVal = parseFiniteNumber(emptyMass);
    const armVal = parseFiniteNumber(emptyArm);
    const trimmedFactor = fuelFlowFactor.trim();
    const parsedFactor = trimmedFactor === "" ? undefined : parseFiniteNumber(trimmedFactor);
    const nextFuelFactorError =
      trimmedFactor !== "" &&
      (parsedFactor === undefined || parsedFactor === null || parsedFactor < 0)
        ? "Enter a valid non-negative number (e.g. 5), or leave blank."
        : null;

    const trimmedWeighingDate = weighingDate.trim();
    const nextWeighingDateError =
      trimmedWeighingDate !== "" && !isValidIsoCalendarDate(trimmedWeighingDate)
        ? "Enter a valid calendar date in YYYY-MM-DD format, or leave blank."
        : null;

    setFuelFactorError(nextFuelFactorError);
    setWeighingDateError(nextWeighingDateError);

    if (
      !registration.trim() ||
      !typeId ||
      massVal === null ||
      armVal === null ||
      nextFuelFactorError !== null ||
      nextWeighingDateError !== null
    ) {
      setIsConflict(false);
      setShowReloadLatest(false);
      setFormError(
        nextFuelFactorError ??
          nextWeighingDateError ??
          "Fill in registration, aircraft type, and valid numeric weighing fields.",
      );
      return;
    }

    const existingData = initialData;
    const existingWb = existingData?.weight_and_balance;
    const normalizedReg = registration.trim().toUpperCase();
    const { weightAndBalance: reconciledWb } = reconcileRegistrationWeightAndBalance(
      existingWb,
      massVal,
      armVal,
    );
    const weightAndBalance = reconciledWb as RegistrationData["weight_and_balance"];

    if (trimmedWeighingDate.length > 0) {
      weightAndBalance.weighing_date = trimmedWeighingDate;
    } else if (existingWb?.weighing_date !== undefined) {
      weightAndBalance.weighing_date = null;
    }

    const data: RegistrationData = {
      ...(existingData ?? {}),
      weight_and_balance: weightAndBalance,
    };
    if (parsedFactor !== undefined && parsedFactor !== null) {
      data.fuel_flow_factor_pct = parsedFactor;
    } else if (existingData?.fuel_flow_factor_pct !== undefined) {
      data.fuel_flow_factor_pct = null;
    }

    if (editing) {
      mutation.mutate({
        base_rev_no: baseRevNo ?? editing.current_revision.rev_no,
        registration: normalizedReg,
        type_id: typeId,
        active,
        data,
      });
    } else {
      mutation.mutate({
        registration: normalizedReg,
        type_id: typeId,
        active,
        data,
      });
    }
  };

  useReportPending(mutation.isPending, onPendingChange);
  useRefusedField(extractValidationMessages(mutation.error), REGISTRATION_FIELD_IDS);

  return (
    <form onSubmit={handleSubmit} noValidate className="contents">
      <LockedFields isLocked={mutation.isPending}>
        <DialogBody className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="reg-callsign">Registration</FieldLabel>
              <Input
                id="reg-callsign"
                value={registration}
                onChange={(e) => {
                  clearConflict();
                  setRegistration(e.target.value.toUpperCase());
                }}
                placeholder="e.g. OE-TST1"
                className="min-h-11 font-mono uppercase"
              />
            </Field>

            <Field className="min-w-0">
              <FieldLabel htmlFor="reg-type">Aircraft type</FieldLabel>
              <Select
                items={typeOptions}
                value={typeId}
                onValueChange={(value) => {
                  if (typeof value === "string") {
                    clearConflict();
                    setTypeId(value);
                  }
                }}
              >
                <SelectTrigger id="reg-type" className={WRAPPING_TRIGGER}>
                  <SelectValue placeholder="Select aircraft type" />
                </SelectTrigger>
                <SelectContent>
                  {typeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value} className={WRAPPING_ITEM}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="reg-empty-mass">Empty mass (kg)</FieldLabel>
              <Input
                id="reg-empty-mass"
                type="number"
                min={1}
                step={0.5}
                value={emptyMass}
                onChange={(e) => {
                  clearConflict();
                  setEmptyMass(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="reg-empty-arm">Empty arm (m)</FieldLabel>
              <Input
                id="reg-empty-arm"
                type="number"
                min={0.01}
                step={0.001}
                value={emptyArm}
                onChange={(e) => {
                  clearConflict();
                  setEmptyArm(e.target.value);
                }}
                className="min-h-11 font-mono tabular-nums"
              />
            </Field>

            <Field data-invalid={Boolean(fuelFactorError)}>
              <FieldLabel htmlFor="reg-fuel-factor">Fuel-flow factor (%, optional)</FieldLabel>
              <Input
                id="reg-fuel-factor"
                type="text"
                inputMode="decimal"
                aria-invalid={Boolean(fuelFactorError)}
                value={fuelFlowFactor}
                onChange={(e) => {
                  clearConflict();
                  setFuelFactorError(null);
                  setFuelFlowFactor(e.target.value);
                }}
                placeholder="e.g. 5"
                className="min-h-11 font-mono tabular-nums"
              />
              {fuelFactorError ? <FieldError>{fuelFactorError}</FieldError> : null}
            </Field>

            <Field data-invalid={Boolean(weighingDateError)}>
              <FieldLabel htmlFor="reg-weighing-date">
                Weighing date (YYYY-MM-DD, optional)
              </FieldLabel>
              <Input
                id="reg-weighing-date"
                type="text"
                aria-invalid={Boolean(weighingDateError)}
                value={weighingDate}
                onChange={(e) => {
                  clearConflict();
                  setWeighingDateError(null);
                  setWeighingDate(e.target.value);
                }}
                placeholder="YYYY-MM-DD"
                className="min-h-11 font-mono"
              />
              {weighingDateError ? <FieldError>{weighingDateError}</FieldError> : null}
            </Field>
          </div>

          <CompanionFieldsNotice dropped={previewWbCompanions.dropped} />

          <Field orientation="horizontal">
            <input
              id="reg-active"
              type="checkbox"
              checked={active}
              onChange={(e) => {
                clearConflict();
                setActive(e.target.checked);
              }}
              className="size-5 rounded border border-input accent-primary"
            />
            <FieldLabel htmlFor="reg-active" className="min-h-11 items-center">
              Active registration (available in flight pickers)
            </FieldLabel>
          </Field>
        </DialogBody>
        {formError ? (
          <DialogError>
            <p className="font-semibold wrap-anywhere">{formError}</p>
            <MessageList messages={extractValidationMessages(mutation.error)} />
            {showReloadLatest ? (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={writeBlock !== null}
                  onClick={() => {
                    onReload();
                    onClose();
                  }}
                  className="min-h-11 gap-1.5"
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  <span>Reload latest</span>
                </Button>
              </div>
            ) : null}
          </DialogError>
        ) : null}

        <WriteBlockReason id="registration-save-block" reason={writeBlock} inDialog />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={mutation.isPending}
            onClick={onClose}
            className="min-h-11"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            aria-describedby={writeBlock ? "registration-save-block" : undefined}
            disabled={
              writeBlock !== null ||
              mutation.isPending ||
              types.length === 0 ||
              isConflict ||
              isRemoved
            }
            className="min-h-11 font-semibold"
          >
            {mutation.isPending ? "Saving..." : "Save registration"}
          </Button>
        </DialogFooter>
      </LockedFields>
    </form>
  );
}

export function RegistrationEditorDialog({
  open,
  editing,
  types,
  onClose,
  onSaved,
  onReload,
}: RegistrationDialogProps) {
  const [isPending, setIsPending] = useState(false);

  return (
    <Dialog open={open} onOpenChange={(isOpen) => (!isOpen && !isPending ? onClose() : undefined)}>
      <DialogContent className="max-h-[85dvh] sm:max-w-lg" showCloseButton={!isPending}>
        <DialogHeader>
          <DialogTitle>
            {editing ? (
              <>
                Edit <bdi>{editing.registration}</bdi>
              </>
            ) : (
              "Add aircraft registration"
            )}
          </DialogTitle>
          <DialogDescription>
            Every saved registration revision starts as unverified until confirmed against the
            weighing report.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <RegistrationEditorForm
            key={editing ? editing.id : "new-reg"}
            editing={editing}
            types={types}
            onClose={onClose}
            onSaved={onSaved}
            onReload={onReload}
            onPendingChange={setIsPending}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
