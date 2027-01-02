import { cn } from "cn";
import { CheckCircle2, Info, RefreshCw } from "lucide-react";
import { type ReactNode, useState } from "react";

import {
  type AircraftTypeDetail,
  confirmAircraftTypeRevision,
  confirmRegistrationRevision,
  type RegistrationDetail,
  type RevisionDiffItem,
} from "@/api";
import type { ConfirmTarget } from "@/components/profiles/aircraft-status";
import {
  type ConfirmationRowKind,
  computeConfirmationRows,
  formatLeafValue,
  valuesEqual,
} from "@/components/profiles/revision-diff";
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
import { WriteBlockReason } from "@/components/write-block-reason";
import {
  explainErrorCode,
  isApiErrorCode,
  isApiErrorStatus,
  isGone,
  isUnanswered,
  noLongerExists,
  saveFailureMessage,
  sessionExpiredFailure,
  unwrapApiResult,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import { closeErrorToast } from "@/lib/error-toast";
import { useLateFailure, useReportPending } from "@/lib/use-dialog-request";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useWriteBlock } from "@/lib/use-write-block";

const ROW_BADGE_LABELS: Record<ConfirmationRowKind, string> = {
  added: "Added",
  changed: "Changed",
  removed: "Removed",
  unchanged: "Unchanged",
};

const ROW_BADGE_CLASSES: Record<ConfirmationRowKind, string> = {
  added: "border-transparent bg-accent text-accent-foreground",
  changed: "border-primary/40 bg-card text-primary",
  removed: "border-dashed border-border-strong bg-muted text-muted-foreground",
  unchanged: "border-border bg-surface-subtle text-muted-foreground",
};

const AIRCRAFT_TYPE_SAFETY_PATHS: readonly string[] = [
  "identity.icao_type_designator",
  "identity.wtc",
  "limitations.max_ramp_kg",
  "limitations.max_baggage_kg",
  "fuel.taxi_fuel_l",
  "fuel.landing_allowance_l",
  "fuel.fuel_density_kg_per_l",
];

const REGISTRATION_SAFETY_PATHS: readonly string[] = [
  "weight_and_balance.empty_moment_kg_m",
  "weight_and_balance.weighing_date",
  "fuel_flow_factor_pct",
];

interface IdentityConfirmRow {
  path: string;
  kind: ConfirmationRowKind;
  previous: string;
  next: string;
}

function formatActiveValue(value: unknown): string {
  if (typeof value === "boolean") {
    return value ? "Active" : "Inactive";
  }
  return formatLeafValue(value);
}

function buildIdentityRow({
  path,
  currentValue,
  lastConfirmedValue,
  diffItem,
  hasLastConfirmed,
  formatValue = formatLeafValue,
  formatCurrentValue = formatValue,
}: {
  path: string;
  currentValue: unknown;
  lastConfirmedValue: unknown;
  diffItem: RevisionDiffItem | undefined;
  hasLastConfirmed: boolean;
  formatValue?: (value: unknown) => string;
  formatCurrentValue?: (value: unknown) => string;
}): IdentityConfirmRow {
  const nextText = formatCurrentValue(currentValue);
  if (!hasLastConfirmed) {
    return { path, kind: "added", previous: "not set", next: nextText };
  }

  if (diffItem && !valuesEqual(diffItem.old_value, diffItem.new_value)) {
    const prevRaw = diffItem.old_value;
    const nextRaw = diffItem.new_value ?? currentValue;
    const hasPrev = prevRaw !== undefined && prevRaw !== null;
    const hasNext = nextRaw !== undefined && nextRaw !== null;
    const kind: ConfirmationRowKind =
      !hasPrev && hasNext ? "added" : hasPrev && !hasNext ? "removed" : "changed";
    return {
      path,
      kind,
      previous: formatValue(prevRaw),
      next: formatCurrentValue(nextRaw),
    };
  }

  if (lastConfirmedValue !== undefined && !valuesEqual(lastConfirmedValue, currentValue)) {
    const hasPrev = lastConfirmedValue !== null;
    const hasNext = currentValue !== undefined && currentValue !== null;
    const kind: ConfirmationRowKind =
      !hasPrev && hasNext ? "added" : hasPrev && !hasNext ? "removed" : "changed";
    return {
      path,
      kind,
      previous: formatValue(lastConfirmedValue),
      next: nextText,
    };
  }

  return { path, kind: "unchanged", previous: formatValue(currentValue), next: nextText };
}

