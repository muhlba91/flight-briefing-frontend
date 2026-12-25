import { AlertCircle } from "lucide-react";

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
  extractErrorMessage,
  isApiErrorStatus,
  isNotSentError,
  isUnanswered,
} from "@/lib/api-client";

export function deleteFailureMessage(error: unknown): string {
  if (isNotSentError(error)) {
    return extractErrorMessage(error);
  }
  if (isApiErrorStatus(error, 404)) {
    return "This flight was already deleted.";
  }
  return isUnanswered(error)
    ? "The server did not answer, so the flight may have been deleted. Check your flights before you try again."
    : "Could not delete the flight. Please try again.";
}

// for a failure which comes when the page is gone, with its dialog
export function lateDeleteFailureMessage(error: unknown, name: string): string {
  if (isUnanswered(error)) {
    return `${name} may have been deleted. Check your flights before you try again.`;
  }
  return isApiErrorStatus(error, 404)
    ? `${name} was already deleted, so it was removed from your lists.`
    : `Could not delete ${name}. Open the flight to try again.`;
}

export interface DeleteFlightDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  flightLabel: string;
  isPending?: boolean;
  errorMessage?: string | null;
  // there is nothing left to confirm
  isAlreadyDeleted?: boolean;
  onConfirm: () => void;
}

export function DeleteFlightDialog({
  open,
  onOpenChange,
  flightLabel,
  isPending = false,
  errorMessage = null,
  isAlreadyDeleted = false,
  onConfirm,
}: DeleteFlightDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isPending) {
          onOpenChange(isOpen);
        }
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!isPending}>
        <DialogHeader>
          <DialogTitle>
            {isAlreadyDeleted ? `${flightLabel} is gone` : `Delete ${flightLabel}?`}
          </DialogTitle>
          <DialogDescription>
            {isAlreadyDeleted
              ? "It was removed from your lists."
              : `This permanently deletes ${flightLabel} and all of its saved briefing snapshots.`}
          </DialogDescription>
        </DialogHeader>

        {errorMessage ? (
          <DialogBody>
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          </DialogBody>
        ) : null}

        <DialogFooter>
          {isAlreadyDeleted ? (
            <Button type="button" onClick={() => onOpenChange(false)} className="min-h-11">
              Close
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={isPending}
                onClick={() => onOpenChange(false)}
                className="min-h-11"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={isPending}
                onClick={onConfirm}
                className="min-h-11"
              >
                {isPending ? "Deleting..." : "Delete flight"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
