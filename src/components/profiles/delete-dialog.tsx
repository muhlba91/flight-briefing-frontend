import { AlertCircle, Trash2 } from "lucide-react";
import { useState } from "react";

import { deleteAircraftType, deleteRegistration } from "@/api";
import type { DeleteTarget } from "@/components/profiles/aircraft-status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ApiRequestError,
  isAircraftTypeDeleteConflict,
  isUnanswered,
  saveFailureMessage,
  unwrapApiResult,
} from "@/lib/api-client";
import { useLateFailure, useReportPending } from "@/lib/use-dialog-request";
import { useSessionMutation } from "@/lib/use-session-mutation";

function formatTargetName(target: DeleteTarget): string {
  if (target.kind === "registration") {
    return target.item.registration;
  }
  return `${target.item.code}: ${target.item.name}`;
}

// for a failure which comes when the page is gone, with its dialog
function lateFailureMessage(error: unknown, name: string): string {
  if (isUnanswered(error)) {
    return `${name} may have been deleted. Check your aircraft before you try again.`;
  }
  return error instanceof ApiRequestError && error.code === "aircraft_type_in_use"
    ? `Could not delete ${name}, as registrations of it exist. Delete them first.`
    : `Could not delete ${name}. Check your aircraft and try again.`;
}

function DeleteAircraftDialogBody({
  target,
  onClose,
  onDeleted,
  onPendingChange,
}: {
  target: DeleteTarget;
  onClose: () => void;
  onDeleted: (label: string) => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [blockingRegistrations, setBlockingRegistrations] = useState<string[]>([]);

  const label = formatTargetName(target);

  const reportLateFailure = useLateFailure();
  const deleteMutation = useSessionMutation<void, DeleteTarget>({
    changesBriefings: true,
    mutationFn: async (current) => {
      const result =
        current.kind === "registration"
          ? await deleteRegistration({ path: { id: current.item.id } })
          : await deleteAircraftType({ path: { id: current.item.id } });
      if (result.error !== undefined || !result.response?.ok) {
        unwrapApiResult(result);
      }
    },
    onSuccess: () => {
      setDeleteError(null);
      setBlockingRegistrations([]);
      onDeleted(label);
      onClose();
    },
    onError: (error) => {
      if (reportLateFailure(error, () => lateFailureMessage(error, label))) {
        return;
      }
      if (
        target.kind === "type" &&
        error instanceof ApiRequestError &&
        error.code === "aircraft_type_in_use" &&
        isAircraftTypeDeleteConflict(error.payload)
      ) {
        setDeleteError("Cannot delete this aircraft type while registrations still reference it.");
        setBlockingRegistrations(error.payload.registrations);
        return;
      }
      setBlockingRegistrations([]);
      setDeleteError(saveFailureMessage(error, `Could not delete ${label}.`));
    },
  });

  useReportPending(deleteMutation.isPending, onPendingChange);

  return (
    <DialogContent className="sm:max-w-md" showCloseButton={!deleteMutation.isPending}>
      <DialogHeader>
        <DialogTitle>Delete {label}</DialogTitle>
        <DialogDescription>
          {target.kind === "registration"
            ? `Remove registration ${target.item.registration} (${target.item.type_code}) from your aircraft list, pickers, and preferred aircraft setting.`
            : `Remove aircraft type ${target.item.code} (${target.item.name}) from your aircraft list. Types with active or inactive registrations cannot be deleted until those registrations are removed.`}
        </DialogDescription>
      </DialogHeader>

      {deleteError ? (
        <DialogBody>
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <div className="flex items-start gap-2 font-semibold">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{deleteError}</span>
            </div>
            {blockingRegistrations.length > 0 ? (
              <div className="pl-6 text-xs">
                <p className="font-medium">Delete these registrations first:</p>
                <ul className="mt-1 list-disc pl-4 font-mono">
                  {blockingRegistrations.map((regName) => (
                    <li key={regName}>{regName}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </DialogBody>
      ) : null}

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={deleteMutation.isPending}
          onClick={onClose}
          className="min-h-11"
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={deleteMutation.isPending}
          onClick={() => deleteMutation.mutate(target)}
          className="min-h-11 gap-2 font-semibold"
        >
          <Trash2 className="size-4" aria-hidden="true" />
          <span>{deleteMutation.isPending ? "Deleting..." : `Delete ${label}`}</span>
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function DeleteAircraftDialog({
  target,
  onClose,
  onDeleted,
}: {
  target: DeleteTarget | null;
  onClose: () => void;
  onDeleted: (label: string) => void;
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
        <DeleteAircraftDialogBody
          key={`${target.kind}-${target.item.id}`}
          target={target}
          onClose={onClose}
          onDeleted={onDeleted}
          onPendingChange={setIsPending}
        />
      ) : null}
    </Dialog>
  );
}
