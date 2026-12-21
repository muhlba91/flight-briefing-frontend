import { cn } from "cn";

import type { HeadingSource } from "./types";

export interface RunwayWindDialProps {
  runwayDesignator: string;
  reciprocalDesignator?: string | null;
  runwayHeadingTrueDeg: number;
  windDirTrueDeg?: number | null;
  windSpeedKt?: number | null;
  isCalm?: boolean;
  isVariable?: boolean;
  varFromDeg?: number | null;
  varToDeg?: number | null;
  headingSource?: HeadingSource | null;
  className?: string;
}

const CENTER = 62;
const WEDGE_RADIUS = 44;

export function normalizeRunwayRotation(headingTrueDeg: number): {
  angleDeg: number;
  swapped: boolean;
} {
  const raw = (((headingTrueDeg + 90) % 360) + 360) % 360;
  if (raw > 90 && raw <= 270) {
    return { angleDeg: raw - 180, swapped: true };
  }
  return { angleDeg: raw > 270 ? raw - 360 : raw, swapped: false };
}

function deriveReciprocalDesignator(designator: string): string {
  const match = /^(\d{1,2})([LRC]?)$/i.exec(designator.trim());
  if (!match) {
    return "";
  }
  const num = Number.parseInt(match[1], 10);
  if (!Number.isFinite(num) || num < 1 || num > 36) {
    return "";
  }
  const recNum = ((num + 17) % 36) + 1;
  const suffix = match[2].toUpperCase();
  const recSuffix = suffix === "L" ? "R" : suffix === "R" ? "L" : suffix;
  return `${String(recNum).padStart(2, "0")}${recSuffix}`;
}

