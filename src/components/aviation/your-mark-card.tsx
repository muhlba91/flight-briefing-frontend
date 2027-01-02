import { cn } from "cn";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { serverNowMs } from "@/lib/api-client";
import { focusAlertIfSafe } from "@/lib/focus";
import { type TimeDisplay, tryFormatSinceToday } from "@/lib/time";

type MarkPendingAction = "mark" | "unmark" | null;

interface YourMarkCardProps {
  briefedAt?: string | null;
  isMarkedForLatest: boolean;
  isOffline?: boolean;
  isSessionExpired?: boolean;
  isPending?: boolean;
  pendingAction?: MarkPendingAction;
  isSlowPending?: boolean;
  errorMessage?: string | null;
  timeDisplay?: TimeDisplay;
  etdUtc?: string | null;
  // when an earlier briefing was marked, of which no rating differs
  unchangedSince?: string | null;
  onMark: () => void;
  onUnmark?: () => void;
  className?: string;
}

export function YourMarkCard({
  briefedAt = null,
  isMarkedForLatest,
  isOffline = false,
  isSessionExpired = false,
  isPending = false,
  pendingAction = null,
  isSlowPending = false,
  errorMessage = null,
  timeDisplay = "utc",
  etdUtc,
  unchangedSince = null,
  onMark,
  onUnmark,
  className,
}: YourMarkCardProps) {
  const statusRef = useRef<HTMLDivElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const markButtonRef = useRef<HTMLButtonElement | null>(null);
  const unmarkButtonRef = useRef<HTMLButtonElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const wasPendingRef = useRef(false);

  const formattedBriefedAt = briefedAt
    ? tryFormatSinceToday(briefedAt, serverNowMs(), timeDisplay, etdUtc)
    : null;
  const formattedUnchanged = unchangedSince
    ? tryFormatSinceToday(unchangedSince, serverNowMs(), timeDisplay, etdUtc)
    : null;

  const resolvedPendingAction: MarkPendingAction =
    pendingAction ?? (isPending ? (isMarkedForLatest ? "unmark" : "mark") : null);
  const effectivePending = resolvedPendingAction !== null;
  const isMarking = resolvedPendingAction === "mark";
  const isUnmarking = resolvedPendingAction === "unmark";

  const actionsDisabled = isOffline || isSessionExpired || effectivePending;
  const disabledMessage = isOffline
    ? "Marking requires an internet connection"
    : isSessionExpired
      ? "Sign in again to update your mark"
      : null;

  const pendingStatusText = isSlowPending
    ? "Still working, this can take up to 30 seconds."
    : isUnmarking
      ? "Removing mark..."
      : "Marking...";

  useEffect(() => {
    if (effectivePending) {
      wasPendingRef.current = true;
      focusAlertIfSafe(statusRef.current);
      return;
    }
    if (!wasPendingRef.current) {
      return;
    }
    wasPendingRef.current = false;
    if (errorMessage) {
      focusAlertIfSafe(errorRef.current);
      return;
    }
    const nextAction = isMarkedForLatest ? unmarkButtonRef.current : markButtonRef.current;
    if (nextAction && !nextAction.disabled) {
      focusAlertIfSafe(nextAction);
    } else {
      focusAlertIfSafe(headingRef.current);
    }
  }, [effectivePending, errorMessage, isMarkedForLatest]);

  return (
    <section
      data-slot="your-mark-card"
      aria-label="Your mark"
      className={cn(
        "space-y-3 rounded-xl border border-border-soft bg-card p-4 shadow-card",
        className,
      )}
    >
      <div className="space-y-1">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase focus:outline-none"
        >
          Your mark
        </h2>
        <p className="text-xs text-muted-foreground">
          Record when you have reviewed this briefing so later weather changes are highlighted.
        </p>
      </div>

      <div className="space-y-2">
        {isMarkedForLatest && formattedBriefedAt ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-surface-subtle px-3.5 py-2">
            <span className="font-mono text-sm font-semibold text-foreground">
              {`Briefed at ${formattedBriefedAt}`}
            </span>
            {onUnmark ? (
              <Button
                ref={unmarkButtonRef}
                type="button"
                variant="ghost"
                disabled={actionsDisabled}
                onClick={onUnmark}
                className="min-h-11 gap-1.5 px-3 text-sm font-semibold text-primary hover:bg-accent hover:text-accent-foreground"
              >
                {isUnmarking ? (
                  <RefreshCw
                    className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : null}
                <span>{isUnmarking ? "Removing mark..." : "Unmark"}</span>
              </Button>
            ) : null}
          </div>
        ) : (
          <Button
            ref={markButtonRef}
            type="button"
            disabled={actionsDisabled}
            onClick={onMark}
            className="min-h-11 w-full gap-1.5 text-sm font-semibold"
          >
            {isMarking ? (
              <RefreshCw
                className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : null}
            <span>{isMarking ? "Marking..." : "Briefed, going with this"}</span>
          </Button>
        )}

        {formattedUnchanged && !isMarkedForLatest ? (
          <p className="text-xs text-muted-foreground">
            {`Marked at ${formattedUnchanged}. No rating changed since.`}
          </p>
        ) : null}

        {effectivePending ? (
          <div
            ref={statusRef}
            tabIndex={-1}
            role="status"
            className={
              isSlowPending
                ? "flex items-center gap-2 rounded-lg border border-info-border/60 bg-info-bg px-3 py-2 text-xs font-semibold text-foreground focus:outline-2 focus:outline-ring"
                : "sr-only"
            }
          >
            {isSlowPending ? (
              <RefreshCw
                className="size-3.5 shrink-0 animate-spin text-info-icon motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : null}
            <span>{pendingStatusText}</span>
          </div>
        ) : null}

        {!effectivePending && errorMessage ? (
          <div
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive focus:outline-2 focus:outline-ring"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="font-semibold">{errorMessage}</span>
          </div>
        ) : null}

        {disabledMessage ? (
          <p className="text-xs text-muted-foreground">{disabledMessage}</p>
        ) : null}
      </div>
    </section>
  );
}
