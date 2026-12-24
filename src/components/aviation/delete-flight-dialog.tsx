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
import { extractErrorMessage, getApiErrorStatus, isNotSentError } from "@/lib/api-client";

export function deleteFailureMessage(error: unknown): string {
  if (isNotSentError(error)) {
    return extractErrorMessage(error);
  }
  return getApiErrorStatus(error)
    ? "Could not delete the flight. Please try again."
    : "The server did not answer, so the flight may have been deleted. Check your flights before you try again.";
}

export interface DeleteFlightDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  flightLabel: string;
  isPending?: boolean;
  errorMessage?: string | null;
  onConfirm: () => void;
}

export function DeleteFlightDialog({
  open,
  onOpenChange,
  flightLabel,
  isPending = false,
  errorMessage = null,
  onConfirm,
}: DeleteFlightDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {flightLabel}?</DialogTitle>
          <DialogDescription>
            This permanently deletes {flightLabel} and all of its saved briefing snapshots.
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
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
