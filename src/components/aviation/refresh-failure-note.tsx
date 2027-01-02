import { TriangleAlert } from "lucide-react";
import type { Ref } from "react";

import type { RefreshFailure } from "@/api";
import { describeRefreshCause } from "@/lib/briefing-runs";
import { type TimeDisplay, tryFormatSinceToday } from "@/lib/time";

interface RefreshFailureNoteProps {
  failure: RefreshFailure;
  // the oldest fetch of the shown briefing, which may have none
  reportsAt: string | null | undefined;
  briefedAt: string | null | undefined;
  // on the server's clock; a time of another day has its date
  nowMs: number;
  timeDisplay: TimeDisplay;
  etdUtc?: string | null;
}

function describeData(
  { reportsAt, briefedAt, nowMs, timeDisplay, etdUtc }: RefreshFailureNoteProps,
  subject: string,
): string | null {
  if (reportsAt) {
    return `${subject} from ${tryFormatSinceToday(reportsAt, nowMs, timeDisplay, etdUtc)}, newer ones may exist.`;
  }
  return briefedAt
    ? `This briefing was made at ${tryFormatSinceToday(briefedAt, nowMs, timeDisplay, etdUtc)}, newer reports may exist.`
    : null;
}

function describeTitle({ failure, nowMs, timeDisplay, etdUtc }: RefreshFailureNoteProps): string {
  return `Refresh failed at ${tryFormatSinceToday(failure.failed_at, nowMs, timeDisplay, etdUtc)}.`;
}

// the warning box of the flight page. Its tone is apart from the rating colors, as it rates nothing
export function RefreshFailureNotice({
  ref,
  canRetry,
  ...props
}: RefreshFailureNoteProps & {
  ref?: Ref<HTMLDivElement>;
  // whether trying again can help
  canRetry: boolean;
}) {
  const data = describeData(props, "This briefing uses reports");
  return (
    <div
      ref={ref}
      tabIndex={-1}
      data-slot="refresh-failure"
      className="flex gap-2.5 rounded-xl border-[1.5px] border-warning-border bg-warning-bg px-4 py-3 text-xs text-foreground shadow-card focus:outline-2 focus:outline-ring"
    >
      <TriangleAlert className="size-5 shrink-0 text-warning-text" aria-hidden="true" />
      <div className="min-w-0 space-y-0.5">
        <p className="text-[13px] font-bold text-warning-text">
          {`${describeTitle(props)} ${describeRefreshCause(props.failure.error_code)}`}
        </p>
        {data ? <p>{data}</p> : null}
        <p>
          {canRetry
            ? "Try again in a minute or use the official briefing."
            : "Use the official briefing."}
        </p>
      </div>
    </div>
  );
}

// the two lines below a list row, inside its link
export function RefreshFailureRowNote(props: RefreshFailureNoteProps) {
  const data = describeData(props, "Reports");
  return (
    <div
      data-slot="refresh-failure"
      className="flex gap-1.5 pr-3 pb-2.5 pl-6 text-xs text-foreground"
    >
      <TriangleAlert className="mt-0.5 size-[15px] shrink-0 text-warning-text" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-bold">{describeTitle(props)}</p>
        {data ? <p>{data}</p> : null}
      </div>
    </div>
  );
}
