import { cn } from "cn";
import { TriangleAlert, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { UnverifiedBanner } from "@/components/profiles/unverified-banner";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { isolate } from "@/lib/bidi";
import { resolveEffectiveFindingRating } from "@/lib/briefing-trust";
import { formatSubject } from "@/lib/flights";
import { ROLE_LABELS } from "@/lib/route-briefing";
import type { TimeDisplay } from "@/lib/time";

import { FindingDetailSources } from "./finding-detail-sources";
import { buildStationGaps, buildValuePairs } from "./finding-detail-values";
import { RatingChip } from "./rating-chip";
import { isExpiredCheck } from "./staleness";
import {
  type Finding,
  getCheckLabel,
  type InputsStatusMissingItem,
  readBoolean,
  readHeadingSource,
  readNumber,
  readString,
  type SnapshotInput,
} from "./types";
import { useMediaQuery } from "./use-media-query";

interface FindingDetailDrawerProps {
  finding: Finding | null;
  inputs: readonly SnapshotInput[];
  missingInputs?: readonly InputsStatusMissingItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deviceNow: Date;
  isClockBehind?: boolean;
  forceStale?: boolean;
  isCheckedInTime?: boolean;
  timeDisplay?: TimeDisplay;
  etdUtc?: string | null;
  aircraftRegistration?: string | null;
  unverifiedAircraft?: boolean;
  onReviewAircraft?: () => void;
}

interface FindingDetailBodyProps {
  finding: Finding;
  inputs: readonly SnapshotInput[];
  missingInputs: readonly InputsStatusMissingItem[];
  deviceNow: Date;
  isClockBehind: boolean;
  forceStale: boolean;
  isCheckedInTime: boolean;
  timeDisplay: TimeDisplay;
  etdUtc?: string | null;
  aircraftRegistration?: string | null;
  unverifiedAircraft?: boolean;
  onReviewAircraft?: () => void;
}

function FindingDetailBody({
  finding,
  inputs,
  missingInputs,
  deviceNow,
  isClockBehind,
  forceStale,
  isCheckedInTime,
  timeDisplay,
  etdUtc,
  aircraftRegistration,
  unverifiedAircraft,
  onReviewAircraft,
}: FindingDetailBodyProps) {
  const effective = resolveEffectiveFindingRating(
    finding,
    deviceNow,
    isClockBehind || forceStale,
    isCheckedInTime,
  );
  const isAircraftDependent =
    finding.check_code === "crosswind" ||
    readBoolean(finding.values, "unverified_aircraft") === true;
  const showUnverifiedBanner =
    isAircraftDependent &&
    (Boolean(unverifiedAircraft) || readBoolean(finding.values, "unverified_aircraft") === true);

  const headingSource = readHeadingSource(finding.values);
  const headingTrueDeg = readNumber(finding.values, "heading_true_deg");
  const runwayDesignator = readString(finding.values, "chosen_designator");
  const showEstimatedCallout = headingSource === "estimated";

  const valuePairs = buildValuePairs(finding, timeDisplay);
  const stationGaps = buildStationGaps(finding, inputs, missingInputs);
  const contributingInputs =
    finding.input_ids && finding.input_ids.length > 0
      ? inputs.filter((input) => finding.input_ids.includes(input.id))
      : [];

  return (
    <div data-slot="finding-detail-body" className="flex-1 space-y-4 overflow-y-auto px-4 pb-6">
      <div className="flex flex-wrap items-center gap-1.5">
        {effective.rating ? (
          <RatingChip
            rating={effective.rating}
            subType={effective.subType}
            exceedsRed={Boolean(finding.exceeds_red)}
            expired={isExpiredCheck(finding, effective)}
          />
        ) : null}
        {finding.exceeds_red ? (
          <span className="inline-flex h-6 items-center gap-1 rounded-full border border-rating-purple-border bg-rating-purple-tint px-2.5 text-[11px] font-bold text-rating-purple-text">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
            <span>exceeds RED</span>
          </span>
        ) : null}
        {finding.basis ? (
          <span className="inline-flex h-6 items-center rounded-full border border-border-strong bg-surface-subtle px-2.5 text-[11px] font-semibold text-muted-foreground">
            {`basis: ${finding.basis}`}
          </span>
        ) : null}
      </div>

      <p className="text-sm leading-relaxed text-foreground">{finding.reason}</p>

      {showUnverifiedBanner ? (
        <UnverifiedBanner
          registration={aircraftRegistration ?? undefined}
          onReview={onReviewAircraft}
        />
      ) : null}

      {showEstimatedCallout ? (
        <div
          role="note"
          className="rounded-xl border border-l-4 border-border-soft border-l-info-border bg-info-bg px-3.5 py-2.5 text-xs text-foreground"
        >
          <p className="font-bold text-note-heading">Estimated runway heading</p>
          <p className="mt-0.5 text-muted-foreground">
            {runwayDesignator && headingTrueDeg !== undefined
              ? `RWY ${runwayDesignator} uses an estimated nominal heading of ${Math.round(
                  headingTrueDeg,
                )}° T with a ±7° worst-case evaluation band.`
              : "Runway heading is estimated with a ±7° worst-case evaluation band."}
          </p>
        </div>
      ) : null}

      {valuePairs.length > 0 ? (
        <section className="space-y-2 border-t border-border-soft pt-3">
          <h3 className="text-[11px] font-bold tracking-[0.08em] text-muted-foreground uppercase">
            Raw and display values
          </h3>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {valuePairs.map((pair) => (
              <div
                key={pair.label}
                className="rounded-lg border border-border-soft bg-surface-subtle px-3 py-2"
              >
                <dt className="text-[11px] font-semibold text-muted-foreground">{pair.label}</dt>
                <dd className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                  {pair.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <FindingDetailSources
        stationGaps={stationGaps}
        contributingInputs={contributingInputs}
        deviceNow={deviceNow}
        timeDisplay={timeDisplay}
        etdUtc={etdUtc}
      />
    </div>
  );
}

const POPUP_SELECTOR =
  '[data-slot="dialog-content"], [data-slot="sheet-content"], [data-slot="drawer-popup"]';

export function FindingDetailDrawer({
  finding,
  inputs,
  missingInputs = [],
  open,
  onOpenChange,
  deviceNow,
  isClockBehind = false,
  forceStale = false,
  isCheckedInTime = false,
  timeDisplay = "utc",
  etdUtc,
  aircraftRegistration = null,
  unverifiedAircraft = false,
  onReviewAircraft,
}: FindingDetailDrawerProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(open);
  const [lastFinding, setLastFinding] = useState<Finding | null>(finding);
  if (finding !== null && finding !== lastFinding) {
    setLastFinding(finding);
  }
  const activeFinding = finding ?? lastFinding;

  useEffect(() => {
    if (open) {
      return;
    }
    const recordActive = () => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        !active.closest(POPUP_SELECTOR)
      ) {
        openerRef.current = active;
      }
    };
    const recordPointerTarget = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest(POPUP_SELECTOR)) {
        return;
      }
      const interactive = target.closest<HTMLElement>("button, a[href], [tabindex]");
      if (interactive) {
        openerRef.current = interactive;
      }
    };

    recordActive();
    document.addEventListener("focusin", recordActive, true);
    document.addEventListener("pointerdown", recordPointerTarget, true);
    return () => {
      document.removeEventListener("focusin", recordActive, true);
      document.removeEventListener("pointerdown", recordPointerTarget, true);
    };
  }, [open]);

  useEffect(() => {
    let timerId: number | undefined;
    if (wasOpenRef.current && !open) {
      const restore = () => {
        const opener = openerRef.current;
        if (opener?.isConnected && document.activeElement !== opener) {
          opener.focus();
        }
      };
      restore();
      timerId = window.setTimeout(restore, 0);
    }
    wasOpenRef.current = open;
    return () => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
    };
  }, [open]);

  // the role tells the two ends of a round trip apart; a quick check has one aerodrome only
  const role = activeFinding?.subject_role;
  const subject =
    role && role !== "quick_check"
      ? `${ROLE_LABELS[role]} ${isolate(formatSubject(activeFinding.subject))}`
      : isolate(activeFinding?.subject ?? "");
  const title = activeFinding
    ? `${getCheckLabel(activeFinding.check_code)} · ${subject}`
    : "Finding details";
  const description = activeFinding
    ? `Source data, raw values and limits for ${subject}`
    : "Finding detail inspection";

  if (isDesktop) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          finalFocus={openerRef}
          className={cn("w-full gap-0 p-0 sm:max-w-[440px]")}
        >
          <SheetHeader className="border-b border-border-soft pr-14">
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </SheetHeader>
          {activeFinding ? (
            <FindingDetailBody
              finding={activeFinding}
              inputs={inputs}
              missingInputs={missingInputs}
              deviceNow={deviceNow}
              isClockBehind={isClockBehind}
              forceStale={forceStale}
              isCheckedInTime={isCheckedInTime}
              timeDisplay={timeDisplay}
              etdUtc={etdUtc}
              aircraftRegistration={aircraftRegistration}
              unverifiedAircraft={unverifiedAircraft}
              onReviewAircraft={onReviewAircraft}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange} swipeDirection="down" showSwipeHandle>
      <DrawerContent finalFocus={openerRef} className="max-h-[85dvh] p-0">
        <DrawerHeader className="relative border-b border-border-soft pr-14 pb-3 text-left group-data-[swipe-axis=y]/drawer-popup:text-left">
          <DrawerTitle>{title}</DrawerTitle>
          <DrawerDescription>{description}</DrawerDescription>
          <DrawerClose
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="absolute top-2 right-2 min-h-11 min-w-11"
              />
            }
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DrawerClose>
        </DrawerHeader>
        {activeFinding ? (
          <FindingDetailBody
            finding={activeFinding}
            inputs={inputs}
            missingInputs={missingInputs}
            deviceNow={deviceNow}
            isClockBehind={isClockBehind}
            forceStale={forceStale}
            isCheckedInTime={isCheckedInTime}
            timeDisplay={timeDisplay}
            etdUtc={etdUtc}
            aircraftRegistration={aircraftRegistration}
            unverifiedAircraft={unverifiedAircraft}
            onReviewAircraft={onReviewAircraft}
          />
        ) : null}
      </DrawerContent>
    </Drawer>
  );
}
