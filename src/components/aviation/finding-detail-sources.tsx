import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { serverNowMs } from "@/lib/api-client";
import { describeExpected, type TimeDisplay } from "@/lib/time";

import {
  formatDistanceElev,
  formatInputStatus,
  formatStationCategory,
  formatValidity,
  orderTafsByValidity,
  type StationGapItem,
  stationOf,
  tryFormatAge,
  tryFormatTime,
} from "./finding-detail-values";
import type { SnapshotInput } from "./types";

const COPIED_SHOWN_MS = 1_800;

function VerbatimPayloadBlock({
  input,
  validity,
}: {
  input: SnapshotInput;
  validity: string | null;
}) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const resetTimerRef = useRef<number | undefined>(undefined);
  // counted on every click and on unmount, so that only the last one is heard
  const clickRef = useRef(0);

  useEffect(
    () => () => {
      clickRef.current += 1;
      window.clearTimeout(resetTimerRef.current);
    },
    [],
  );

  if (!input.payload) {
    return null;
  }

  const payload = input.payload;
  const station = stationOf(input);

  const handleCopy = async () => {
    clickRef.current += 1;
    const click = clickRef.current;
    window.clearTimeout(resetTimerRef.current);
    setCopy("idle");
    try {
      // without a secure context there is no clipboard, which fails here too
      await navigator.clipboard.writeText(payload);
    } catch {
      if (clickRef.current === click) {
        setCopy("failed");
      }
      return;
    }
    if (clickRef.current === click) {
      setCopy("copied");
      resetTimerRef.current = window.setTimeout(() => setCopy("idle"), COPIED_SHOWN_MS);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs font-semibold text-muted-foreground">
          {`${station} ${input.source.toUpperCase()}${validity ? ` · Valid ${validity}` : ""}`}
        </span>
        <Button
          type="button"
          variant="ghost"
          onClick={() => void handleCopy()}
          aria-label={`Copy ${station} ${input.source.toUpperCase()}${
            validity ? ` valid ${validity}` : ""
          } source text`}
          className="min-h-11 gap-1.5 px-2.5 text-xs font-semibold text-primary hover:bg-accent hover:text-accent-foreground"
        >
          {copy === "copied" ? (
            <>
              <Check className="size-3.5" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="size-3.5" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </Button>
      </div>
      {/* there from the start, so that what is put in is announced */}
      <p
        role="status"
        className={copy === "failed" ? "text-xs font-semibold text-destructive" : "sr-only"}
      >
        {copy === "copied" ? "Copied" : null}
        {copy === "failed" ? "Could not copy. Select the text to copy it." : null}
      </p>
      <pre className="overflow-x-auto rounded-lg border border-border bg-surface-subtle p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-foreground">
        {payload}
      </pre>
    </div>
  );
}

interface FindingDetailSourcesProps {
  stationGaps: readonly StationGapItem[];
  contributingInputs: readonly SnapshotInput[];
  deviceNow: Date;
  timeDisplay: TimeDisplay;
  // a time of another day than the departure has its date
  etdUtc?: string | null;
}

export function FindingDetailSources({
  stationGaps,
  contributingInputs,
  deviceNow,
  timeDisplay,
  etdUtc,
}: FindingDetailSourcesProps) {
  const orderedInputs = orderTafsByValidity(contributingInputs);
  const verbatimInputs = orderedInputs.filter(
    (input) => typeof input.payload === "string" && input.payload.trim().length > 0,
  );

  return (
    <>
      {stationGaps.length > 0 ? (
        <section className="space-y-2 border-t border-border-soft pt-3">
          <h3 className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">
            Station gaps & substitution
          </h3>
          <ul className="space-y-2">
            {stationGaps.map((gap) => (
              <li
                key={gap.key}
                className="rounded-lg border border-border-soft bg-surface-subtle px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-foreground">
                    {`${gap.station} ${gap.source}`}
                  </span>
                  <span className="rounded-full border border-border-strong bg-card px-2 py-0.5 text-[11px] font-semibold text-foreground">
                    {formatInputStatus(gap.status)}
                  </span>
                </div>
                <p className="mt-1 text-muted-foreground">{gap.reason}</p>
                {gap.substitute ? (
                  <p className="mt-0.5 font-mono text-[11px] text-foreground">
                    {`Substitute: ${gap.substitute}`}
                  </p>
                ) : null}
                {gap.status === "not_yet_available" && gap.expectedAt ? (
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                    {`Expected ${describeExpected(gap.expectedAt, serverNowMs(deviceNow.getTime()))} ${tryFormatTime(gap.expectedAt, timeDisplay, etdUtc)}`}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {contributingInputs.length > 0 ? (
        <section className="space-y-2 border-t border-border-soft pt-3">
          <h3 className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">
            Stations and sources
          </h3>
          <div className="overflow-x-auto rounded-lg border border-border-soft">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border-soft bg-surface-subtle text-[11px] font-bold text-muted-foreground">
                  <th className="px-2.5 py-2">Station</th>
                  <th className="px-2.5 py-2">Report</th>
                  <th className="px-2.5 py-2">Dist / elev</th>
                  <th className="px-2.5 py-2">Age</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-soft">
                {orderedInputs.map((input) => {
                  const station = stationOf(input);
                  const hasReportData = input.status === "ok" || input.status === "stale";
                  const reportTime = hasReportData
                    ? tryFormatTime(input.issued_at, timeDisplay, etdUtc)
                    : "-";
                  const issuedAge = hasReportData ? tryFormatAge(input.issued_at, deviceNow) : null;
                  const fetchedAge = hasReportData
                    ? tryFormatAge(input.fetched_at, deviceNow)
                    : null;
                  const showSecondaryFetch = Boolean(
                    issuedAge && fetchedAge && fetchedAge !== issuedAge,
                  );

                  const validity = formatValidity(input, orderedInputs, timeDisplay, etdUtc);

                  return (
                    <tr key={input.id}>
                      <td className="px-2.5 py-2 align-top">
                        <div className="font-mono font-semibold text-foreground">{station}</div>
                        {input.station_category ? (
                          <div className="text-[11px] text-muted-foreground">
                            {formatStationCategory(input.station_category)}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2 align-top font-mono text-foreground">
                        <div>{input.source.toUpperCase()}</div>
                        {input.status !== "ok" ? (
                          <div className="font-sans text-[11px] font-semibold text-muted-foreground">
                            {formatInputStatus(input.status)}
                          </div>
                        ) : null}
                        <div className="text-[11px] text-muted-foreground">{reportTime}</div>
                        {/* never to be taken for the station's current report */}
                        {input.carried_over || input.held ? (
                          <div className="font-sans text-[11px] font-semibold text-foreground">
                            {input.carried_over ? "Not fetched now" : "Earlier report"}
                          </div>
                        ) : null}
                        {validity ? (
                          <div className="text-[11px] font-semibold text-muted-foreground">
                            {`Valid ${validity}`}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2 align-top font-mono text-muted-foreground">
                        {formatDistanceElev(input)}
                      </td>
                      <td className="px-2.5 py-2 align-top whitespace-nowrap text-muted-foreground">
                        {issuedAge ? (
                          <>
                            <div>{issuedAge}</div>
                            {showSecondaryFetch ? (
                              <div className="text-[11px]">
                                {fetchedAge === "device clock behind server"
                                  ? fetchedAge
                                  : `fetched ${fetchedAge}`}
                              </div>
                            ) : null}
                          </>
                        ) : fetchedAge ? (
                          <div>
                            {fetchedAge === "device clock behind server"
                              ? fetchedAge
                              : `fetched ${fetchedAge}`}
                          </div>
                        ) : (
                          <span>-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {verbatimInputs.length > 0 ? (
        <section className="space-y-2.5 border-t border-border-soft pt-3">
          <h3 className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">
            Verbatim source text
          </h3>
          <div className="space-y-3">
            {verbatimInputs.map((input) => (
              <VerbatimPayloadBlock
                key={input.id}
                input={input}
                validity={formatValidity(input, orderedInputs, timeDisplay, etdUtc)}
              />
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
