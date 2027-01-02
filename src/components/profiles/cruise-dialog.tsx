import { useState } from "react";

import {
  type AircraftTypeDetail,
  type PerfOptions,
  type RegistrationDetail,
  setRegistrationPerfOptions,
} from "@/api";
import { LockedFields } from "@/components/locked-fields";
import { MessageList } from "@/components/profiles/plausibility-messages";
import { CruiseChecklist } from "@/components/route/cruise-checklist";
import { RouteNote } from "@/components/route/route-note";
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
  extractValidationMessages,
  isApiErrorStatus,
  isGone,
  isUnanswered,
  noLongerExists,
  saveFailureMessage,
  sessionExpiredFailure,
  unwrapApiResult,
} from "@/lib/api-client";
import { isolate } from "@/lib/bidi";
import {
  cruiseLabel,
  cruiseOptions,
  defaultCruiseSetting,
  pruneOptions,
} from "@/lib/cruise-settings";
import { closeErrorToast, showSessionToast } from "@/lib/error-toast";
import { useLateFailure, useReportPending } from "@/lib/use-dialog-request";
import { useRefusedField } from "@/lib/use-refused-field";
import { useSessionMutation } from "@/lib/use-session-mutation";
import { useWriteBlock } from "@/lib/use-write-block";

const TOAST_ID = "save:cruise";

// for a failure which comes when the page is gone, with its dialog
function lateFailureMessage(error: unknown, registration: string): string {
  const subject = `the cruise settings of ${isolate(registration)}`;
  if (isUnanswered(error)) {
    return `The change of ${subject} may have been saved. Check it in Profiles.`;
  }
  if (isApiErrorStatus(error, 401)) {
    return sessionExpiredFailure(`The change of ${subject}`, "made", "change");
  }
  if (isGone(error)) {
    return noLongerExists(isolate(registration), "nothing was saved");
  }
  return `Could not save ${subject}. ${explainErrorCode(error) ?? "Try it again in Profiles."}`;
}

// the preferred cruise settings of an aircraft, which add no revision
export function CruiseDialog({
  registration,
  types,
  onClose,
  onReload,
}: {
  // as it was when the dialog was opened, so that a read meanwhile moves no draft
  registration: RegistrationDetail | null;
  types: readonly AircraftTypeDetail[];
  onClose: () => void;
  onReload: () => void;
}) {
  const [isPending, setIsPending] = useState(false);

  return (
    <Dialog
      open={registration !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen && !isPending) {
          onClose();
        }
      }}
    >
      {registration ? (
        <CruiseDialogBody
          key={registration.id}
          registration={registration}
          type={types.find(({ id }) => id === registration.type_id)}
          onClose={onClose}
          onReload={onReload}
          onPendingChange={setIsPending}
        />
      ) : null}
    </Dialog>
  );
}

const FIELD_IDS = { perf_options: "cruise-choice" };

function CruiseDialogBody({
  registration,
  type,
  onClose,
  onReload,
  onPendingChange,
}: {
  registration: RegistrationDetail;
  type: AircraftTypeDetail | undefined;
  onClose: () => void;
  onReload: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  // undefined while unchanged
  const [choice, setChoice] = useState<PerfOptions | null>();
  const reportLateFailure = useLateFailure();
  const writeBlock = useWriteBlock("save");
  const mutation = useSessionMutation<unknown, PerfOptions | null>({
    mutationFn: async (value) =>
      unwrapApiResult(
        await setRegistrationPerfOptions({
          path: { id: registration.id },
          body: { perf_options: value },
        }),
      ),
    onMutate: () => closeErrorToast(TOAST_ID),
    onSuccess: () => {
      onReload();
      showSessionToast(`Saved the cruise settings of ${isolate(registration.registration)}`);
      onClose();
    },
    onError: (error) => {
      // only then may the lists be other than those which the dialog shows
      if (
        isGone(error) ||
        isUnanswered(error) ||
        extractValidationMessages(error).some(({ code }) => code === "unknown_cruise_setting")
      ) {
        onReload();
      }
      reportLateFailure(TOAST_ID, error, () =>
        lateFailureMessage(error, registration.registration),
      );
    },
  });
  useReportPending(mutation.isPending, onPendingChange);
  useRefusedField(extractValidationMessages(mutation.error), FIELD_IDS);

  const options = cruiseOptions(type);
  const value = choice === undefined ? registration.preferred_perf_options : choice;
  const fallback = defaultCruiseSetting(type);

  return (
    <DialogContent className="sm:max-w-md" showCloseButton={!mutation.isPending}>
      <DialogHeader>
        <DialogTitle>
          Cruise settings of <bdi>{registration.registration}</bdi>
        </DialogTitle>
        <DialogDescription>
          New flights start with these. Choose up to 3, one of them the default. Saving does not
          make the aircraft unverified. Changing this changes no flight.
        </DialogDescription>
      </DialogHeader>
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate(pruneOptions(value, type ? options : undefined));
        }}
      >
        <LockedFields isLocked={mutation.isPending}>
          <DialogBody className="flex flex-col gap-3">
            {value ? null : (
              <RouteNote
                title="None chosen"
                text={
                  fallback
                    ? `Flights use the type's default, ${cruiseLabel(fallback.default, options)}.`
                    : "The type has no default, so flights use its default cruise speed."
                }
              />
            )}
            <div id="cruise-choice">
              <CruiseChecklist options={options} value={value} onChange={setChoice} />
            </div>
          </DialogBody>
          {mutation.error ? (
            <DialogError>
              <p className="font-semibold">
                {isGone(mutation.error)
                  ? noLongerExists("This aircraft", "nothing was saved")
                  : saveFailureMessage(mutation.error, "Could not save the cruise settings.")}
              </p>
              <MessageList messages={extractValidationMessages(mutation.error)} />
            </DialogError>
          ) : null}
          <WriteBlockReason id="cruise-save-block" reason={writeBlock} inDialog />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={onClose}
              className="min-h-11"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              aria-describedby={writeBlock ? "cruise-save-block" : undefined}
              // without a change the cached value could replace one saved elsewhere
              disabled={writeBlock !== null || choice === undefined || mutation.isPending}
              className="min-h-11 font-semibold"
            >
              {mutation.isPending ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </LockedFields>
      </form>
    </DialogContent>
  );
}
