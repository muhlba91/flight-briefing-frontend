import { useState } from "react";

// a read without data drops its error as soon as it is tried again, which would take the message
// and its button away until the answer
export function useLoadError(query: {
  data: unknown;
  error: unknown;
  errorUpdatedAt: number;
  isFetching: boolean;
}): unknown {
  const [last, setLast] = useState<{ error: unknown; at: number } | null>(null);
  if (query.error !== null && (query.error !== last?.error || query.errorUpdatedAt !== last?.at)) {
    setLast({ error: query.error, at: query.errorUpdatedAt });
  }
  if (query.data !== undefined || query.error !== null) {
    return query.error;
  }
  // the time tells the failure of this read from one of another key
  return query.isFetching && last?.at === query.errorUpdatedAt ? last.error : null;
}
