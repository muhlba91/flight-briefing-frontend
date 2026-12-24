import { AlertCircle, Edit3, Plus, Star, Trash2 } from "lucide-react";
import { useState } from "react";

import {
  type AircraftTypeDetail,
  patchSettings,
  type RegistrationDetail,
  type RegistrationList,
} from "@/api";
import {
  type ConfirmTarget,
  type DeleteTarget,
  isRevisionUnverified,
  isTypeUnverified,
} from "@/components/profiles/aircraft-status";
import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { extractErrorMessage, unwrapApiResult } from "@/lib/api-client";
import { useSessionMutation } from "@/lib/use-session-mutation";

export interface RegistrationsPanelProps {
  types: readonly AircraftTypeDetail[];
  registrationsData: RegistrationList | undefined;
  onReview: (target: ConfirmTarget) => void;
  onEditRegistration: (reg: RegistrationDetail) => void;
  onCreateRegistration: () => void;
  onDeleteRegistration: (target: DeleteTarget) => void;
  onDataChanged: () => void;
}

export function RegistrationsPanel({
  types,
  registrationsData,
  onReview,
  onEditRegistration,
  onCreateRegistration,
  onDeleteRegistration,
  onDataChanged,
}: RegistrationsPanelProps) {
  const [actionError, setActionError] = useState<string | null>(null);

  const preferredMutation = useSessionMutation<unknown, RegistrationDetail>({
    mutationFn: async (reg) =>
      unwrapApiResult(
        await patchSettings({
          body: reg.is_preferred
            ? { clear_preferred_registration: true }
            : { preferred_registration_id: reg.id },
        }),
      ),
    onSuccess: (_data, reg) => {
      setActionError(null);
      onDataChanged();
      toast.add({
        title: reg.is_preferred
          ? `Cleared preferred aircraft (${reg.registration})`
          : `${reg.registration} set as preferred aircraft`,
      });
    },
    onError: (err) => {
      setActionError(extractErrorMessage(err, "Could not update preferred aircraft."));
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
          <span>{actionError}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold tracking-tight">Registrations</h2>
          <p className="text-sm text-muted-foreground">
            Star an active aircraft to pre-fill Quick Check and New Flight.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={types.length === 0}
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
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold">{reg.registration}</span>
                      <span className="rounded-full border border-border bg-surface-subtle px-2 py-0.5 font-mono text-xs font-semibold">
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
                    <p className="text-xs text-muted-foreground">
                      {reg.type_name} · rev {reg.current_revision.rev_no}
                      {emptyMass !== null ? ` · empty ${emptyMass} kg` : ""}
                      {fuelFactor !== null
                        ? ` · fuel factor ${fuelFactor > 0 ? "+" : ""}${fuelFactor}%`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant={reg.is_preferred ? "secondary" : "outline"}
                      disabled={(!reg.active && !reg.is_preferred) || preferredMutation.isPending}
                      aria-pressed={reg.is_preferred}
                      aria-label={
                        reg.is_preferred
                          ? `Remove ${reg.registration} as preferred aircraft`
                          : `Set ${reg.registration} as preferred aircraft`
                      }
                      onClick={() => preferredMutation.mutate(reg)}
                      className="min-h-11 gap-1.5 px-3"
                    >
                      <Star
                        className={
                          reg.is_preferred
                            ? "size-4 fill-star text-star"
                            : "size-4 text-muted-foreground"
                        }
                        aria-hidden="true"
                      />
                      <span>{reg.is_preferred ? "Starred" : "Star"}</span>
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`Edit ${reg.registration}`}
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
                  />
                ) : typeOwnUnverified ? (
                  <UnverifiedBanner
                    registration={`${reg.registration} (${matchedType?.code ?? reg.type_code})`}
                    onReview={
                      matchedType ? () => onReview({ kind: "type", item: matchedType }) : undefined
                    }
                    reviewLabel="Review type"
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
