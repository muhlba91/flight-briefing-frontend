import { cn } from "cn";

import type { CeilingState, Rating } from "./types";

// a "was GREEN" is drawn gray; an expired GREEN keeps its look and is only named
export type EndedGreen = "was GREEN" | "expired";

interface CeilingSkyLinesProps {
  rating: Rating;
  endedGreen?: EndedGreen | null;
  ceilingState?: CeilingState | null;
  ceilingFieldFt?: number | null;
  ceilingDisplayFt?: number | null;
  baseStationFt?: number | null;
  cloudLabel?: string | null;
  personalLimitFt?: number | null;
  redLimitFt?: number | null;
  tafTrendLabel?: string | null;
  tafTrendRating?: Rating | null;
  isTafTrendEnded?: boolean;
  sourceLabel?: string | null;
  className?: string;
}

const VIEW_WIDTH = 340;
const CARD_X = 2;
const CARD_Y = 8;
const CARD_WIDTH = VIEW_WIDTH - 4;
const CARD_HEIGHT = 151;
const PERSONAL_LINE_Y = 76;
const RED_LINE_Y = 123;
// a longer text does not fit the drawing with the cloud group in front
const MAX_PILL_TEXT = 46;

type Tone = Rating | "ended";

const PILL_FILL: Readonly<Record<Tone, string>> = {
  ended: "none",
  green: "var(--rating-green-tint)",
  amber: "var(--rating-amber-tint)",
  red: "var(--rating-red-tint)",
  purple: "var(--rating-purple-tint)",
  unknown: "var(--rating-unknown-bg)",
};

const PILL_STROKE: Readonly<Record<Tone, string>> = {
  ended: "var(--muted-foreground)",
  green: "var(--rating-green-border)",
  amber: "var(--rating-amber-border)",
  red: "var(--rating-red-border)",
  purple: "var(--rating-purple-border)",
  unknown: "var(--rating-unknown-border)",
};

const PILL_TEXT_CLASS: Readonly<Record<Tone, string>> = {
  ended: "aviation-svg-pill-text aviation-svg-pill-ended",
  green: "aviation-svg-pill-text aviation-svg-pill-green",
  amber: "aviation-svg-pill-text aviation-svg-pill-amber",
  red: "aviation-svg-pill-text aviation-svg-pill-red",
  purple: "aviation-svg-pill-text aviation-svg-pill-purple",
  unknown: "aviation-svg-pill-text aviation-svg-pill-unknown",
};

function formatFeet(ft: number): string {
  return `${Math.round(ft).toLocaleString("en-US")} ft`;
}

function resolvePillY(
  ceilingFieldFt: number | null,
  personalLimitFt: number | null,
  redLimitFt: number | null,
): number {
  if (personalLimitFt === null && redLimitFt === null) {
    return 68;
  }
  if (ceilingFieldFt === null) {
    return 16;
  }
  if (personalLimitFt !== null && ceilingFieldFt >= personalLimitFt) {
    return 16;
  }
  if (redLimitFt !== null && ceilingFieldFt < redLimitFt) {
    return 129;
  }
  if (personalLimitFt !== null && ceilingFieldFt < personalLimitFt) {
    return 82;
  }
  return 16;
}

