import { AlertCircle } from "lucide-react";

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
import {
  explainErrorCode,
  extractErrorMessage,
  isApiErrorStatus,
  isNotSentError,
  isUnanswered,
  sessionExpiredFailure,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import { useIsOffline } from "@/lib/online";

const SESSION_EXPIRED_MESSAGE =
  "Your session expired, so the flight was not deleted. Sign in again to delete it.";

export function deleteFailureMessage(error: unknown): string {
  if (isNotSentError(error)) {
    return extractErrorMessage(error);
  }
  if (isApiErrorStatus(error, 404)) {
    return "This flight was already deleted.";
  }
  if (isApiErrorStatus(error, 401)) {
    return SESSION_EXPIRED_MESSAGE;
  }
  const reason = explainErrorCode(error);
  if (reason) {
    return `Could not delete the flight. ${reason}`;
  }
  return isUnanswered(error)
    ? "The server did not answer, so the flight may have been deleted. Check your flights before you try again."
    : "Could not delete the flight. Please try again.";
}

// for a failure which comes when the page is gone, with its dialog
export function lateDeleteFailureMessage(error: unknown, name: string): string {
  const subject = isolate(name);
  if (isUnanswered(error)) {
    return `${subject} may have been deleted. Check your flights before you try again.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return sessionExpiredFailure(subject, "deleted", "delete");
  }
  return isApiErrorStatus(error, 404)
    ? `${subject} was already deleted, so it was removed from your lists.`
    : `Could not delete ${subject}. ${explainErrorCode(error) ?? "Open the flight to try again."}`;
}

interface DeleteFlightDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  flightLabel: string;
  // a route goes with its flight
  isRoute?: boolean;
  isPending?: boolean;
  errorMessage?: string | null;
  // there is nothing left to confirm
  isAlreadyDeleted?: boolean;
  // then deleting is not possible until the user signs in again
  isSessionExpired?: boolean;
  onConfirm: () => void;
}

export function DeleteFlightDialog({
  open,
  onOpenChange,
  flightLabel,
  isRoute = false,
  isPending = false,
  errorMessage = null,
  isAlreadyDeleted = false,
  isSessionExpired = false,
  onConfirm,
}: DeleteFlightDialogProps) {
  const isOffline = useIsOffline();
  const blockedReason = isSessionExpired
    ? "Sign in again to delete this flight."
    : isOffline
      ? "Reconnect to delete this flight."
      : null;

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
            {isAlreadyDeleted ? (
              <>
                <bdi>{flightLabel}</bdi> is gone
              </>
            ) : (
              <>
                Delete <bdi>{flightLabel}</bdi>?
              </>
            )}
          </DialogTitle>
          <DialogDescription>
            {isAlreadyDeleted ? (
              "It was removed from your lists."
            ) : (
              <>
                This permanently deletes <bdi>{flightLabel}</bdi>
                {isRoute ? ", its route" : ""} and all of its saved briefing snapshots.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* the error of a refused delete says the same */}
        {blockedReason && !isAlreadyDeleted && errorMessage !== SESSION_EXPIRED_MESSAGE ? (
          <DialogBody>
            <p className="text-xs text-muted-foreground">{blockedReason}</p>
          </DialogBody>
        ) : null}

        {errorMessage ? (
          <DialogError className="flex-row items-start text-xs">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 wrap-anywhere">{errorMessage}</span>
          </DialogError>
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
                disabled={isPending || blockedReason !== null}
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
