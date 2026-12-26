import { cn } from "cn";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { resolveEffectiveFindingRating } from "@/lib/briefing-trust";
import type { TimeDisplay } from "@/lib/time";

import { CeilingSkyLines } from "./ceiling-sky-lines";
import { CrosswindScale } from "./crosswind-scale";
import { DaylightRow } from "./daylight-row";
import { RatingChip } from "./rating-chip";
import { type EffectiveDirection, sortFindingsForDisplay } from "./staleness";
import {
  type Finding,
  getCheckLabel,
  parseCeilingValues,
  parseCrosswindValues,
  readBoolean,
  type SnapshotInput,
} from "./types";
import { RunwayWindDial } from "./wind-dial";

interface AerodromeBlockProps {
  id?: string;
  icao: string;
  // the rating of the aerodrome from a route briefing, instead of the one of its first check
  direction?: EffectiveDirection;
  emptyReason?: string | null;
  name?: string | null;
  roleLabel?: string | null;
  etaLabel?: string | null;
  findings: readonly Finding[];
  inputs: readonly SnapshotInput[];
  deviceNow: Date;
  isClockBehind?: boolean;
  forceStale?: boolean;
  timeDisplay?: TimeDisplay;
  unverifiedAircraft?: boolean;
  noAircraft?: boolean;
  personalLimits?: {
    crosswindKt?: number;
    ceilingFt?: number;
  };
  redLimits?: {
    crosswindKt?: number | null;
    pohCrosswindKt?: number | null;
    ceilingFt?: number;
  };
  onSelectFinding?: (finding: Finding) => void;
  selectedFindingId?: string | null;
  className?: string;
}

function formatInputSourceSummary(
  finding: Finding,
  inputs: readonly SnapshotInput[],
): string | null {
  if (!finding.input_ids || finding.input_ids.length === 0) {
    return null;
  }
  const byId = new Map(inputs.map((input) => [input.id, input]));
  const labels: string[] = [];
  for (const id of finding.input_ids) {
    const input = byId.get(id);
    if (!input) {
      continue;
    }
    const station = input.station_icao ?? input.subject;
    const source = input.source.toUpperCase();
    labels.push(`${station} ${source}`);
  }
  return labels.length > 0 ? labels.join(" / ") : null;
}

