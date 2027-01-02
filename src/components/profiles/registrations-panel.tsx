import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Edit3, Plus, Star, Trash2 } from "lucide-react";
import { useState } from "react";

import type { AircraftTypeDetail, RegistrationDetail, RegistrationList } from "@/api";
import {
  type ConfirmTarget,
  type DeleteTarget,
  isRevisionUnverified,
  isTypeUnverified,
} from "@/components/profiles/aircraft-status";
import { CruiseDialog } from "@/components/profiles/cruise-dialog";
import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { Button } from "@/components/ui/button";
import {
  explainErrorCode,
  isApiErrorStatus,
  isUnanswered,
  saveFailureMessage,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import { cruiseLabel, cruiseOptions, defaultCruiseSetting } from "@/lib/cruise-settings";
import { closeErrorToast, showSessionToast } from "@/lib/error-toast";
import { saveSettings } from "@/lib/queries";
import { useLateFailure } from "@/lib/use-dialog-request";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useWriteBlock } from "@/lib/use-write-block";

interface RegistrationsPanelProps {
  types: readonly AircraftTypeDetail[];
  registrationsData: RegistrationList | undefined;
  onReview: (target: ConfirmTarget) => void;
  onEditRegistration: (reg: RegistrationDetail) => void;
  onCreateRegistration: () => void;
  onDeleteRegistration: (target: DeleteTarget) => void;
  onDataChanged: () => void;
  // the panel stays mounted behind another tab
  isHidden?: boolean;
}

const TOAST_ID = "save:preferred";

function CruiseLine({
  registration,
  type,
}: {
  registration: RegistrationDetail;
  type: AircraftTypeDetail;
}) {
  const options = cruiseOptions(type);
  const preferred = registration.preferred_perf_options;
  const speed = type.current_revision.data.cruise_default.tas_kt;
  if (options.length === 0) {
    return <>{`Cruise: the type has no cruise tables, default speed ${speed} kt.`}</>;
  }
  if (!preferred) {
    return (
      <>
        {defaultCruiseSetting(type)
          ? "Cruise: none chosen, flights use the type's default."
          : `Cruise: none chosen, flights use the default cruise speed, ${speed} kt.`}
      </>
    );
  }
  return (
    <>
      {`Cruise: ${preferred.options
        .map(
          (key) => `${cruiseLabel(key, options)}${key === preferred.default ? " (default)" : ""}`,
        )
        .join(", ")}`}
    </>
  );
}

function latePreferredMessage(error: unknown, registration: string): string {
  if (isUnanswered(error)) {
    return `The preferred aircraft may have been changed. Check ${isolate(registration)} in Profiles.`;
  }
  const failure = `Could not change the preferred aircraft (${isolate(registration)})`;
  return isApiErrorStatus(error, 401)
    ? `${failure}, as your session expired. Sign in again and change it again.`
    : `${failure}. ${explainErrorCode(error) ?? "Try it again in Profiles."}`;
}

