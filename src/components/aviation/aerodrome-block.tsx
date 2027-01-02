import { cn } from "cn";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { serverNow } from "@/lib/api-client";
import { resolveEffectiveFindingRating } from "@/lib/briefing-trust";
import {
  CLOCK_SKEW_TOLERANCE_MS,
  formatDurationMinutes,
  type TimeDisplay,
  tryFormatFlightTime,
} from "@/lib/time";

import { AerodromeNotes } from "./aerodrome-notes";
import { CeilingSkyLines } from "./ceiling-sky-lines";
import { CrosswindScale } from "./crosswind-scale";
import { DaylightRow } from "./daylight-row";
import {
  formatSignedFt,
  formatValidity,
  formatWholeNm,
  orderTafsByValidity,
  stationOf,
} from "./finding-detail-values";
import { LATEST_REPORT_NOTE_ID } from "./latest-reports-card";
import { RatingChip } from "./rating-chip";
import { type EffectiveDirection, isExpiredCheck, sortFindingsForDisplay } from "./staleness";
import {
  type Finding,
  getCheckLabel,
  parseCeilingValues,
  parseCrosswindValues,
  readBoolean,
  readNumber,
  readString,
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
  // a time of another day than the departure has its date
  etdUtc?: string | null;
  findings: readonly Finding[];
  inputs: readonly SnapshotInput[];
  deviceNow: Date;
  isClockBehind?: boolean;
  forceStale?: boolean;
  isCheckedInTime?: boolean;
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
  inputs: readonly SnapshotInput[],
  timeDisplay: TimeDisplay,
  etdUtc: string | null | undefined,
): string | null {
  const ordered = orderTafsByValidity(inputs);
  const labels = ordered.map((input) => {
    const station = stationOf(input);
    const validity = formatValidity(input, ordered, timeDisplay, etdUtc);
    return [station, input.source.toUpperCase(), validity].filter(Boolean).join(" ");
  });
  return labels.length > 0 ? labels.join(" / ") : null;
}

// from this age on, hours read better than minutes
const AGE_IN_HOURS_FROM_MINUTES = 120;