export function AerodromeBlock({
  id,
  icao,
  direction,
  emptyReason = null,
  name = null,
  roleLabel = null,
  etaLabel = null,
  findings,
  inputs,
  deviceNow,
  isClockBehind = false,
  forceStale = false,
  timeDisplay = "utc",
  unverifiedAircraft = false,
  noAircraft = false,
  personalLimits,
  redLimits,
  onSelectFinding,
  selectedFindingId = null,
  className,
}: AerodromeBlockProps) {
  const degradeGreenToStale = isClockBehind || forceStale;
  const checkFindings = findings.filter((finding) => finding.kind === "check");
  const noteFindings = findings.filter((finding) => finding.kind === "note");
  const sortedChecks = sortFindingsForDisplay(checkFindings, deviceNow, degradeGreenToStale);

  const effectiveById = new Map(
    sortedChecks.map((finding) => [
      finding.id,
      resolveEffectiveFindingRating(finding, deviceNow, degradeGreenToStale),
    ]),
  );

  const hasNonGreen =
    (direction !== undefined && direction.rating !== "green") ||
    sortedChecks.some((finding) => {
      const effective = effectiveById.get(finding.id);
      return effective?.rating !== null && effective?.rating !== "green";
    });

  // track user toggle alongside non-green state so client-side staleness
  // auto-expands an all-green block without requiring an effect
  const [userToggle, setUserToggle] = useState<{
    forHasNonGreen: boolean;
    open: boolean;
  } | null>(null);
  const isOpen =
    userToggle !== null && userToggle.forHasNonGreen === hasNonGreen
      ? userToggle.open
      : hasNonGreen;

  const crosswindFinding = sortedChecks.find((finding) => finding.check_code === "crosswind");
  const ceilingFinding = sortedChecks.find((finding) => finding.check_code === "ceiling");
  const daylightFinding = sortedChecks.find((finding) => finding.check_code === "daylight");
  const listChecks = sortedChecks.filter((finding) => finding.check_code !== "daylight");

  const parsedCrosswind = crosswindFinding ? parseCrosswindValues(crosswindFinding.values) : null;
  const parsedCeiling = ceilingFinding ? parseCeilingValues(ceilingFinding.values) : null;

  const [inspectedDesignator, setInspectedDesignator] = useState<string | null>(null);

  const runwayEnds = parsedCrosswind?.runwayEnds ?? [];
  const activeRunwayEnd =
    runwayEnds.length > 0
      ? (runwayEnds.find((end) => end.designator === inspectedDesignator) ??
        runwayEnds.find((end) => end.designator === parsedCrosswind?.designator) ??
        runwayEnds[0])
      : null;

  const dialDesignator = activeRunwayEnd?.designator ?? parsedCrosswind?.designator ?? null;
  const dialReciprocal = activeRunwayEnd?.reciprocal ?? parsedCrosswind?.reciprocal ?? null;
  const dialHeading = activeRunwayEnd?.heading_true_deg ?? parsedCrosswind?.headingTrueDeg ?? null;
  const dialHeadingSource =
    activeRunwayEnd?.heading_source ?? parsedCrosswind?.headingSource ?? null;

  const scaleSteadyKt =
    activeRunwayEnd?.steady_crosswind_kt ?? parsedCrosswind?.steadyCrosswindKt ?? null;
  const scaleSteadyDisplayKt =
    activeRunwayEnd?.steady_crosswind_display_kt ??
    parsedCrosswind?.steadyCrosswindDisplayKt ??
    undefined;
  const scaleGustKt =
    activeRunwayEnd?.gust_crosswind_kt ?? parsedCrosswind?.gustCrosswindKt ?? null;
  const scaleGustDisplayKt =
    activeRunwayEnd?.gust_crosswind_display_kt ??
    parsedCrosswind?.gustCrosswindDisplayKt ??
    undefined;

  const effectivePersonalCrosswind =
    parsedCrosswind?.personalLimitKt ?? personalLimits?.crosswindKt ?? null;
  const effectiveRedCrosswind = noAircraft
    ? null
    : (parsedCrosswind?.redLimitKt ?? redLimits?.crosswindKt ?? null);
  const effectivePohCrosswind = noAircraft
    ? null
    : (parsedCrosswind?.pohLimitKt ?? redLimits?.pohCrosswindKt ?? null);

  const effectivePersonalCeiling =
    parsedCeiling?.personalLimitFt ?? personalLimits?.ceilingFt ?? null;
  const effectiveRedCeiling = parsedCeiling?.redLimitFt ?? redLimits?.ceilingFt ?? null;

  const showCrosswindInstrument =
    crosswindFinding !== undefined &&
    dialDesignator !== null &&
    dialHeading !== null &&
    scaleSteadyKt !== null;

  const crosswindEffective = crosswindFinding ? effectiveById.get(crosswindFinding.id) : undefined;
  const ceilingEffective = ceilingFinding ? effectiveById.get(ceilingFinding.id) : undefined;
  const showCeilingInstrument =
    ceilingFinding !== undefined &&
    ceilingEffective?.rating !== null &&
    ceilingEffective?.rating !== undefined;

  const headerHighlightFinding = sortedChecks[0];
  const headerHighlightEffective = headerHighlightFinding
    ? effectiveById.get(headerHighlightFinding.id)
    : undefined;

  const runwaySurface = activeRunwayEnd?.surface ?? parsedCrosswind?.surface ?? null;
  const runwayLengthM = activeRunwayEnd?.length_m ?? parsedCrosswind?.lengthM ?? null;
  const isInspectingAlternateEnd =
    activeRunwayEnd !== null &&
    parsedCrosswind?.designator !== undefined &&
    activeRunwayEnd.designator !== parsedCrosswind.designator;

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={(nextOpen) => {
        setUserToggle({ forHasNonGreen: hasNonGreen, open: nextOpen });
      }}
      id={id}
      data-slot="aerodrome-block"
      data-icao={icao}
      // room for the sticky header when a summary line scrolls here
      className={cn(
        "scroll-mt-48 overflow-hidden rounded-xl border border-border-soft bg-card shadow-card",
        className,
      )}
    >
      <CollapsibleTrigger
        className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={`${roleLabel ? `${roleLabel} ` : ""}${icao}${name ? ` ${name}` : ""}`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            {roleLabel ? (
              <span className="text-[11px] font-bold tracking-[0.06em] text-muted-foreground uppercase">
                {roleLabel}
              </span>
            ) : null}
            <span className="font-mono text-base font-bold text-foreground">{icao}</span>
            {name ? (
              <span dir="auto" className="min-w-0 text-sm wrap-anywhere text-muted-foreground">
                {name}
              </span>
            ) : null}
          </div>
          {etaLabel ? (
            <p className="mt-0.5 font-mono text-xs text-muted-foreground">{etaLabel}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {direction ? (
            <RatingChip
              rating={direction.rating}
              subType={direction.subType}
              exceedsRed={checkFindings.some((finding) => finding.exceeds_red)}
            />
          ) : headerHighlightEffective?.rating ? (
            <RatingChip
              rating={headerHighlightEffective.rating}
              subType={headerHighlightEffective.subType}
              exceedsRed={Boolean(headerHighlightFinding?.exceeds_red)}
            />
          ) : null}
          <ChevronDown
            className={cn(
              "size-4 text-muted-foreground transition-transform duration-150",
              isOpen ? "rotate-180" : "rotate-0",
            )}
            aria-hidden="true"
          />
        </div>
      </CollapsibleTrigger>

      <CollapsibleContent
        className="border-t border-border-soft"
        render={({ style: _ignoredStyle, ...panelProps }) => <div {...panelProps} />}
      >
        {emptyReason ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">{emptyReason}</p>
        ) : null}

        {showCrosswindInstrument || showCeilingInstrument ? (
          <div
            className={cn(
              "mx-3.5 my-3 grid grid-cols-1 gap-3",
              showCrosswindInstrument && showCeilingInstrument && "md:grid-cols-2 md:items-start",
            )}
          >
            {showCrosswindInstrument && crosswindFinding ? (
              <div
                data-slot="crosswind-instrument-well"
                className="w-full max-w-[520px] rounded-xl bg-instrument-bg p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-bold text-foreground">
                      {`RWY ${dialDesignator}`}
                    </span>
                    {isInspectingAlternateEnd && parsedCrosswind?.designator ? (
                      <span className="rounded-full border border-border-strong bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
                        {`Assumed RWY ${parsedCrosswind.designator}`}
                      </span>
                    ) : (
                      <span className="text-xs font-medium text-muted-foreground">Assumed</span>
                    )}
                    {dialHeadingSource === "estimated" ? (
                      <span className="rounded-full border border-border-strong bg-card px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
                        estimated ±7°
                      </span>
                    ) : null}
                  </div>

                  {runwayEnds.length > 1 ? (
                    <fieldset className="m-0 inline-flex rounded-lg border border-border-soft bg-surface-subtle p-0.5">
                      <legend className="sr-only">Inspect runway end</legend>
                      {runwayEnds.map((end) => {
                        const selected = activeRunwayEnd?.designator === end.designator;
                        return (
                          <button
                            key={end.designator}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setInspectedDesignator(end.designator)}
                            className={cn(
                              "min-h-11 min-w-11 cursor-pointer rounded-md px-2.5 font-mono text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                              selected
                                ? "bg-card text-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {end.designator}
                          </button>
                        );
                      })}
                    </fieldset>
                  ) : null}
                </div>

                <div className="mt-2.5 flex flex-col items-center gap-3 sm:flex-row">
                  <RunwayWindDial
                    runwayDesignator={dialDesignator}
                    reciprocalDesignator={dialReciprocal}
                    runwayHeadingTrueDeg={dialHeading}
                    windDirTrueDeg={parsedCrosswind?.windDirTrueDeg ?? null}
                    windSpeedKt={parsedCrosswind?.windSpeedKt ?? null}
                    isCalm={Boolean(parsedCrosswind?.isCalm)}
                    isVariable={Boolean(parsedCrosswind?.isVariable)}
                    varFromDeg={parsedCrosswind?.varFromDeg ?? null}
                    varToDeg={parsedCrosswind?.varToDeg ?? null}
                    headingSource={dialHeadingSource}
                  />
                  <div className="w-full min-w-0 flex-1">
                    <CrosswindScale
                      steadyKt={scaleSteadyKt}
                      steadyDisplayKt={scaleSteadyDisplayKt}
                      gustKt={scaleGustKt}
                      gustDisplayKt={scaleGustDisplayKt}
                      personalLimitKt={effectivePersonalCrosswind}
                      redLimitKt={effectiveRedCrosswind}
                      pohLimitKt={effectivePohCrosswind}
                      noAircraft={noAircraft}
                      isStale={Boolean(crosswindEffective?.isStale)}
                    />
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="font-mono">
                    {[
                      `${Math.round(dialHeading)}° T`,
                      runwaySurface,
                      runwayLengthM !== null ? `${runwayLengthM} m` : null,
                    ]
                      .filter((part): part is string => part !== null)
                      .join(" · ")}
                  </span>
                  {onSelectFinding ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => onSelectFinding(crosswindFinding)}
                      className="min-h-11 px-2 text-xs font-bold text-instrument-link hover:bg-accent hover:text-accent-foreground"
                    >
                      {"Raw & limits ›"}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {showCeilingInstrument && ceilingFinding && ceilingEffective?.rating ? (
              <div
                data-slot="ceiling-instrument-well"
                className="w-full max-w-[420px] rounded-xl bg-instrument-bg p-3"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold tracking-[0.04em] text-muted-foreground uppercase">
                    Ceiling
                  </span>
                  {onSelectFinding ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => onSelectFinding(ceilingFinding)}
                      className="min-h-11 px-2 text-xs font-bold text-instrument-link hover:bg-accent hover:text-accent-foreground"
                    >
                      {"Raw & limits ›"}
                    </Button>
                  ) : null}
                </div>
                <CeilingSkyLines
                  rating={ceilingEffective.rating}
                  ceilingState={parsedCeiling?.ceilingState ?? null}
                  ceilingFieldFt={parsedCeiling?.ceilingFieldFt ?? null}
                  ceilingDisplayFt={parsedCeiling?.ceilingDisplayFt ?? null}
                  baseStationFt={parsedCeiling?.baseStationFt ?? null}
                  cloudLabel={parsedCeiling?.cloudLabel ?? null}
                  cavok={parsedCeiling?.cavok ?? false}
                  personalLimitFt={effectivePersonalCeiling}
                  redLimitFt={effectiveRedCeiling}
                  tafTrendLabel={parsedCeiling?.tafTrendLabel ?? null}
                  tafTrendRating={
                    // a ceiling without an end cannot say how long its trend holds
                    (ceilingEffective.isStale || !ceilingFinding.stale_at) &&
                    parsedCeiling?.tafTrendRating === "green"
                      ? "purple"
                      : (parsedCeiling?.tafTrendRating ?? null)
                  }
                  windowLabel={parsedCeiling?.windowLabel ?? etaLabel}
                  sourceLabel={
                    parsedCeiling?.sourceLabel ?? formatInputSourceSummary(ceilingFinding, inputs)
                  }
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {daylightFinding ? (
          <DaylightRow
            finding={daylightFinding}
            deviceNow={deviceNow}
            isClockBehind={isClockBehind}
            forceStale={forceStale}
            isSelected={selectedFindingId === daylightFinding.id}
            timeDisplay={timeDisplay}
            onSelect={onSelectFinding}
          />
        ) : null}

        {noteFindings.length > 0 ? (
          <section
            data-slot="keep-in-mind-card"
            aria-label="Keep in mind"
            className="mx-3.5 my-3 overflow-hidden rounded-xl border border-l-4 border-border-soft border-l-info-border bg-card"
          >
            <div className="flex items-center justify-between bg-info-bg px-3.5 py-2">
              <span className="text-[11px] font-bold tracking-[0.08em] text-note-heading uppercase">
                Keep in mind
              </span>
              <span className="text-[11px] font-semibold text-muted-foreground">
                Awareness only
              </span>
            </div>
            <ul className="divide-y divide-border-soft">
              {noteFindings.map((note) => (
                <li key={note.id} className="flex items-start gap-2.5 px-3.5 py-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-note text-xs font-bold text-note-foreground"
                  >
                    i
                  </span>
                  <p className="text-sm text-foreground">{note.reason}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {listChecks.length > 0 ? (
          <ul
            data-slot="finding-rows"
            className="divide-y divide-border-soft border-t border-border-soft"
          >
            {listChecks.map((finding) => {
              const effective = effectiveById.get(finding.id);
              const isSelected = selectedFindingId === finding.id;
              const isAircraftDependent =
                finding.check_code === "crosswind" ||
                readBoolean(finding.values, "unverified_aircraft") === true;
              const showUnverifiedTag =
                isAircraftDependent &&
                (unverifiedAircraft || readBoolean(finding.values, "unverified_aircraft") === true);
              const showStaleTag = Boolean(effective?.isStale && effective.subType !== "stale");

              return (
                <li key={finding.id}>
                  <button
                    type="button"
                    onClick={() => onSelectFinding?.(finding)}
                    className={cn(
                      "flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring",
                      isSelected && "bg-accent-soft",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-foreground">
                          {getCheckLabel(finding.check_code)}
                        </span>
                        {showUnverifiedTag ? (
                          <span className="rounded-full border border-dashed border-muted-foreground px-1.5 py-0 text-[11px] font-semibold text-foreground">
                            unverified
                          </span>
                        ) : null}
                        {showStaleTag ? (
                          <span className="rounded-full border border-border-strong bg-surface-subtle px-1.5 py-0 font-mono text-[11px] font-semibold text-muted-foreground">
                            stale
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                        {finding.reason}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {effective?.rating ? (
                        <RatingChip
                          rating={effective.rating}
                          subType={effective.subType}
                          exceedsRed={Boolean(finding.exceeds_red)}
                        />
                      ) : null}
                      <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
