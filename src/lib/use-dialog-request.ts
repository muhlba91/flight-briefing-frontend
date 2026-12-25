// Shared by the dialogs and forms which send a request: a pending one keeps its dialog open, and a
// failure which comes when its form or page is not shown is still said.
import { type RefObject, useEffect, useRef } from "react";

import { SessionEndedError } from "@/lib/briefing-runs";
import { closeErrorToast, showErrorToast } from "@/lib/error-toast";

// tells the dialog around the one which sends whether it may be closed
export function useReportPending(isPending: boolean, onPendingChange: (pending: boolean) => void) {
  useEffect(() => {
    onPendingChange(isPending);
    return () => onPendingChange(false);
  }, [isPending, onPendingChange]);
}

// whether the page was left, which an answer can outlast
export function useWasLeft(): RefObject<boolean> {
  const wasLeft = useRef(false);
  useEffect(() => {
    wasLeft.current = false;
    return () => {
      wasLeft.current = true;
    };
  }, []);
  return wasLeft;
}

// for a failure which comes when the form is not shown: its page was left, or its tab is inactive.
// Returns true when the page is gone. A failure after a sign-out or a change of user stays silent
export function useLateFailure(
  isHidden = false,
): (id: string, error: unknown, describe: () => string) => boolean {
  const wasLeft = useWasLeft();
  const saidWhileHidden = useRef<string | null>(null);
  // shown again, the form says its failure itself
  useEffect(() => {
    if (!isHidden && saidWhileHidden.current) {
      closeErrorToast(saidWhileHidden.current);
      saidWhileHidden.current = null;
    }
  }, [isHidden]);
  return (id, error, describe) => {
    // the banner of an expired session does not say what was lost, so a 401 is reported too
    if ((wasLeft.current || isHidden) && !(error instanceof SessionEndedError)) {
      showErrorToast(id, describe());
      saidWhileHidden.current = wasLeft.current ? null : id;
    }
    return wasLeft.current;
  };
}
