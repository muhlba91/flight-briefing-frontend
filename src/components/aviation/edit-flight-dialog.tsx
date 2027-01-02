import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";

import type { FlightDetail, FlightPatch } from "@/api";
import { useBriefingFields } from "@/components/aviation/edit-briefing-fields";
import { LockedFields } from "@/components/locked-fields";
import { MessageList } from "@/components/profiles/plausibility-messages";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogError,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  describeQueueFull,
  explainErrorCode,
  extractErrorMessage,
  extractValidationMessages,
  isApiErrorCode,
  isApiErrorStatus,
  isGone,
  isNotSentError,
  isUnanswered,
  noLongerExists,
  rejectionReason,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import {
  isBriefingChange,
  readAfterUnclearSave,
  removeFromLists,
  saveFlight,
} from "@/lib/briefing-runs";
import { closeErrorToast } from "@/lib/error-toast";
import { formatFlightTitle } from "@/lib/flights";
import {
  ACTIVITY_QUERY_KEY,
  AIRCRAFT_TYPES_QUERY_KEY,
  FLIGHTS_QUERY_KEY,
  REGISTRATIONS_QUERY_KEY,
} from "@/lib/query-keys";
import { describeLimit, MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from "@/lib/text-limit";
import { useLateFailure } from "@/lib/use-dialog-request";
import { useRefusedField } from "@/lib/use-refused-field";
import { useSessionMutation } from "@/lib/use-session-mutation";

const AERODROME_GONE =
  "The aerodrome is no longer in the reference data, so no new briefing is possible.";

function isInactiveAircraft(error: unknown): boolean {
  return extractValidationMessages(error).some(({ code }) => code === "inactive_registration");
}

function isGoneSetting(error: unknown): boolean {
  return extractValidationMessages(error).some(({ code }) => code === "unknown_cruise_setting");
}

function saveFlightFailureMessage(error: unknown, patch: FlightPatch | undefined): string {
  if (isNotSentError(error)) {
    return extractErrorMessage(error);
  }
  if (isUnanswered(error)) {
    return "The server did not answer, so the changes may have been saved. Save again to be sure.";
  }
  if (isApiErrorStatus(error, 401)) {
    return "Your session expired, so nothing was saved. Sign in again, then save again.";
  }
  if (isGone(error)) {
    return noLongerExists("This flight", "nothing was saved");
  }
  const queueFull = describeQueueFull(error, "the flight was not changed");
  if (queueFull) {
    return queueFull;
  }
  // of the aerodrome of a quick check, which cannot be changed
  if (isApiErrorCode(error, "aerodrome_not_found")) {
    return `Could not save the changes. ${AERODROME_GONE} Name and description can still be saved.`;
  }
  if (isGoneSetting(error)) {
    return "Could not save the changes. A cruise setting is no longer in the aircraft type. Choose the cruise settings again and save.";
  }
  if (isInactiveAircraft(error)) {
    return "Could not save the changes. This aircraft is inactive. Choose another one and save again.";
  }
  const reason = explainErrorCode(error);
  if (reason) {
    return `Could not save the changes. ${reason}`;
  }
  if (!isApiErrorStatus(error, 422)) {
    return "Could not save the changes. Please try again.";
  }
  const what = isBriefingChange(patch) ? "your entries" : "the text";
  return `Could not save the changes. Correct ${what} and save again.`;
}

// for a failure which comes when the page is gone, with its dialog and text
function lateFailureMessage(error: unknown, name: string): string {
  const subject = isolate(name);
  if (isUnanswered(error)) {
    return `The changes to ${subject} may have been saved. Open the flight to check.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return `The changes to ${subject} were not saved, as your session expired. Sign in again and save them again.`;
  }
  if (isInactiveAircraft(error)) {
    return `The changes to ${subject} were not saved, as the aircraft is inactive. Open the flight and choose another one.`;
  }
  if (isApiErrorCode(error, "aerodrome_not_found")) {
    return `The changes to ${subject} were not saved. ${AERODROME_GONE} Open the flight to save the name or description.`;
  }
  const rejected = rejectionReason(error);
  if (rejected) {
    return `The changes to ${subject} were not saved. ${rejected} Correct them and save again.`;
  }
  const queueFull = describeQueueFull(error, `${subject} was not changed`);
  if (queueFull) {
    return queueFull;
  }
  return isGone(error)
    ? noLongerExists(subject, "nothing was saved")
    : `Could not save the changes to ${subject}. ${explainErrorCode(error) ?? "Open the flight to try again."}`;
}

interface EditFlightDialogProps {
  open: boolean;
  onClose: () => void;
  flight: FlightDetail;
  blockedReason: string | null;
  // a save which starts a new briefing was answered
  onBriefingChange: (answer: FlightDetail) => void;
  // where the focus goes once the dialog has closed after such a save
  focusAfterBriefing: () => HTMLElement | null;
}

export function EditFlightDialog({
  open,
  onClose,
  flight,
  blockedReason,
  onBriefingChange,
  focusAfterBriefing,
}: EditFlightDialogProps) {
  const queryClient = useQueryClient();
  // fields of saves which may have arrived, so they are sent again also when set back
  const [unsure, setUnsure] = useState<FlightPatch>({});
  const savedName = useRef("");
  const reportLateFailure = useLateFailure();
  const toastId = `edit:${flight.id}`;
  const hasBriefed = useRef(false);
  const mutation = useSessionMutation<FlightDetail, FlightPatch>({
    mutationFn: (patch) => saveFlight(flight.id, patch, queryClient),
    onMutate: () => {
      hasBriefed.current = false;
      closeErrorToast(toastId);
    },
    onSuccess: (answer, patch) => {
      setUnsure({});
      if (isBriefingChange(patch)) {
        hasBriefed.current = true;
        onBriefingChange(answer);
      }
      onClose();
    },
    onError: (error, patch) => {
      console.error("failed to save the flight:", error);
      if (isUnanswered(error)) {
        setUnsure((fields) => ({ ...fields, ...patch }));
      }
      if (isApiErrorCode(error, "registration_not_found") || isInactiveAircraft(error)) {
        void queryClient.invalidateQueries({ queryKey: REGISTRATIONS_QUERY_KEY });
      }
      if (isGoneSetting(error)) {
        void queryClient.invalidateQueries({ queryKey: AIRCRAFT_TYPES_QUERY_KEY });
      }
      if (isUnanswered(error) && isBriefingChange(patch)) {
        void readAfterUnclearSave(flight.id, queryClient);
        void queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
      } else if (isUnanswered(error) || isGone(error)) {
        if (isGone(error)) {
          removeFromLists(flight.id, queryClient);
        }
        // also lists which no view shows now, so that none keeps a flight which is gone
        void queryClient.invalidateQueries({
          queryKey: FLIGHTS_QUERY_KEY,
          refetchType: isGone(error) ? "all" : "active",
        });
        void queryClient.invalidateQueries({ queryKey: ACTIVITY_QUERY_KEY });
      }
      reportLateFailure(toastId, error, () => lateFailureMessage(error, savedName.current));
    },
  });

  const close = () => {
    hasBriefed.current = false;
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
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!mutation.isPending}
        // the button which opened the dialog would not announce the new run
        finalFocus={() => {
          const notice = hasBriefed.current ? focusAfterBriefing() : null;
          // returned instead, its first button would get the focus
          notice?.focus();
          return !notice;
        }}
      >
        <DialogHeader>
          <DialogTitle>Edit flight</DialogTitle>
        </DialogHeader>
        {/* keyed, as the popup outlasts its closing and a reopened one must not hold the old draft */}
        <EditFlightForm
          key={String(open)}
          flight={flight}
          unsure={unsure}
          blockedReason={blockedReason}
          isPending={mutation.isPending}
          error={mutation.error}
          sent={mutation.variables}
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

// the ids of the fields which the server names
const FIELD_IDS = {
  title: "flight-title",
  description: "flight-description",
  etd_utc: "departure-date",
  registration_id: "flight-aircraft",
  alternate_icao: "flight-alternate",
  perf_options: "flight-cruise",
};

function EditFlightForm({
  flight,
  unsure,
  blockedReason,
  isPending,
  error,
  sent,
  onCancel,
  onSave,
}: {
  flight: FlightDetail;
  unsure: FlightPatch;
  blockedReason: string | null;
  isPending: boolean;
  error: Error | null;
  // what the failed save sent
  sent: FlightPatch | undefined;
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
  const briefing = useBriefingFields(flight, unsure);
  useRefusedField(extractValidationMessages(error), FIELD_IDS);

  const patch: FlightPatch = { ...briefing.patch };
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
    !briefing.isInvalid &&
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
                dir="auto"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                aria-invalid={titleLimit.isTooLong}
                aria-describedby="flight-title-hint"
                className="min-h-11"
              />
              <FieldDescription id="flight-title-hint" aria-live="polite" className="wrap-anywhere">
                {titleLimit.hint}
                {titleLimit.isTooLong ? null : (
                  <>
                    {" Empty: "}
                    <bdi>
                      {flight.route?.name ||
                        formatFlightTitle({
                          target_aerodrome: flight.target_aerodrome,
                          departure: flight.departure,
                          destination: flight.destination,
                        })}
                    </bdi>
                  </>
                )}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="flight-description">Description (optional)</FieldLabel>
              <Textarea
                id="flight-description"
                dir="auto"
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
            {briefing.fields}
            {/* present before it has something to say, so that screen readers announce it */}
            <p role="status" className="text-sm text-muted-foreground empty:-mt-5">
              {briefing.startsBriefing
                ? "A new ETD, aircraft, alternate or cruise setting starts a new briefing. The current one and your mark no longer apply."
                : null}
            </p>
            {blockedReason ? (
              <p role="status" className="text-sm text-muted-foreground">
                {blockedReason}
              </p>
            ) : null}
          </FieldGroup>
        </DialogBody>
        {error ? (
          <DialogError>
            <p className="font-semibold">{saveFlightFailureMessage(error, sent)}</p>
            <MessageList messages={extractValidationMessages(error)} />
          </DialogError>
        ) : null}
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
            {isPending ? "Saving..." : briefing.startsBriefing ? "Save and brief" : "Save"}
          </Button>
        </DialogFooter>
      </LockedFields>
    </form>
  );
}