export function CeilingSkyLines({
  rating,
  endedGreen = null,
  ceilingState = null,
  ceilingFieldFt = null,
  ceilingDisplayFt = null,
  baseStationFt = null,
  cloudLabel = null,
  personalLimitFt = null,
  redLimitFt = null,
  tafTrendLabel = null,
  tafTrendRating = null,
  isTafTrendEnded = false,
  sourceLabel = null,
  className,
}: CeilingSkyLinesProps) {
  const displayCeilingFt =
    ceilingDisplayFt !== null
      ? Math.max(0, ceilingDisplayFt)
      : ceilingFieldFt !== null
        ? Math.max(0, ceilingFieldFt)
        : null;
  const resolvedState: CeilingState =
    ceilingState ?? (displayCeilingFt !== null ? "measured" : "unavailable");
  const isElevationAdjusted =
    displayCeilingFt !== null && baseStationFt !== null && baseStationFt !== displayCeilingFt;
  const trimmedCloudLabel = cloudLabel?.trim() || null;
  const normalizedCloudLabel = trimmedCloudLabel?.toUpperCase() ?? null;
  const isCavok = normalizedCloudLabel === "CAVOK";

  // a height beside an unreadable group was measured all the same
  const heightFt =
    resolvedState === "measured" || resolvedState === "unreadable" ? displayCeilingFt : null;

  // without a height nothing is drawn in the bands, which would place the ceiling
  let primaryText: string | null = null;
  // a CB or TCU group which does not fit the pill is said below the bands
  let cloudBelow: string | null = null;
  if (heightFt !== null) {
    const height = isElevationAdjusted
      ? `${formatFeet(heightFt)} field (${formatFeet(baseStationFt)} stn)`
      : formatFeet(heightFt);
    const text = resolvedState === "unreadable" ? `${height}, group unreadable` : height;
    const labeled = trimmedCloudLabel ? `${trimmedCloudLabel} · ${text}` : text;
    primaryText = labeled.length > MAX_PILL_TEXT ? text : labeled;
    if (primaryText === text && /(CB|TCU)$/.test(normalizedCloudLabel ?? "")) {
      cloudBelow = trimmedCloudLabel;
    }
  } else if (resolvedState === "no_ceiling") {
    if (isCavok) {
      primaryText = "CAVOK · No ceiling reported";
    } else if (trimmedCloudLabel) {
      primaryText = `${trimmedCloudLabel} · No ceiling reported`;
    } else {
      primaryText = "No ceiling reported";
    }
  }

  const pillY = resolvePillY(heightFt, personalLimitFt, redLimitFt);
  const pillWidth = Math.min(CARD_WIDTH, Math.max(150, (primaryText?.length ?? 0) * 6.8 + 24));
  const pillX = (VIEW_WIDTH - pillWidth) / 2;

  const tone: Tone = endedGreen === "was GREEN" ? "ended" : rating;
  const trendTone: Tone = isTafTrendEnded ? "ended" : (tafTrendRating ?? "amber");
  const trendPillWidth = tafTrendLabel
    ? Math.min(180, Math.max(96, tafTrendLabel.length * 6.4 + 18))
    : 0;
  const trendPillX = CARD_X + CARD_WIDTH - trendPillWidth - 10;
  const trendPillY = pillY < 45 ? 40 : 16;

  const ariaParts = [
    primaryText === null ? "Ceiling unavailable" : `Ceiling ${primaryText}`,
    cloudBelow,
    endedGreen,
    personalLimitFt !== null ? `personal limit ${formatFeet(personalLimitFt)}` : null,
    redLimitFt !== null ? `legal RED ${formatFeet(redLimitFt)}` : null,
    tafTrendLabel ? `TAF trend ${tafTrendLabel}` : null,
  ].filter((part): part is string => part !== null);

  return (
    <svg
      data-slot="ceiling-sky-lines"
      viewBox={`0 0 ${VIEW_WIDTH} 182`}
      role="img"
      aria-label={ariaParts.join(", ")}
      className={cn("block h-auto w-full max-w-[380px]", className)}
    >
      <rect
        x={CARD_X}
        y={CARD_Y}
        width={CARD_WIDTH}
        height={CARD_HEIGHT}
        rx={10}
        fill="var(--card)"
        stroke="var(--border-soft)"
      />

      {personalLimitFt !== null ? (
        <>
          <line
            x1={12}
            y1={PERSONAL_LINE_Y}
            x2={VIEW_WIDTH - 12}
            y2={PERSONAL_LINE_Y}
            stroke="var(--rating-amber-border)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="6 5"
          />
          <text x={14} y={PERSONAL_LINE_Y - 5} className="aviation-svg-label-amber">
            {`${formatFeet(personalLimitFt)} personal`}
          </text>
        </>
      ) : null}

      {redLimitFt !== null ? (
        <>
          <line
            x1={12}
            y1={RED_LINE_Y}
            x2={VIEW_WIDTH - 12}
            y2={RED_LINE_Y}
            stroke="var(--rating-red-border)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="2 5"
          />
          <text x={14} y={RED_LINE_Y - 5} className="aviation-svg-label-red">
            {`${formatFeet(redLimitFt)} legal RED`}
          </text>
        </>
      ) : null}

      {primaryText !== null ? (
        <g data-testid="ceiling-cloud-pill">
          <rect
            x={pillX.toFixed(1)}
            y={pillY}
            width={pillWidth.toFixed(1)}
            height={22}
            rx={11}
            fill={PILL_FILL[tone]}
            stroke={PILL_STROKE[tone]}
            strokeWidth="1.5"
            strokeDasharray={tone === "unknown" || tone === "ended" ? "4 3" : undefined}
          />
          <text
            x={VIEW_WIDTH / 2}
            y={pillY + 15}
            textAnchor="middle"
            className={PILL_TEXT_CLASS[tone]}
          >
            {primaryText}
          </text>
        </g>
      ) : null}

      {tafTrendLabel ? (
        <g data-testid="ceiling-taf-trend-pill">
          <rect
            x={trendPillX.toFixed(1)}
            y={trendPillY}
            width={trendPillWidth.toFixed(1)}
            height={20}
            rx={10}
            fill={PILL_FILL[trendTone]}
            stroke={PILL_STROKE[trendTone]}
            strokeWidth="1.25"
            strokeDasharray="3 2"
          />
          <text
            x={(trendPillX + trendPillWidth / 2).toFixed(1)}
            y={trendPillY + 13.5}
            textAnchor="middle"
            className={PILL_TEXT_CLASS[trendTone]}
          >
            {tafTrendLabel}
          </text>
        </g>
      ) : null}

      {primaryText === null || cloudBelow ? (
        <text x={8} y={175} className="aviation-svg-label">
          {cloudBelow ?? "Ceiling unavailable"}
        </text>
      ) : null}
      {sourceLabel ? (
        <text x={VIEW_WIDTH - 8} y={175} textAnchor="end" className="aviation-svg-label">
          {sourceLabel}
        </text>
      ) : null}
    </svg>
  );
}
