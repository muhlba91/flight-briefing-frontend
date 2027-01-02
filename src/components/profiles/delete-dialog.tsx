import { AlertCircle, Trash2 } from "lucide-react";
import { useState } from "react";

import { deleteAircraftType, deleteRegistration } from "@/api";
import type { DeleteTarget } from "@/components/profiles/aircraft-status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogError,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { WriteBlockReason } from "@/components/write-block-reason";
import {
  ApiRequestError,
  explainErrorCode,
  isAircraftTypeDeleteConflict,
  isApiErrorCode,
  isApiErrorStatus,
  isUnanswered,
  saveFailureMessage,
  sessionExpiredFailure,
  unwrapApiResult,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import { closeErrorToast } from "@/lib/error-toast";
import { useLateFailure, useReportPending } from "@/lib/use-dialog-request";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useWriteBlock } from "@/lib/use-write-block";

function formatTargetName(target: DeleteTarget): string {
  if (target.kind === "registration") {
    return isolate(target.item.registration);
  }
  return `${isolate(target.item.code)}: ${isolate(target.item.name)}`;
}

// for a failure which comes when the page is gone, with its dialog
function lateFailureMessage(error: unknown, name: string): string {
  if (isUnanswered(error)) {
    return `${name} may have been deleted. Check your aircraft before you try again.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return sessionExpiredFailure(name, "deleted", "delete");
  }
  if (isApiErrorStatus(error, 404)) {
    return `${name} was already deleted.`;
  }
  return isApiErrorCode(error, "aircraft_type_in_use")
    ? `Could not delete ${name}, as registrations of it exist. Delete them first.`
    : `Could not delete ${name}. ${explainErrorCode(error) ?? "Check your aircraft and try again."}`;
}

function DeleteAircraftDialogBody({
  target,
  onClose,
  onDeleted,
  onReload,
  onPendingChange,
}: {
  target: DeleteTarget;
  onClose: () => void;
  onDeleted: (label: string) => void;
  onReload: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [blockingRegistrations, setBlockingRegistrations] = useState<string[]>([]);
  const [isDeleted, setIsDeleted] = useState(false);

  const label = formatTargetName(target);

  const reportLateFailure = useLateFailure();
  const toastId = `delete-aircraft:${target.item.id}`;
  const writeBlock = useWriteBlock("delete");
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
    onMutate: () => closeErrorToast(toastId),
    onError: (error) => {
      const gone = isApiErrorStatus(error, 404);
      if (gone || isUnanswered(error)) {
        onReload();
      }
      if (reportLateFailure(toastId, error, () => lateFailureMessage(error, label))) {
        return;
      }
      if (gone) {
        setIsDeleted(true);
        setBlockingRegistrations([]);
        setDeleteError(`${label} was already deleted. The list is updated.`);
        return;
      }
      if (
        target.kind === "type" &&
        error instanceof ApiRequestError &&
        isApiErrorCode(error, "aircraft_type_in_use") &&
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
        <DialogTitle>
          Delete{" "}
          {target.kind === "registration" ? (
            <bdi>{target.item.registration}</bdi>
          ) : (
            <>
              <bdi>{target.item.code}</bdi>: <bdi>{target.item.name}</bdi>
            </>
          )}
        </DialogTitle>
        <DialogDescription>
          {target.kind === "registration" ? (
            <>
              Remove registration <bdi>{target.item.registration}</bdi> (
              <bdi>{target.item.type_code}</bdi>) from your aircraft list, pickers, and preferred
              aircraft setting.
            </>
          ) : (
            <>
              Remove aircraft type <bdi>{target.item.code}</bdi> (<bdi>{target.item.name}</bdi>)
              from your aircraft list. Types with active or inactive registrations cannot be deleted
              until those registrations are removed.
            </>
          )}
        </DialogDescription>
      </DialogHeader>

      {deleteError ? (
        <DialogError>
          <div className="flex items-start gap-2 font-semibold">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 wrap-anywhere">{deleteError}</span>
          </div>
          {blockingRegistrations.length > 0 ? (
            <div className="pl-6 text-xs">
              <p className="font-medium">Delete these registrations first:</p>
              <ul className="mt-1 list-disc pl-4 font-mono">
                {blockingRegistrations.map((regName) => (
                  <li key={regName} dir="auto" className="wrap-anywhere">
                    {regName}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </DialogError>
      ) : null}

      <WriteBlockReason id="delete-block" reason={isDeleted ? null : writeBlock} inDialog />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={deleteMutation.isPending}
          onClick={onClose}
          className="min-h-11"
        >
          {isDeleted ? "Close" : "Cancel"}
        </Button>
        <Button
          type="button"
          hidden={isDeleted}
          variant="destructive"
          aria-describedby={writeBlock ? "delete-block" : undefined}
          disabled={writeBlock !== null || deleteMutation.isPending}
          onClick={() => deleteMutation.mutate(target)}
          className="min-h-11 gap-2 font-semibold"
        >
          <Trash2 className="size-4" aria-hidden="true" />
          <span>
            {deleteMutation.isPending
              ? "Deleting..."
              : target.kind === "registration"
                ? "Delete registration"
                : "Delete aircraft type"}
          </span>
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function DeleteAircraftDialog({
  target,
  onClose,
  onDeleted,
  onReload,
}: {
  target: DeleteTarget | null;
  onClose: () => void;
  onDeleted: (label: string) => void;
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
        <DeleteAircraftDialogBody
          key={`${target.kind}-${target.item.id}`}
          target={target}
          onClose={onClose}
          onDeleted={onDeleted}
          onReload={onReload}
          onPendingChange={setIsPending}
        />
      ) : null}
    </Dialog>
  );
}