function computeIdentityRows(target: ConfirmTarget): {
  label: ReactNode;
  rows: IdentityConfirmRow[];
} {
  const diffItems = target.item.diff_from_last_confirmed ?? [];
  const findDiff = (path: string) => diffItems.find((item) => item.path === path);
  const hasLastConfirmed = Boolean(target.item.last_confirmed_revision);

  if (target.kind === "type") {
    const currentRev = target.item.current_revision;
    const lastRev = target.item.last_confirmed_revision;
    const currentCode = currentRev.code ?? target.item.code;
    const currentName = currentRev.name ?? target.item.name;

    return {
      label: (
        <>
          <bdi>{currentCode}</bdi> (<bdi>{currentName}</bdi>)
        </>
      ),
      rows: [
        buildIdentityRow({
          path: "code",
          currentValue: currentCode,
          lastConfirmedValue: lastRev?.code ?? undefined,
          diffItem: findDiff("code"),
          hasLastConfirmed,
        }),
        buildIdentityRow({
          path: "name",
          currentValue: currentName,
          lastConfirmedValue: lastRev?.name ?? undefined,
          diffItem: findDiff("name"),
          hasLastConfirmed,
        }),
      ],
    };
  }

  const currentRev = target.item.current_revision;
  const lastRev = target.item.last_confirmed_revision;
  const currentReg = currentRev.registration ?? target.item.registration;
  const currentTypeCode = currentRev.type_code ?? target.item.type_code;
  const currentActive = currentRev.active ?? target.item.active;
  const typeName =
    target.item.type_name && currentTypeCode === target.item.type_code
      ? target.item.type_name
      : null;

  return {
    label: <bdi>{currentReg}</bdi>,
    rows: [
      buildIdentityRow({
        path: "registration",
        currentValue: currentReg,
        lastConfirmedValue: lastRev?.registration ?? undefined,
        diffItem: findDiff("registration"),
        hasLastConfirmed,
      }),
      buildIdentityRow({
        path: "type_code",
        currentValue: currentTypeCode,
        lastConfirmedValue: lastRev?.type_code ?? undefined,
        diffItem: findDiff("type_code"),
        hasLastConfirmed,
        formatCurrentValue: (value) => {
          const base = formatLeafValue(value);
          return typeName && value === currentTypeCode
            ? `${isolate(base)} (${isolate(typeName)})`
            : base;
        },
      }),
      buildIdentityRow({
        path: "active",
        currentValue: currentActive,
        lastConfirmedValue: lastRev?.active ?? undefined,
        diffItem: findDiff("active"),
        hasLastConfirmed,
        formatValue: formatActiveValue,
      }),
    ],
  };
}