export function RegistrationsPanel({
  types,
  registrationsData,
  onReview,
  onEditRegistration,
  onCreateRegistration,
  onDeleteRegistration,
  onDataChanged,
  isHidden = false,
}: RegistrationsPanelProps) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [cruiseTarget, setCruiseTarget] = useState<RegistrationDetail | null>(null);

  const queryClient = useQueryClient();
  const isBlocked = useWriteBlock("save") !== null;
  const reportLateFailure = useLateFailure(isHidden);
  const preferredMutation = useSessionMutation<unknown, RegistrationDetail>({
    mutationFn: (reg) =>
      saveSettings({ preferred_registration_id: reg.is_preferred ? null : reg.id }, queryClient),
    onSuccess: (_data, reg) => {
      setActionError(null);
      onDataChanged();
      showSessionToast(
        reg.is_preferred
          ? `Cleared preferred aircraft (${isolate(reg.registration)})`
          : `${isolate(reg.registration)} set as preferred aircraft`,
      );
    },
    onMutate: () => closeErrorToast(TOAST_ID),
    onError: (err, reg) => {
      if (isUnanswered(err) || explainErrorCode(err)) {
        onDataChanged();
      }
      reportLateFailure(TOAST_ID, err, () => latePreferredMessage(err, reg.registration));
      setActionError(
        saveFailureMessage(
          err,
          `Could not change the preferred aircraft (${isolate(reg.registration)}).`,
        ),
      );
    },
  });

  const registrations = registrationsData?.items ?? [];
  const typeById = new Map(types.map((item) => [item.id, item]));

  return (
    <section aria-label="Aircraft registrations" className="flex flex-col gap-3">
      {actionError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 wrap-anywhere">{actionError}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold tracking-tight">Registrations</h2>
          <p className="text-sm text-muted-foreground">
            Star an active aircraft to pre-fill Quick Check and New Route.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={isBlocked || types.length === 0}
          onClick={onCreateRegistration}
          className="min-h-11 gap-1.5"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>Add registration</span>
        </Button>
      </div>

      {registrationsData?.preferred_inactive ? (
        <p
          role="status"
          className="rounded-xl border border-dashed border-info-border bg-info-bg px-4 py-2.5 text-xs text-foreground"
        >
          Your previously preferred registration is inactive; pickers currently fall back to the
          most recently used active aircraft.
        </p>
      ) : null}

      {registrations.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground shadow-card">
          No aircraft registrations yet. Import a registration YAML or add one after creating an
          aircraft type.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {registrations.map((reg) => {
            const matchedType = typeById.get(reg.type_id);
            const regOwnUnverified = isRevisionUnverified(reg.current_revision.status);
            const typeOwnUnverified = isTypeUnverified(matchedType);
            const isUnverified = regOwnUnverified || typeOwnUnverified;
            const isSaving =
              preferredMutation.isPending && preferredMutation.variables?.id === reg.id;
            const wb = reg.current_revision.data.weight_and_balance;
            const emptyMass =
              typeof wb?.empty_mass_kg === "number" && Number.isFinite(wb.empty_mass_kg)
                ? wb.empty_mass_kg
                : null;
            const fuelFactor =
              typeof reg.current_revision.data.fuel_flow_factor_pct === "number" &&
              Number.isFinite(reg.current_revision.data.fuel_flow_factor_pct)
                ? reg.current_revision.data.fuel_flow_factor_pct
                : null;

            return (
              <li
                key={reg.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        dir="auto"
                        className="min-w-0 font-mono text-base font-bold wrap-anywhere"
                      >
                        {reg.registration}
                      </span>
                      <span
                        dir="auto"
                        className="min-w-0 rounded-full border border-border bg-surface-subtle px-2 py-0.5 font-mono text-xs font-semibold wrap-anywhere"
                      >
                        {reg.type_code}
                      </span>
                      <span className="rounded-full border border-border px-2 py-0.5 text-xs font-semibold">
                        {reg.active ? "Active" : "Inactive"}
                      </span>
                      <span
                        className={
                          isUnverified
                            ? "rounded-full border border-dashed border-muted-foreground bg-surface-subtle px-2 py-0.5 text-xs font-semibold"
                            : "rounded-full border border-primary/40 bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground"
                        }
                      >
                        {isUnverified ? "Unverified" : "Confirmed"}
                      </span>
                      {reg.is_preferred ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-star/40 bg-surface-subtle px-2 py-0.5 text-xs font-semibold text-foreground">
                          <Star className="size-3 fill-star text-star" aria-hidden="true" />
                          <span>Preferred</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs wrap-anywhere text-muted-foreground">
                      <bdi>{reg.type_name}</bdi> · rev {reg.current_revision.rev_no}
                      {emptyMass !== null ? ` · empty ${emptyMass} kg` : ""}
                      {fuelFactor !== null
                        ? ` · fuel factor ${fuelFactor > 0 ? "+" : ""}${fuelFactor}%`
                        : ""}
                    </p>
                    {matchedType ? (
                      <p className="text-xs wrap-anywhere">
                        <CruiseLine registration={reg} type={matchedType} />
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant={reg.is_preferred ? "secondary" : "outline"}
                      disabled={
                        isBlocked ||
                        (!reg.active && !reg.is_preferred) ||
                        preferredMutation.isPending
                      }
                      aria-pressed={reg.is_preferred}
                      // while saving, the visible text names the button
                      aria-label={
                        isSaving
                          ? undefined
                          : reg.is_preferred
                            ? `Remove ${reg.registration} as preferred aircraft`
                            : `Set ${reg.registration} as preferred aircraft`
                      }
                      // disabled by its own request, it keeps the focus
                      focusableWhenDisabled={isSaving}
                      onClick={() => preferredMutation.mutate(reg)}
                      className="min-h-11 gap-1.5 px-3 aria-disabled:opacity-50"
                    >
                      <Star
                        className={
                          reg.is_preferred
                            ? "size-4 fill-star text-star"
                            : "size-4 text-muted-foreground"
                        }
                        aria-hidden="true"
                      />
                      <span>{isSaving ? "Saving..." : reg.is_preferred ? "Starred" : "Star"}</span>
                    </Button>

                    {cruiseOptions(matchedType).length > 0 ? (
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Cruise settings of ${reg.registration}`}
                        disabled={isBlocked}
                        onClick={() => setCruiseTarget(reg)}
                        className="min-h-11 px-3"
                      >
                        Cruise
                      </Button>
                    ) : null}

                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`Edit ${reg.registration}`}
                      disabled={isBlocked}
                      onClick={() => onEditRegistration(reg)}
                      className="min-h-11 gap-1.5 px-3"
                    >
                      <Edit3 className="size-4" aria-hidden="true" />
                      <span>Edit</span>
                    </Button>

                    <Button
                      type="button"
                      variant="destructive"
                      aria-label={`Delete ${reg.registration}`}
                      disabled={isBlocked}
                      onClick={() => onDeleteRegistration({ kind: "registration", item: reg })}
                      className="min-h-11 min-w-11 px-3"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      <span className="sr-only">Delete</span>
                    </Button>
                  </div>
                </div>

                {regOwnUnverified ? (
                  <UnverifiedBanner
                    registration={reg.registration}
                    onReview={() => onReview({ kind: "registration", item: reg })}
                    reviewLabel="Review"
                    isReviewDisabled={isBlocked}
                  />
                ) : typeOwnUnverified ? (
                  <UnverifiedBanner
                    registration={
                      <>
                        <bdi>{reg.registration}</bdi> (
                        <bdi>{matchedType?.code ?? reg.type_code}</bdi>)
                      </>
                    }
                    onReview={
                      matchedType ? () => onReview({ kind: "type", item: matchedType }) : undefined
                    }
                    reviewLabel="Review type"
                    isReviewDisabled={isBlocked}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <CruiseDialog
        registration={cruiseTarget}
        types={types}
        onClose={() => setCruiseTarget(null)}
        onReload={onDataChanged}
      />
    </section>
  );
}