function polarToCartesian(
  cx: number,
  cy: number,
  radius: number,
  compassDeg: number,
): {
  x: number;
  y: number;
} {
  const rad = ((compassDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

function describeSectorPath(
  cx: number,
  cy: number,
  radius: number,
  fromDeg: number,
  toDeg: number,
): string {
  const span = (((toDeg - fromDeg) % 360) + 360) % 360;
  if (span === 0) {
    return "";
  }
  const start = polarToCartesian(cx, cy, radius, fromDeg);
  const end = polarToCartesian(cx, cy, radius, toDeg);
  const largeArc = span > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

export function RunwayWindDial({
  runwayDesignator,
  reciprocalDesignator,
  runwayHeadingTrueDeg,
  windDirTrueDeg = null,
  windSpeedKt = null,
  isCalm = false,
  isVariable = false,
  varFromDeg = null,
  varToDeg = null,
  headingSource = null,
  className,
}: RunwayWindDialProps) {
  const reciprocal = reciprocalDesignator ?? deriveReciprocalDesignator(runwayDesignator);
  const { angleDeg, swapped } = normalizeRunwayRotation(runwayHeadingTrueDeg);
  const leftLabel = swapped ? reciprocal : runwayDesignator;
  const rightLabel = swapped ? runwayDesignator : reciprocal;
  const leftActive = !swapped;
  const rightActive = swapped;

  const hasVariableArc =
    !isCalm && !isVariable && varFromDeg !== null && varToDeg !== null && varFromDeg !== varToDeg;
  const hasWindArrow = !isCalm && !isVariable && windDirTrueDeg !== null;
  const isEstimated = headingSource === "estimated";

  const windDescription = isCalm
    ? "calm wind"
    : isVariable
      ? windSpeedKt !== null
        ? `variable wind at ${Math.round(windSpeedKt)} kt`
        : "variable wind"
      : windDirTrueDeg !== null
        ? `wind from ${String(Math.round(windDirTrueDeg)).padStart(3, "0")} deg${
            windSpeedKt !== null ? ` at ${Math.round(windSpeedKt)} kt` : ""
          }`
        : "wind direction unavailable";

  const label = `Wind dial: runway ${runwayDesignator}${reciprocal ? `/${reciprocal}` : ""} (${Math.round(
    runwayHeadingTrueDeg,
  )} deg T${isEstimated ? ", estimated ±7 deg" : ""}), ${windDescription}`;

  return (
    <svg
      data-slot="runway-wind-dial"
      viewBox="0 0 124 124"
      role="img"
      aria-label={label}
      className={cn("block size-[124px] shrink-0", className)}
    >
      <circle
        cx={CENTER}
        cy={CENTER}
        r={49}
        fill="var(--card)"
        stroke="var(--border-strong)"
        strokeWidth="1.5"
      />
      <line
        x1={CENTER}
        y1={18}
        x2={CENTER}
        y2={12}
        stroke="var(--muted-foreground)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <line
        x1={106}
        y1={CENTER}
        x2={112}
        y2={CENTER}
        stroke="var(--muted-foreground)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <line
        x1={CENTER}
        y1={106}
        x2={CENTER}
        y2={112}
        stroke="var(--muted-foreground)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <line
        x1={18}
        y1={CENTER}
        x2={12}
        y2={CENTER}
        stroke="var(--muted-foreground)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <text x={CENTER} y={10} textAnchor="middle" className="aviation-dial-cardinal">
        N
      </text>
      <text x={118} y={65} textAnchor="middle" className="aviation-dial-cardinal">
        E
      </text>
      <text x={CENTER} y={121} textAnchor="middle" className="aviation-dial-cardinal">
        S
      </text>
      <text x={6} y={65} textAnchor="middle" className="aviation-dial-cardinal">
        W
      </text>

      {isEstimated ? (
        <g data-testid="estimated-heading-wedge">
          <path
            d={describeSectorPath(
              CENTER,
              CENTER,
              WEDGE_RADIUS,
              runwayHeadingTrueDeg - 7,
              runwayHeadingTrueDeg + 7,
            )}
            fill="var(--muted-foreground)"
            fillOpacity="0.16"
          />
          <path
            d={describeSectorPath(
              CENTER,
              CENTER,
              WEDGE_RADIUS,
              runwayHeadingTrueDeg + 173,
              runwayHeadingTrueDeg + 187,
            )}
            fill="var(--muted-foreground)"
            fillOpacity="0.16"
          />
        </g>
      ) : null}

      {hasVariableArc ? (
        <path
          data-testid="variable-wind-sector"
          d={describeSectorPath(CENTER, CENTER, WEDGE_RADIUS, varFromDeg, varToDeg)}
          fill="var(--primary)"
          fillOpacity="0.16"
          stroke="var(--primary)"
          strokeWidth="1"
          strokeDasharray="3 2"
        />
      ) : null}

      {isVariable && !isCalm ? (
        <g data-testid="vrb-ring">
          <circle
            cx={CENTER}
            cy={CENTER}
            r={41}
            fill="none"
            stroke="var(--primary)"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
          <text x={CENTER} y={31} textAnchor="middle" className="aviation-dial-calm">
            VRB
          </text>
        </g>
      ) : null}

      <g
        data-testid="runway-group"
        data-rotation={angleDeg.toFixed(2)}
        transform={`rotate(${angleDeg.toFixed(2)} ${CENTER} ${CENTER})`}
      >
        <rect x={25.5} y={55} width={73} height={14} rx={5} fill="var(--muted-foreground)" />
        <line
          x1={52}
          y1={CENTER}
          x2={72}
          y2={CENTER}
          stroke="var(--card)"
          strokeWidth="1.4"
          strokeDasharray="3.5 3"
        />
        {leftLabel ? (
          <text
            x={37}
            y={CENTER}
            textAnchor="middle"
            dominantBaseline="central"
            className={cn(
              "aviation-dial-designator",
              leftActive && "aviation-dial-designator-active",
            )}
          >
            {leftLabel}
          </text>
        ) : null}
        {rightLabel ? (
          <text
            x={87}
            y={CENTER}
            textAnchor="middle"
            dominantBaseline="central"
            className={cn(
              "aviation-dial-designator",
              rightActive && "aviation-dial-designator-active",
            )}
          >
            {rightLabel}
          </text>
        ) : null}
      </g>

      {hasWindArrow ? (
        <g
          data-testid="wind-arrow"
          transform={`rotate(${windDirTrueDeg.toFixed(2)} ${CENTER} ${CENTER})`}
        >
          <line
            x1={CENTER}
            y1={19}
            x2={CENTER}
            y2={38}
            stroke="var(--primary)"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <polygon points="62,46 56.5,35 67.5,35" fill="var(--primary)" />
          <circle cx={CENTER} cy={19} r={3.5} fill="var(--primary)" />
        </g>
      ) : null}

      {isCalm ? (
        <text x={CENTER} y={101} textAnchor="middle" className="aviation-dial-calm">
          CALM
        </text>
      ) : null}
    </svg>
  );
}
