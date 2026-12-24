import { useEffect, useState } from "react";

import { SLOW_REQUEST_NOTICE_MS } from "@/lib/api-client";

export function useSlowPendingNotice(
  isPending: boolean,
  delayMs = SLOW_REQUEST_NOTICE_MS,
): boolean {
  const [prevPending, setPrevPending] = useState(isPending);
  const [isSlow, setIsSlow] = useState(false);

  if (prevPending !== isPending) {
    setPrevPending(isPending);
    if (isSlow) {
      setIsSlow(false);
    }
  }

  useEffect(() => {
    if (!isPending) {
      return;
    }
    const timerId = window.setTimeout(() => {
      setIsSlow(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [isPending, delayMs]);

  return isPending && isSlow;
}
