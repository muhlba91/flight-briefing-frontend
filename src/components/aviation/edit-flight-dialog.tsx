import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";

import type { FlightDetail, FlightPatch } from "@/api";
import { LockedFields } from "@/components/locked-fields";
import { MessageList } from "@/components/profiles/plausibility-messages";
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  explainErrorCode,
  extractErrorMessage,
  extractValidationMessages,
  isApiErrorStatus,
  isNotSentError,
  isUnanswered,
  noLongerExists,
  rejectionReason,
} from "@/lib/api-client";
import { saveFlightTexts } from "@/lib/briefing-runs";
import { closeErrorToast } from "@/lib/error-toast";
import { formatFlightTitle } from "@/lib/flights";
import { ACTIVITY_QUERY_KEY, FLIGHTS_QUERY_KEY } from "@/lib/query-keys";
import { useLateFailure } from "@/lib/use-dialog-request";
import { useSessionMutation } from "@/lib/use-session-mutation";

const MAX_TITLE_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 500;

function saveTextsFailureMessage(error: unknown): string {
  if (isNotSentError(error)) {
    return extractErrorMessage(error);
  }
  if (isUnanswered(error)) {
    return "The server did not answer, so the changes may have been saved. Save again to be sure.";
  }
  if (isApiErrorStatus(error, 401)) {
    return "Your session expired, so nothing was saved. Sign in again, then save again.";
  }
  if (isApiErrorStatus(error, 404)) {
    return noLongerExists("This flight", "nothing was saved");
  }
  const reason = explainErrorCode(error);
  if (reason) {
    return `Could not save the changes. ${reason}`;
  }
  return isApiErrorStatus(error, 422)
    ? "Could not save the changes. Correct the text and save again."
    : "Could not save the changes. Please try again.";
}

