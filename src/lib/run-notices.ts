// The notices of a flight without a briefing.
import type { BriefingJob } from "@/api";
import { describeProgress } from "@/components/aviation/run-state";
import { goneAerodromeMessage, type UnknownReason } from "@/lib/briefing-runs";
import { isActiveRun, isFailedRun } from "@/lib/briefing-trust";

export const SLOW_RUN_TITLE = "Taking longer than expected";
export const SLOW_RUN_DETAIL = "You can leave this page; the check continues.";

const UNKNOWN_CHECK = {
  silent: "The server has not confirmed the check for 2 minutes. It may still finish.",
  overdue: "The check should have ended by now, but the server has not reported a result.",
} as const satisfies Record<UnknownReason, string>;

const FLIGHT_CHANGED = "The flight was changed, so the previous briefing no longer applies.";
// also true for a flight whose briefing a change removed
const NO_BRIEFING = "There is no briefing for this flight.";
const NO_CHANGED_BRIEFING = "There is no briefing for the changed flight yet.";

export function firstRunNotice(
  job: BriefingJob | null,
  unknown: UnknownReason | null,
  isSlow: boolean,
  aerodrome: string | null | undefined,
  // the flight was changed elsewhere and has not been read since
  isUnread: boolean,
) {
  // a later retry has the trigger `refresh` and the usual texts
  const isChange = job?.trigger === "edit" || isUnread;
  // of a run after the change nobody knows yet whether an earlier one brought a briefing
  const missing =
    job?.trigger === "edit" ? NO_CHANGED_BRIEFING : isUnread ? FLIGHT_CHANGED : NO_BRIEFING;
  if (isActiveRun(job)) {
    const progress = job ? describeProgress(job.progress) : null;
    const changed = isChange ? ` ${FLIGHT_CHANGED}` : "";
    if (unknown) {
      return { title: "Result unknown", detail: `${UNKNOWN_CHECK[unknown]}${changed}` };
    }
    if (isSlow) {
      return { title: SLOW_RUN_TITLE, detail: `${progress}${changed} ${SLOW_RUN_DETAIL}` };
    }
    // the count of the stations says the progress once there are any
    const isCounted = Boolean(job?.progress.stations.length);
    const detail = isChange
      ? [FLIGHT_CHANGED, isCounted ? null : progress].filter(Boolean).join(" ")
      : progress;
    return { title: "Checking weather", detail };
  }
  if (job?.state === "canceled") {
    return { title: "Check canceled", detail: missing };
  }
  if (isFailedRun(job)) {
    const isGoneAerodrome = job?.error_code === "aerodrome_not_found";
    if (isChange) {
      const reason = isGoneAerodrome ? `${goneAerodromeMessage(aerodrome)} ` : "";
      return { title: "Could not check the weather", detail: `${reason}${missing}` };
    }
    return {
      title: "Could not check",
      detail: `${
        isGoneAerodrome ? goneAerodromeMessage(aerodrome) : "The check did not finish."
      } ${NO_BRIEFING}`,
    };
  }
  return { title: "No briefing yet", detail: "Run a weather check to get a briefing." };
}

interface ReadState {
  isLoading: boolean;
  hasFailed: boolean;
  isOffline: boolean;
  isSessionExpired: boolean;
}

// what helps where a briefing is not being read; null while it is, or is about to be
export function describeStuckRead(read: ReadState): string | null {
  if (read.isLoading) {
    return null;
  }
  if (read.isSessionExpired) {
    return "Sign in again, then load it.";
  }
  if (read.isOffline) {
    return "Reconnect, then load it again.";
  }
  return read.hasFailed ? "Load it again." : null;
}

// for a briefing which the server has and the page does not
export function loadingNotice(job: BriefingJob | null, isUnread: boolean, read: ReadState) {
  const help = describeStuckRead(read);
  const loaded = job?.state === "succeeded" ? "Check finished" : "Loading the briefing";
  return {
    title: help ? "Could not load the briefing" : loaded,
    detail: [isUnread ? FLIGHT_CHANGED : null, help ?? "Loading the briefing..."]
      .filter(Boolean)
      .join(" "),
  };
}

// after a change made elsewhere, until the flight has been read
export const UNREAD_DETAILS = "The flight details shown may be from before the change.";
