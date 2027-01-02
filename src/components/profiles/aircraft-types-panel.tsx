import { Edit3, Plus, Trash2 } from "lucide-react";

import type { AircraftTypeDetail } from "@/api";
import {
  type ConfirmTarget,
  type DeleteTarget,
  isRevisionUnverified,
} from "@/components/profiles/aircraft-status";
import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { Button } from "@/components/ui/button";
import { useWriteBlock } from "@/lib/use-write-block";

interface AircraftTypesPanelProps {
  types: readonly AircraftTypeDetail[];
  onReview: (target: ConfirmTarget) => void;
  onEditType: (type: AircraftTypeDetail) => void;
  onCreateType: () => void;
  onDeleteType: (target: DeleteTarget) => void;
}

export function AircraftTypesPanel({
  types,
  onReview,
  onEditType,
  onCreateType,
  onDeleteType,
}: AircraftTypesPanelProps) {
  const isBlocked = useWriteBlock("save") !== null;
  return (
    <section aria-label="Aircraft types" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold tracking-tight">Aircraft Types</h2>
          <p className="text-sm text-muted-foreground">
            POH limitations, fuel capacity, and default cruise figures.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={isBlocked}
          onClick={onCreateType}
          className="min-h-11 gap-1.5"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>Add aircraft type</span>
        </Button>
      </div>

      {types.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground shadow-card">
          No aircraft types configured yet. Import a YAML profile or add one manually.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {types.map((type) => {
            const isUnverified = isRevisionUnverified(type.current_revision.status);
            const limits = type.current_revision.data.limitations;
            const cruise = type.current_revision.data.cruise_default;
            const xwind =
              typeof limits?.max_demonstrated_crosswind_kt === "number" &&
              Number.isFinite(limits.max_demonstrated_crosswind_kt)
                ? limits.max_demonstrated_crosswind_kt
                : null;
            const mtow =
              typeof limits?.mtow_kg === "number" && Number.isFinite(limits.mtow_kg)
                ? limits.mtow_kg
                : null;
            const tas =
              typeof cruise?.tas_kt === "number" && Number.isFinite(cruise.tas_kt)
                ? cruise.tas_kt
                : null;

            return (
              <li
                key={type.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        dir="auto"
                        className="min-w-0 font-mono text-base font-bold wrap-anywhere"
                      >
                        {type.code}
                      </span>
                      <span dir="auto" className="min-w-0 text-sm font-semibold wrap-anywhere">
                        {type.name}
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
                    </div>
                    <p className="font-mono text-xs text-muted-foreground tabular-nums">
                      rev {type.current_revision.rev_no}
                      {xwind !== null ? ` · max XW ${xwind} kt` : ""}
                      {mtow !== null ? ` · MTOW ${mtow} kg` : ""}
                      {tas !== null ? ` · cruise ${tas} kt TAS` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`Edit ${type.code}`}
                      disabled={isBlocked}
                      onClick={() => onEditType(type)}
                      className="min-h-11 gap-1.5 px-3"
                    >
                      <Edit3 className="size-4" aria-hidden="true" />
                      <span>Edit</span>
                    </Button>

                    <Button
                      type="button"
                      variant="destructive"
                      aria-label={`Delete ${type.code}`}
                      disabled={isBlocked}
                      onClick={() => onDeleteType({ kind: "type", item: type })}
                      className="min-h-11 min-w-11 px-3"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      <span className="sr-only">Delete</span>
                    </Button>
                  </div>
                </div>

                {isUnverified ? (
                  <UnverifiedBanner
                    registration={type.code}
                    onReview={() => onReview({ kind: "type", item: type })}
                    reviewLabel="Review"
                    isReviewDisabled={isBlocked}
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