// for a failure which comes when the page is gone, with its dialog
function lateFailureMessage(error: unknown, name: string): string {
  const subject = isolate(name);
  if (isUnanswered(error)) {
    return `${subject} may have been confirmed. Check its status in your aircraft list.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return sessionExpiredFailure(subject, "confirmed", "confirm");
  }
  if (isGone(error)) {
    return noLongerExists(subject, "it was not confirmed");
  }
  return isApiErrorCode(error, "revision_not_confirmable")
    ? `${subject} was not confirmed, as the revision was already confirmed or replaced. Review the latest one.`
    : `Could not confirm ${subject}. ${explainErrorCode(error) ?? "Review it again to confirm it."}`;
}

function ConfirmAircraftDialogBody({
  target,
  onClose,
  onConfirmed,
  onReload,
  onPendingChange,
}: {
  target: ConfirmTarget;
  onClose: () => void;
  onConfirmed: () => void;
  onReload: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);
  const [isDeleted, setIsDeleted] = useState(false);

  const reportLateFailure = useLateFailure();
  const toastId = `confirm:${target.item.id}`;
  const writeBlock = useWriteBlock("confirm");
  const confirmMutation = useSessionMutation<
    AircraftTypeDetail | RegistrationDetail,
    ConfirmTarget
  >({
    changesBriefings: true,
    mutationFn: async (current) => {
      if (current.kind === "type") {
        return unwrapApiResult(
          await confirmAircraftTypeRevision({
            path: { id: current.item.id, rev: current.item.current_revision.rev_no },
          }),
        );
      }
      return unwrapApiResult(
        await confirmRegistrationRevision({
          path: { id: current.item.id, rev: current.item.current_revision.rev_no },
        }),
      );
    },
    onSuccess: () => {
      setConfirmError(null);
      setIsConflict(false);
      setIsDeleted(false);
      onConfirmed();
      onClose();
    },
    onMutate: () => closeErrorToast(toastId),
    onError: (error) => {
      const name = target.kind === "type" ? target.item.code : target.item.registration;
      const gone = isGone(error);
      if (gone || isUnanswered(error)) {
        onReload();
      }
      if (reportLateFailure(toastId, error, () => lateFailureMessage(error, name))) {
        return;
      }
      const conflict = isApiErrorCode(error, "revision_not_confirmable");
      setIsConflict(conflict);
      setIsDeleted(gone);
      setConfirmError(
        gone
          ? noLongerExists(isolate(name), "it was not confirmed")
          : conflict
            ? "This revision was already confirmed or replaced. Reload and review the latest revision."
            : saveFailureMessage(error, "Could not confirm revision."),
      );
    },
  });

  const currentRev = target.item.current_revision;
  const lastConfirmedRev = target.item.last_confirmed_revision ?? null;
  const { label, rows: identityRows } = computeIdentityRows(target);
  const requiredPaths =
    target.kind === "type" ? AIRCRAFT_TYPE_SAFETY_PATHS : REGISTRATION_SAFETY_PATHS;

  const rows = computeConfirmationRows(
    lastConfirmedRev?.data ?? null,
    currentRev.data,
    requiredPaths,
  );
  const changedCount =
    identityRows.filter((row) => row.kind !== "unchanged").length +
    rows.filter((row) => row.kind !== "unchanged").length;
  const matchesLastConfirmed = Boolean(lastConfirmedRev) && changedCount === 0;

  useReportPending(confirmMutation.isPending, onPendingChange);

  return (
    <DialogContent
      className="max-h-[85dvh] sm:max-w-2xl"
      showCloseButton={!confirmMutation.isPending}
    >
      <DialogHeader>
        <DialogTitle>Review & confirm {label}</DialogTitle>
        <DialogDescription>
          Revision {currentRev.rev_no} is unverified. Compare every value below against the aircraft
          POH or current weighing report before confirming.
        </DialogDescription>
        {target.kind === "type" ? (
          <p className="text-sm font-semibold text-foreground">
            Confirming means these values fit every aircraft you put on this type.
          </p>
        ) : null}
      </DialogHeader>

      <DialogBody className="flex flex-col gap-4">
        {!lastConfirmedRev ? (
          <div className="flex items-start gap-2 rounded-lg border border-info-border/60 bg-info-bg px-3 py-2 text-xs text-foreground">
            <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
            <span>
              No previously confirmed revision exists. Every value below is currently unconfirmed.
            </span>
          </div>
        ) : matchesLastConfirmed ? (
          <div className="flex items-start gap-2 rounded-lg border border-info-border/60 bg-info-bg px-3 py-2 text-xs text-foreground">
            <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
            <span>
              All values match the last confirmed revision (rev {lastConfirmedRev.rev_no}).
            </span>
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-lg border border-info-border/60 bg-info-bg px-3 py-2 text-xs text-foreground">
            <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
            <span>
              Highlighting {changedCount} change{changedCount === 1 ? "" : "s"} since last confirmed
              revision (rev {lastConfirmedRev.rev_no}).
            </span>
          </div>
        )}

        <section
          aria-label="Aircraft identity"
          className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold tracking-tight">Aircraft identity</h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              {identityRows.length} fields
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border-strong text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                  <th scope="col" className="py-2 pr-3">
                    Field
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Status
                  </th>
                  {lastConfirmedRev ? (
                    <th scope="col" className="py-2 pr-3">
                      Last confirmed (rev {lastConfirmedRev.rev_no})
                    </th>
                  ) : null}
                  <th scope="col" className="py-2">
                    Current (rev {currentRev.rev_no})
                  </th>
                </tr>
              </thead>
              <tbody>
                {identityRows.map((row) => {
                  const isHighlighted = Boolean(lastConfirmedRev) && row.kind !== "unchanged";
                  return (
                    <tr
                      key={row.path}
                      data-confirm-kind={row.kind}
                      className={cn(
                        "border-b border-border/60 align-top last:border-b-0",
                        isHighlighted ? "bg-surface-subtle/70" : undefined,
                      )}
                    >
                      <td className="py-2 pr-3 font-mono text-xs break-all text-foreground">
                        {row.path}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                            lastConfirmedRev
                              ? ROW_BADGE_CLASSES[row.kind]
                              : "border-dashed border-muted-foreground bg-surface-subtle text-foreground",
                          )}
                        >
                          {lastConfirmedRev ? ROW_BADGE_LABELS[row.kind] : "Unconfirmed"}
                        </span>
                      </td>
                      {lastConfirmedRev ? (
                        <td dir="auto" className="py-2 pr-3 font-mono text-xs tabular-nums">
                          {row.kind === "added" ? (
                            <span className="text-muted-foreground">not set</span>
                          ) : row.kind === "unchanged" ? (
                            <span className="text-muted-foreground">{row.previous}</span>
                          ) : (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground line-through">
                              {row.previous}
                            </span>
                          )}
                        </td>
                      ) : null}
                      <td dir="auto" className="py-2 font-mono text-xs tabular-nums">
                        {isHighlighted ? (
                          <span className="rounded bg-accent px-1.5 py-0.5 font-semibold text-accent-foreground">
                            {row.next}
                          </span>
                        ) : (
                          <span className="font-semibold text-foreground">{row.next}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section
          aria-label={`Revision ${currentRev.rev_no} values`}
          className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold tracking-tight">
              Revision {currentRev.rev_no} values
            </h2>
            <span className="text-xs text-muted-foreground tabular-nums">{rows.length} fields</span>
          </div>

          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No fields recorded in this revision.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border-strong text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                    <th scope="col" className="py-2 pr-3">
                      Field
                    </th>
                    <th scope="col" className="py-2 pr-3">
                      Status
                    </th>
                    {lastConfirmedRev ? (
                      <th scope="col" className="py-2 pr-3">
                        Last confirmed (rev {lastConfirmedRev.rev_no})
                      </th>
                    ) : null}
                    <th scope="col" className="py-2">
                      Current (rev {currentRev.rev_no})
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isHighlighted = Boolean(lastConfirmedRev) && row.kind !== "unchanged";
                    const nextIsUnset = row.next === undefined || row.next === null;
                    return (
                      <tr
                        key={row.path}
                        data-confirm-kind={row.kind}
                        className={cn(
                          "border-b border-border/60 align-top last:border-b-0",
                          isHighlighted ? "bg-surface-subtle/70" : undefined,
                        )}
                      >
                        <td className="py-2 pr-3 font-mono text-xs break-all text-foreground">
                          {row.path}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                              lastConfirmedRev
                                ? ROW_BADGE_CLASSES[row.kind]
                                : "border-dashed border-muted-foreground bg-surface-subtle text-foreground",
                            )}
                          >
                            {lastConfirmedRev ? ROW_BADGE_LABELS[row.kind] : "Unconfirmed"}
                          </span>
                        </td>
                        {lastConfirmedRev ? (
                          <td dir="auto" className="py-2 pr-3 font-mono text-xs tabular-nums">
                            {row.kind === "added" ? (
                              <span className="text-muted-foreground">not set</span>
                            ) : row.kind === "unchanged" ? (
                              <span className="text-muted-foreground">
                                {formatLeafValue(row.previous)}
                              </span>
                            ) : (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground line-through">
                                {formatLeafValue(row.previous)}
                              </span>
                            )}
                          </td>
                        ) : null}
                        <td dir="auto" className="py-2 font-mono text-xs tabular-nums">
                          {row.kind === "removed" ? (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                              not set
                            </span>
                          ) : isHighlighted ? (
                            <span className="rounded bg-accent px-1.5 py-0.5 font-semibold text-accent-foreground">
                              {formatLeafValue(row.next)}
                            </span>
                          ) : nextIsUnset ? (
                            <span className="text-muted-foreground">
                              {formatLeafValue(row.next)}
                            </span>
                          ) : (
                            <span className="font-semibold text-foreground">
                              {formatLeafValue(row.next)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </DialogBody>

      {confirmError ? (
        <DialogError>
          <p className="font-semibold wrap-anywhere">{confirmError}</p>
          {isConflict ? (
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
          {isDeleted ? (
            <div>
              <Button type="button" variant="outline" onClick={onClose} className="min-h-11">
                Close
              </Button>
            </div>
          ) : null}
        </DialogError>
      ) : null}

      <WriteBlockReason id="confirm-block" reason={writeBlock} inDialog />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={confirmMutation.isPending}
          onClick={onClose}
          className="min-h-11"
        >
          Cancel
        </Button>
        <Button
          type="button"
          aria-describedby={writeBlock ? "confirm-block" : undefined}
          disabled={writeBlock !== null || confirmMutation.isPending || isConflict || isDeleted}
          onClick={() => confirmMutation.mutate(target)}
          className="min-h-11 gap-2 font-semibold"
        >
          <CheckCircle2 className="size-4" aria-hidden="true" />
          <span>{confirmMutation.isPending ? "Confirming..." : "Confirm against POH"}</span>
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function ConfirmAircraftDialog({
  target,
  onClose,
  onConfirmed,
  onReload,
}: {
  target: ConfirmTarget | null;
  onClose: () => void;
  onConfirmed: () => void;
  onReload: () => void;
}) {
  const [isPending, setIsPending] = useState(false);

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open && !isPending) {
          onClose();
        }
      }}
    >
      {target ? (
        <ConfirmAircraftDialogBody
          key={`${target.kind}-${target.item.id}-${target.item.current_revision.rev_no}`}
          target={target}
          onClose={onClose}
          onConfirmed={onConfirmed}
          onReload={onReload}
          onPendingChange={setIsPending}
        />
      ) : null}
    </Dialog>
  );
}
