import { Link } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, WifiOff, X } from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { isolate } from "@/lib/bidi";
import {
  quickCheckSubmit,
  registerSubmitBanner,
  routeSubmit,
  useQuickCheckSubmitState,
  useRouteSubmitState,
} from "@/lib/flight-submit";

interface FlightSubmitBannerProps {
  activePath: string;
}

function StartedNotice({
  label,
  flightId,
  dismissLabel,
  onDismiss,
}: {
  label: string;
  flightId: string;
  dismissLabel: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-info-border/60 bg-info-bg px-4 py-2.5 text-xs text-foreground shadow-card"
    >
      <div className="flex min-w-0 items-center gap-2">
        <CheckCircle2 className="size-4 shrink-0 text-info-icon" aria-hidden="true" />
        <span className="min-w-0 font-semibold wrap-anywhere">{`Weather check started for ${isolate(label)}.`}</span>
      </div>
      <div className="flex items-center gap-2">
        <Link
          to="/flights/$flightId"
          params={{ flightId }}
          onClick={() => onDismiss()}
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
        >
          Open flight
        </Link>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={dismissLabel}
          onClick={() => onDismiss()}
          className="min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export function FlightSubmitBanner({ activePath }: FlightSubmitBannerProps) {
  const routeState = useRouteSubmitState();

  useEffect(() => registerSubmitBanner(), []);

  // of a route only the start is said here: its failure is a toast
  return (
    <>
      {routeState.status === "succeeded" && routeState.createdFlightId ? (
        <StartedNotice
          label={routeState.createdFlightTitle ?? "the route"}
          flightId={routeState.createdFlightId}
          dismissLabel="Dismiss route notice"
          onDismiss={routeSubmit.dismiss}
        />
      ) : null}
      <QuickCheckNotice activePath={activePath} />
    </>
  );
}

function QuickCheckNotice({ activePath }: FlightSubmitBannerProps) {
  const submitState = useQuickCheckSubmitState();

  if (submitState.status === "succeeded" && submitState.createdFlightId) {
    const label =
      submitState.createdFlightTitle ??
      (submitState.icao ? `Quick check: ${submitState.icao}` : "Quick check");

    return (
      <StartedNotice
        label={label}
        flightId={submitState.createdFlightId}
        dismissLabel="Dismiss quick check notice"
        onDismiss={quickCheckSubmit.dismiss}
      />
    );
  }

  if (
    activePath === "/quick-check" ||
    (submitState.status !== "timed_out" &&
      submitState.status !== "unanswered" &&
      submitState.status !== "failed" &&
      submitState.status !== "offline_aborted")
  ) {
    return null;
  }

  const subject = submitState.icao ? `Quick check for ${submitState.icao}` : "Quick check";

  let heading: string;
  let detail: string;
  let actionLabel: string;
  if (submitState.status === "timed_out" || submitState.status === "unanswered") {
    heading =
      submitState.status === "timed_out"
        ? `${subject} timed out, so the result is unknown.`
        : `${subject} got no answer, so the result is unknown.`;
    detail = "The server may still have created it. Check Quick Check before retrying.";
    actionLabel = "Check Quick Check";
  } else if (submitState.status === "offline_aborted") {
    heading = `${subject}: connection dropped while creating it, so the result is unknown.`;
    detail = submitState.reconnectedAfterOfflineAbort
      ? "Back online. Check Quick Check before retrying."
      : "The server may already have created it. Check Quick Check once back online before retrying.";
    actionLabel = "Check Quick Check";
  } else {
    heading = `${subject} failed.`;
    detail = submitState.errorMessage ?? "Could not start the quick check. Please try again.";
    actionLabel = "Open Quick Check";
  }

  const Icon = submitState.status === "offline_aborted" ? WifiOff : AlertCircle;

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive shadow-card"
    >
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="font-semibold">{heading}</p>
          <p className="text-foreground/80">{detail}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Link
          to="/quick-check"
          onClick={() => quickCheckSubmit.dismiss()}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-background px-3.5 text-xs font-semibold text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
        >
          {actionLabel}
        </Link>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Dismiss quick check notice"
          onClick={() => quickCheckSubmit.dismiss()}
          className="min-h-11 min-w-11 text-foreground hover:bg-destructive/15 hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
