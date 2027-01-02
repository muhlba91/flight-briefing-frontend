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
  ValueBadge,
  ValueRow,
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
import { valueLabel } from "@/lib/field-labels";
import { useLateFailure, useReportPending } from "@/lib/use-dialog-request";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useWriteBlock } from "@/lib/use-write-block";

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

interface ShownValue {
  path: string;
  kind: ConfirmationRowKind;
  previous: string;
  next: string;
  isSet: boolean;
  // by a check, which cannot run without it
  isNeeded: boolean;
}

// changed values first, then the set ones, then what a check lacks; other unset ones are collapsed
function ValueGroups({
  values,
  hasBaseline,
  label,
}: {
  values: readonly ShownValue[];
  hasBaseline: boolean;
  label: string;
}) {
  const isChange = (value: ShownValue) => hasBaseline && value.kind !== "unchanged";
  const changed = values.filter(isChange);
  const others = values.filter((value) => !isChange(value));
  const set = others.filter((value) => value.isSet);
  const needed = others.filter((value) => !value.isSet && value.isNeeded);
  const unset = others.filter((value) => !value.isSet && !value.isNeeded);
  const row = (value: ShownValue) => {
    let badge: ReactNode = null;
    if (!hasBaseline) {
      badge = (
        <span className="rounded-full border border-dashed border-muted-foreground bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-foreground">
          Unconfirmed
        </span>
      );
    } else if (value.kind !== "unchanged") {
      badge = <ValueBadge kind={value.kind} />;
    }
    return (
      <ValueRow
        key={value.path}
        data-confirm-kind={value.kind}
        label={valueLabel(value.path)}
        badge={badge}
        previous={isChange(value) && value.kind !== "added" ? value.previous : undefined}
        next={value.next}
        isChange={isChange(value)}
      />
    );
  };
  const groups = [
    { title: "Changed", items: changed },
    { title: hasBaseline ? "Unchanged" : "Values", items: set },
    { title: "Not set, needed for a check", items: needed },
  ].filter(({ items }) => items.length > 0);

  return (
    <section
      aria-label={label}
      className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card"
    >
      {groups.map(({ title, items }) => (
        <div key={title} className="mb-3 last:mb-0">
          <h2 className="text-sm font-bold tracking-tight tabular-nums">
            {title} · {items.length}
          </h2>
          <ul>{items.map(row)}</ul>
        </div>
      ))}
      {unset.length > 0 ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold tracking-tight tabular-nums">
            Not set · {unset.length}
          </summary>
          <ul>{unset.map(row)}</ul>
        </details>
      ) : null}
    </section>
  );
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
  const values: ShownValue[] = [
    ...identityRows.map((row) => ({
      path: row.path,
      kind: row.kind,
      previous: row.previous,
      next: row.next,
      isSet: row.next !== "not set",
      isNeeded: false,
    })),
    ...rows.map((row) => ({
      path: row.path,
      kind: row.kind,
      previous: formatLeafValue(row.previous),
      next: formatLeafValue(row.kind === "removed" ? null : row.next),
      isSet: row.next !== undefined && row.next !== null,
      isNeeded: requiredPaths.includes(row.path),
    })),
  ];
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

        <ValueGroups
          values={values}
          hasBaseline={lastConfirmedRev !== null}
          label={`Revision ${currentRev.rev_no} values`}
        />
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