// for a failure which comes when the page is gone, with its dialog and text
function lateFailureMessage(error: unknown, name: string): string {
  if (isUnanswered(error)) {
    return `The changes to ${name} may have been saved. Open the flight to check.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return `The changes to ${name} were not saved, as your session expired. Sign in again and save them again.`;
  }
  const rejected = rejectionReason(error);
  if (rejected) {
    return `The changes to ${name} were not saved. ${rejected} Correct them and save again.`;
  }
  return isApiErrorStatus(error, 404)
    ? noLongerExists(name, "nothing was saved")
    : `Could not save the changes to ${name}. ${explainErrorCode(error) ?? "Open the flight to try again."}`;
}

// characters as the backend counts them, not UTF-16 units
function describeLimit(text: string, limit: number): { isTooLong: boolean; hint: string } {
  const count = [...text].length;
  return count > limit
    ? { isTooLong: true, hint: `${count} of ${limit} characters. Shorten it to save.` }
    : { isTooLong: false, hint: `Up to ${limit} characters.` };
}

export interface EditFlightDialogProps {
  open: boolean;
  onClose: () => void;
  flight: FlightDetail;
  blockedReason: string | null;
}

export function EditFlightDialog({ open, onClose, flight, blockedReason }: EditFlightDialogProps) {
  const queryClient = useQueryClient();
  // fields of saves which may have arrived, so they are sent again also when set back
  const [unsure, setUnsure] = useState<FlightPatch>({});
  const savedName = useRef("");
  const reportLateFailure = useLateFailure();
  const toastId = `texts:${flight.id}`;
  const mutation = useSessionMutation<void, FlightPatch>({
    mutationFn: (patch) => saveFlightTexts(flight.id, patch, queryClient),
    onMutate: () => closeErrorToast(toastId),
    onSuccess: () => {
      setUnsure({});
      onClose();
    },
    onError: (error, patch) => {
      console.error("failed to save the flight texts:", error);
      if (isUnanswered(error)) {
        setUnsure((fields) => ({ ...fields, ...patch }));
      }
      if (isUnanswered(error) || isApiErrorStatus(error, 404)) {
        void queryClient.invalidateQueries({ queryKey: FLIGHTS_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
      }
      reportLateFailure(toastId, error, () => lateFailureMessage(error, savedName.current));
    },
  });

  const close = () => {
    mutation.reset();
    setUnsure({});
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        // a failure must not go unseen
        if (!isOpen && !mutation.isPending) {
          close();
        }
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!mutation.isPending}>
        <DialogHeader>
          <DialogTitle>Edit flight</DialogTitle>
          <DialogDescription>Saving starts no new briefing.</DialogDescription>
        </DialogHeader>
        {/* keyed, as the popup outlasts its closing and a reopened one must not hold the old draft */}
        <EditFlightForm
          key={String(open)}
          flight={flight}
          unsure={unsure}
          blockedReason={blockedReason}
          isPending={mutation.isPending}
          error={mutation.error}
          onCancel={close}
          onSave={(patch) => {
            savedName.current = formatFlightTitle(flight);
            mutation.mutate(patch);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function EditFlightForm({
  flight,
  unsure,
  blockedReason,
  isPending,
  error,
  onCancel,
  onSave,
}: {
  flight: FlightDetail;
  unsure: FlightPatch;
  blockedReason: string | null;
  isPending: boolean;
  error: Error | null;
  onCancel: () => void;
  onSave: (patch: FlightPatch) => void;
}) {
  // compared with the texts from when the dialog was opened, so that a read meanwhile changes nothing
  const [initial] = useState({
    title: flight.title?.trim() ?? "",
    description: flight.description?.trim() ?? "",
  });
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);

  const patch: FlightPatch = {};
  // set back to a stored name from before the limit, which the backend would refuse, it is left out
  const canResendTitle =
    "title" in unsure && !describeLimit(initial.title, MAX_TITLE_LENGTH).isTooLong;
  if (title.trim() !== initial.title || canResendTitle) {
    patch.title = title.trim() || null;
  }
  if (description.trim() !== initial.description || "description" in unsure) {
    patch.description = description.trim() || null;
  }
  // a stored name from before the limit stays valid until it is edited
  const titleLimit = describeLimit(patch.title ?? "", MAX_TITLE_LENGTH);
  const descriptionLimit = describeLimit(patch.description ?? "", MAX_DESCRIPTION_LENGTH);
  const canSave =
    Object.keys(patch).length > 0 &&
    !titleLimit.isTooLong &&
    !descriptionLimit.isTooLong &&
    !blockedReason &&
    !isPending;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canSave) {
      onSave(patch);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="contents">
      <LockedFields isLocked={isPending}>
        <DialogBody>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="flight-title">Name</FieldLabel>
              <Input
                id="flight-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                aria-invalid={titleLimit.isTooLong}
                aria-describedby="flight-title-hint"
                className="min-h-11"
              />
              <FieldDescription id="flight-title-hint" aria-live="polite">
                {titleLimit.hint}
                {titleLimit.isTooLong
                  ? null
                  : ` Empty: ${formatFlightTitle({ target_aerodrome: flight.target_aerodrome })}`}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="flight-description">Description (optional)</FieldLabel>
              <Textarea
                id="flight-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                aria-invalid={descriptionLimit.isTooLong}
                aria-describedby="flight-description-hint"
                className="min-h-24"
              />
              <FieldDescription id="flight-description-hint" aria-live="polite">
                {descriptionLimit.hint}
              </FieldDescription>
            </Field>
            {error ? (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                <p className="font-semibold">{saveTextsFailureMessage(error)}</p>
                <MessageList messages={extractValidationMessages(error)} />
              </div>
            ) : null}
            {blockedReason ? (
              <p role="status" className="text-sm text-muted-foreground">
                {blockedReason}
              </p>
            ) : null}
          </FieldGroup>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={onCancel}
            className="min-h-11"
          >
            Cancel
          </Button>
          <Button type="submit" disabled={!canSave} className="min-h-11 font-semibold">
            {isPending ? "Saving..." : "Save"}
          </Button>
        </DialogFooter>
      </LockedFields>
    </form>
  );
}