// how old the reports are which the aerodrome itself issued; a held one is an older report, never current
function describeReportAges(
  inputs: readonly SnapshotInput[],
  icao: string,
  now: Date,
  timeDisplay: TimeDisplay,
  etdUtc: string | null | undefined,
): string | null {
  const own = inputs.flatMap((input) =>
    input.status === "ok" && !input.held && input.issued_at && stationOf(input) === icao
      ? [{ source: input.source, issuedAt: input.issued_at, order: input.valid_from ?? "" }]
      : [],
  );
  const time = (iso: string) => tryFormatFlightTime(iso, etdUtc, timeDisplay);
  const [metar] = own
    .filter((input) => input.source === "metar")
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  const tafs = own
    .filter((input) => input.source === "taf")
    .sort((a, b) => a.order.localeCompare(b.order))
    .map((input) => time(input.issuedAt));

  const parts: string[] = [];
  if (metar) {
    const ageMs = now.getTime() - Date.parse(metar.issuedAt);
    let age = "";
    if (ageMs >= -CLOCK_SKEW_TOLERANCE_MS) {
      const minutes = Math.max(0, Math.floor(ageMs / 60_000));
      age = `, ${minutes < AGE_IN_HOURS_FROM_MINUTES ? `${minutes} min` : formatDurationMinutes(minutes)}`;
    }
    parts.push(`METAR ${time(metar.issuedAt)}${age}`);
  }
  if (tafs.length > 0) {
    parts.push(`TAF ${[...new Set(tafs)].join(" and ")}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

// the station pinned for its forecast which decides a check
function formatViaStation(values: Finding["values"]): string | null {
  const station = readString(values, "via_station");
  if (!station) {
    return null;
  }
  const distance = readNumber(values, "distance_nm");
  const elevation = readNumber(values, "elev_diff_ft");
  const details = [
    distance === undefined ? null : formatWholeNm(distance),
    elevation === undefined ? null : formatSignedFt(elevation),
  ].filter((detail) => detail !== null);
  return details.length > 0 ? `via ${station} (${details.join(", ")})` : `via ${station}`;
}

export function AerodromeBlock({
  id,
  icao,
  direction,
  emptyReason = null,
  name = null,
  roleLabel = null,
  etaLabel = null,
  etdUtc,
  findings,
  inputs,
  deviceNow,
  isClockBehind = false,
  forceStale = false,
  isCheckedInTime = false,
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
  // a latest report stands above the blocks
  const noteFindings = findings.filter(
    (finding) => finding.kind === "note" && finding.note_id !== LATEST_REPORT_NOTE_ID,
  );
  const sortedChecks = sortFindingsForDisplay(
    checkFindings,
    deviceNow,
    degradeGreenToStale,
    isCheckedInTime,
  );

  const effectiveById = new Map(
    sortedChecks.map((finding) => [
      finding.id,
      resolveEffectiveFindingRating(finding, deviceNow, degradeGreenToStale, isCheckedInTime),
    ]),
  );
  // a drawing loses its green only where a GREEN rating of the same check would lose it
  const isGreenLost = (finding: Finding) =>
    resolveEffectiveFindingRating(
      { ...finding, rating: "green" },
      deviceNow,
      degradeGreenToStale,
      isCheckedInTime,
    ).subType === "stale";
  const isExpiredRow = (finding: Finding) => {
    const effective = effectiveById.get(finding.id);
    return effective !== undefined && isExpiredCheck(finding, effective);
  };
  // also over an UNKNOWN pill, when a rated check under it has expired
  const isExpired =
    direction?.isExpired ?? (degradeGreenToStale || sortedChecks.some(isExpiredRow));

  const hasNonGreen =
    (direction !== undefined && direction.rating !== "green") ||
    isExpired ||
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
  // runway values of an unknown crosswind must not look rated
  const isCrosswindUnrated = crosswindEffective?.rating === "unknown";
  // only a bad rating of the inspected end says something beside an unknown check; stale data counts as elsewhere
  const endRating = activeRunwayEnd?.rating;
  const isEndBad =
    endRating === "red" ||
    endRating === "amber" ||
    (endRating === "purple" && activeRunwayEnd?.sub_type === "judgement");
  const endEffective =
    isCrosswindUnrated && crosswindFinding && activeRunwayEnd && isEndBad
      ? resolveEffectiveFindingRating(
          {
            ...crosswindFinding,
            rating: endRating,
            // only the app says stale, never a runway end of the server
            sub_type:
              activeRunwayEnd.sub_type === "stale"
                ? undefined
                : (activeRunwayEnd.sub_type ?? undefined),
          },
          deviceNow,
          degradeGreenToStale,
          isCheckedInTime,
        )
      : null;
  const ceilingInputs = (ceilingFinding?.input_ids ?? [])
    .map((id) => inputs.find((input) => input.id === id))
    .filter((input) => input !== undefined);
  const serverLabel = parsedCeiling?.sourceLabel;
  // the label of the server cannot say which of two TAFs of a station it means
  const namedTafs = ceilingInputs.filter(
    (input) => input.source === "taf" && `${stationOf(input)} TAF` === serverLabel,
  );
  const isLabelAmbiguous = namedTafs.length > 1;
  const ceilingSource = isLabelAmbiguous
    ? formatInputSourceSummary(namedTafs, timeDisplay, etdUtc)
    : (serverLabel ?? formatInputSourceSummary(ceilingInputs, timeDisplay, etdUtc));
  // validities are too long for the drawing, whose texts do not wrap
  const isSourceBelow =
    isLabelAmbiguous ||
    (!serverLabel &&
      ceilingInputs.some(
        (input) => formatValidity(input, ceilingInputs, timeDisplay, etdUtc) !== null,
      ));
  const showCeilingInstrument =
    ceilingFinding !== undefined &&
    ceilingEffective?.rating !== null &&
    ceilingEffective?.rating !== undefined;

  const reportAges = describeReportAges(inputs, icao, serverNow(deviceNow), timeDisplay, etdUtc);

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
          {reportAges ? (
            <p data-slot="report-ages" className="font-mono text-xs text-muted-foreground">
              {reportAges}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {direction ? (
            <RatingChip
              rating={direction.rating}
              subType={direction.subType}
              exceedsRed={checkFindings.some((finding) => finding.exceeds_red)}
              expired={isExpired}
            />
          ) : headerHighlightEffective?.rating ? (
            <RatingChip
              rating={headerHighlightEffective.rating}
              subType={headerHighlightEffective.subType}
              exceedsRed={Boolean(headerHighlightFinding?.exceeds_red)}
              expired={isExpired}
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

      {/* outside the panel, so that a collapsed block shows them too */}
      <AerodromeNotes
        aerodrome={roleLabel ? `${roleLabel} ${icao}` : icao}
        notes={noteFindings}
        timeDisplay={timeDisplay}
        etdUtc={etdUtc}
      />

      <CollapsibleContent
        className="border-t border-border-soft"
        render={({ style: _ignoredStyle, ...panelProps }) => <div {...panelProps} />}
      >
        {emptyReason ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">{emptyReason}</p>
        ) : null}

        {/* one column until two can be read */}
        {showCrosswindInstrument || showCeilingInstrument ? (
          <div className="@container mx-3.5 my-3">
            <div
              className={cn(
                "grid grid-cols-1 gap-3",
                showCrosswindInstrument &&
                  showCeilingInstrument &&
                  "@min-[46rem]:grid-cols-2 @min-[46rem]:items-start",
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
                      {isCrosswindUnrated ? (
                        <RatingChip
                          rating={endEffective?.rating ?? "unknown"}
                          subType={endEffective?.subType}
                          exceedsRed={Boolean(endEffective && activeRunwayEnd?.exceeds_red)}
                          expired={endEffective?.isStale}
                        />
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

                  {/* the scale keeps its size: the dial is above it in a narrow column */}
                  <div className="@container">
                    <div className="mt-2.5 flex flex-col items-center gap-3 @min-[22.5rem]:flex-row">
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
                          isStale={isGreenLost(crosswindFinding)}
                          isUnrated={isCrosswindUnrated}
                          isEndRated={endEffective !== null}
                        />
                      </div>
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
                    endedGreen={
                      ceilingEffective.subType === "stale"
                        ? "was GREEN"
                        : ceilingEffective.isStale && ceilingEffective.rating === "green"
                          ? "expired"
                          : null
                    }
                    ceilingState={parsedCeiling?.ceilingState ?? null}
                    ceilingFieldFt={parsedCeiling?.ceilingFieldFt ?? null}
                    ceilingDisplayFt={parsedCeiling?.ceilingDisplayFt ?? null}
                    baseStationFt={parsedCeiling?.baseStationFt ?? null}
                    cloudLabel={parsedCeiling?.cloudLabel ?? null}
                    personalLimitFt={effectivePersonalCeiling}
                    redLimitFt={effectiveRedCeiling}
                    tafTrendLabel={parsedCeiling?.tafTrendLabel ?? null}
                    tafTrendRating={parsedCeiling?.tafTrendRating ?? null}
                    isTafTrendEnded={
                      parsedCeiling?.tafTrendRating === "green" &&
                      (readBoolean(ceilingFinding.values, "taf_trend_ended") === true ||
                        isGreenLost(ceilingFinding))
                    }
                    sourceLabel={isSourceBelow ? null : ceilingSource}
                  />
                  {isSourceBelow ? (
                    <p className="mt-1 text-right font-mono text-[11px] wrap-anywhere text-muted-foreground">
                      {ceilingSource}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {daylightFinding ? (
          <DaylightRow
            finding={daylightFinding}
            deviceNow={deviceNow}
            isClockBehind={isClockBehind}
            forceStale={forceStale}
            isCheckedInTime={isCheckedInTime}
            isSelected={selectedFindingId === daylightFinding.id}
            timeDisplay={timeDisplay}
            onSelect={onSelectFinding}
          />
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
              const via = formatViaStation(finding.values);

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
                      </div>
                      {via ? (
                        <p className="mt-0.5">
                          <span className="inline-block rounded-sm bg-surface-subtle px-1.5 text-[11px] font-semibold text-muted-foreground">
                            {via}
                          </span>
                        </p>
                      ) : null}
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
                          expired={isExpiredRow(finding)}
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
