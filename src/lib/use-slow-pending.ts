import { useEffect, useState } from "react";

import { SLOW_REQUEST_NOTICE_MS } from "@/lib/api-client";

export function useSlowPendingNotice(
  isPending: boolean,
  delayMs = SLOW_REQUEST_NOTICE_MS,
  startedAtMs?: number | null,
): boolean {
  const [prevPending, setPrevPending] = useState(isPending);
  const [prevStartedAt, setPrevStartedAt] = useState(startedAtMs ?? null);
  const [isSlow, setIsSlow] = useState(false);

  const normalizedStartedAt = startedAtMs ?? null;
  if (prevPending !== isPending || prevStartedAt !== normalizedStartedAt) {
    setPrevPending(isPending);
    setPrevStartedAt(normalizedStartedAt);
    if (isSlow) {
      setIsSlow(false);
    }
  }

  useEffect(() => {
    if (!isPending) {
      return;
    }
    const elapsed =
      normalizedStartedAt !== null ? Math.max(0, Date.now() - normalizedStartedAt) : 0;
    const remaining = Math.max(0, delayMs - elapsed);
    const timerId = window.setTimeout(() => {
      setIsSlow(true);
    }, remaining);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [isPending, delayMs, normalizedStartedAt]);

  return isPending && isSlow;
}
