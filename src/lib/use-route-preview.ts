import { useEffect, useRef, useState } from "react";

import { previewRoute, type RoutePreview, type RoutePreviewRequest } from "@/api";
import { unwrapApiResult } from "@/lib/api-client";
import { inSession, SessionEndedError } from "@/lib/briefing-runs";

interface RoutePreviewState {
  // the last one which came, also while another is asked for or after it failed
  preview: RoutePreview | null;
  isUpdating: boolean;
  error: unknown;
}

const IDLE: RoutePreviewState = { preview: null, isUpdating: false, error: null };

// not a query, so that the files stay out of the cache
export function useRoutePreview(
  onAnswer: (preview: RoutePreview, body: RoutePreviewRequest) => void,
  // a body which it returns is asked for in place of the refused one
  onFailure: (
    error: unknown,
    body: RoutePreviewRequest,
    hadPreview: boolean,
  ) => RoutePreviewRequest | undefined,
) {
  const [state, setState] = useState<RoutePreviewState>(IDLE);
  const controllerRef = useRef<AbortController | null>(null);
  const hasPreviewRef = useRef(false);

  // an answer which comes after the page was left is not heard
  useEffect(
    () => () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    },
    [],
  );

  // a retry keeps the failure until its answer, and with it the message and its button
  const request = async (body: RoutePreviewRequest, { isRetry = false } = {}) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState((previous) => ({
      ...previous,
      isUpdating: true,
      error: isRetry ? previous.error : null,
    }));
    try {
      const preview = unwrapApiResult(
        await inSession(previewRoute({ body, signal: controller.signal })),
      );
      // only the answer to the last request counts, also when an earlier one comes later
      if (controllerRef.current === controller && !controller.signal.aborted) {
        hasPreviewRef.current = true;
        setState({ preview, isUpdating: false, error: null });
        onAnswer(preview, body);
      }
    } catch (error) {
      const isLast = controllerRef.current === controller && !controller.signal.aborted;
      if (isLast && !(error instanceof SessionEndedError)) {
        setState((previous) => ({ ...previous, isUpdating: false, error }));
        const next = onFailure(error, body, hasPreviewRef.current);
        if (next) {
          void request(next);
        }
      }
    }
  };

  const reset = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    hasPreviewRef.current = false;
    setState(IDLE);
  };

  // as of now, also for a caller which has waited since it rendered
  const hasAnswer = () => hasPreviewRef.current;

  return { ...state, request, reset, hasAnswer };
}
