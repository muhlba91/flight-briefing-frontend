// What the dialogs which send a request share: a pending one keeps them open, and no failure goes unseen.
import { type RefObject, useEffect, useRef } from "react";

import { toast } from "@/components/ui/toast";
import { isApiErrorStatus } from "@/lib/api-client";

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

// for a failure which comes when the page, with its dialog, was left; returns false while it is there.
// A failure after a change of user never gets here, the mutations drop it
export function useLateFailure(): (error: unknown, describe: () => string) => boolean {
  const wasLeft = useWasLeft();
  return (error, describe) => {
    if (!wasLeft.current) {
      return false;
    }
    // the session handling says a 401
    if (!isApiErrorStatus(error, 401)) {
      toast.add({ title: describe(), type: "error" });
    }
    return true;
  };
}
