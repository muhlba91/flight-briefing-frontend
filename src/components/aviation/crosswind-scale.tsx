import { cn } from "cn";
import { useId } from "react";

interface CrosswindScaleProps {
  steadyKt: number;
  steadyDisplayKt?: number;
  gustKt?: number | null;
  gustDisplayKt?: number | null;
  personalLimitKt?: number | null;
  redLimitKt?: number | null;
  pohLimitKt?: number | null;
  noAircraft?: boolean;
  isStale?: boolean;
  // without a rating no zone is shown as safe
  isUnrated?: boolean;
  // a runway end of an unrated crosswind can have a rating of its own
  isEndRated?: boolean;
  className?: string;
}

const BAR_LEFT = 4;
const BAR_WIDTH = 212;
const BAR_RIGHT = BAR_LEFT + BAR_WIDTH;
const BAR_Y = 22;
const BAR_HEIGHT = 16;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function resolveAnchor(x: number): "start" | "middle" | "end" {
  if (x < 42) {
    return "start";
  }
  if (x > BAR_RIGHT - 42) {
    return "end";
  }
  return "middle";
}

export function CrosswindScale({
  steadyKt,
  steadyDisplayKt,
  gustKt = null,
  gustDisplayKt = null,
  personalLimitKt = null,
  redLimitKt = null,
  pohLimitKt = null,
  noAircraft = false,
  isStale = false,
  isUnrated = false,
  isEndRated = false,
  className,
}: CrosswindScaleProps) {
  // without a rating there is none which could be stale
  const showStale = isStale && !isUnrated;
  const uid = useId();
  const clipId = `${uid}-clip`;
  const amberPatternId = `${uid}-amber`;
  const redPatternId = `${uid}-red`;

  const hasPersonalLimit = personalLimitKt !== null && personalLimitKt !== undefined;
  const hasAircraftLimits = !noAircraft && redLimitKt !== null && redLimitKt !== undefined;
  const steadyDisplay = steadyDisplayKt ?? Math.ceil(Math.max(0, steadyKt));
  const gustDisplay = gustKt !== null ? (gustDisplayKt ?? Math.ceil(Math.max(0, gustKt))) : null;

  const scaleMax = Math.max(
    20,
    hasPersonalLimit ? personalLimitKt + 6 : 0,
    hasAircraftLimits ? redLimitKt + 6 : 0,
    hasAircraftLimits && pohLimitKt !== null ? pohLimitKt + 3 : 0,
    steadyKt + 2,
    gustKt !== null ? gustKt + 2 : 0,
  );

  const toX = (kt: number): number => BAR_LEFT + (clamp(kt, 0, scaleMax) / scaleMax) * BAR_WIDTH;

  const personalX = hasPersonalLimit ? toX(personalLimitKt) : null;
  const redX = hasAircraftLimits ? toX(redLimitKt) : null;
  const pohX = hasAircraftLimits && pohLimitKt !== null ? toX(pohLimitKt) : null;

  const safeWidth = personalX !== null ? Math.max(0, personalX - BAR_LEFT) : 0;
  const amberStartX = personalX ?? BAR_RIGHT;
  const amberEndX = redX !== null ? Math.max(amberStartX, redX) : BAR_RIGHT;
  const amberWidth = personalX !== null ? Math.max(0, amberEndX - amberStartX) : 0;
  const redStartX = redX ?? BAR_RIGHT;
  const redWidth = redX !== null ? Math.max(0, BAR_RIGHT - redStartX) : 0;

  const steadyX = toX(steadyKt);
  const gustX = gustKt !== null ? toX(gustKt) : null;

  // avoid overlapping pin labels when steady and gust sit close together
  const pinsClose = gustX !== null && Math.abs(gustX - steadyX) < 62;
  let steadyLabelX = steadyX;
  let steadyAnchor = resolveAnchor(steadyX);
  let steadyLabelY = 10;

  let gustLabelX = gustX ?? 0;
  let gustAnchor = gustX !== null ? resolveAnchor(gustX) : "middle";
  let gustLabelY = 10;

  if (pinsClose && gustX !== null) {
    if (steadyX <= gustX) {
      if (steadyX < 56) {
        steadyAnchor = "start";
        steadyLabelX = Math.max(BAR_LEFT, steadyX);
        steadyLabelY = -2;
        gustAnchor = gustX > BAR_RIGHT - 48 ? "end" : "start";
        gustLabelX = gustX > BAR_RIGHT - 48 ? BAR_RIGHT : gustX + 4;
        gustLabelY = 11;
      } else {
        steadyAnchor = "end";
        steadyLabelX = steadyX - 4;
        steadyLabelY = 10;
        gustAnchor = gustX > BAR_RIGHT - 48 ? "end" : "start";
        gustLabelX = gustX > BAR_RIGHT - 48 ? BAR_RIGHT : gustX + 4;
        gustLabelY = gustX > BAR_RIGHT - 48 ? -2 : 10;
      }
    } else {
      gustAnchor = "end";
      gustLabelX = gustX - 4;
      steadyAnchor = "start";
      steadyLabelX = steadyX + 4;
    }
  }

  const steadyText =
    gustDisplay !== null ? `steady ${steadyDisplay}` : `steady ${steadyDisplay} kt`;
  const gustText = gustDisplay !== null ? `gust ${gustDisplay}` : null;

  const ariaLabel = [
    `Crosswind scale: steady ${steadyDisplay} kt`,
    gustDisplay !== null ? `gust ${gustDisplay} kt` : null,
    hasPersonalLimit ? `personal limit ${personalLimitKt} kt` : null,
    hasAircraftLimits ? `RED limit ${redLimitKt} kt` : "no aircraft RED limit",
    hasAircraftLimits && pohLimitKt !== null ? `POH ${pohLimitKt} kt` : null,
    showStale ? "stale data" : null,
    isUnrated && !isEndRated ? "not rated" : null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");

  return (
    <svg
      data-slot="crosswind-scale"
      viewBox="0 -14 220 92"
      role="img"
      aria-label={ariaLabel}
      className={cn("block h-auto w-full max-w-[320px]", className)}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={BAR_LEFT} y={BAR_Y} width={BAR_WIDTH} height={BAR_HEIGHT} rx={7} />
        </clipPath>
        <pattern id={amberPatternId} width={6} height={6} patternUnits="userSpaceOnUse">
          <rect width={6} height={6} fill="var(--zone-amber)" />
          <circle cx={3} cy={3} r={1.15} fill="var(--xbar-amber-dot)" />
        </pattern>
        <pattern
          id={redPatternId}
          width={7}
          height={7}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width={7} height={7} fill="var(--rating-red-bg)" />
          <line x1={0} y1={0} x2={0} y2={7} stroke="var(--xbar-red-hatch)" strokeWidth="2.2" />
        </pattern>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect
          x={BAR_LEFT}
          y={BAR_Y}
          width={BAR_WIDTH}
          height={BAR_HEIGHT}
          fill="var(--surface-subtle)"
        />
        {safeWidth > 0 ? (
          <rect
            data-testid="zone-safe"
            data-stale={showStale ? "true" : undefined}
            x={BAR_LEFT}
            y={BAR_Y}
            width={safeWidth.toFixed(1)}
            height={BAR_HEIGHT}
            fill={
              isUnrated
                ? "var(--surface-subtle)"
                : showStale
                  ? "var(--rating-purple-tint)"
                  : "var(--zone-safe)"
            }
          />
        ) : null}
        {safeWidth > 0 && showStale ? (
          <rect
            x={BAR_LEFT}
            y={BAR_Y}
            width={safeWidth.toFixed(1)}
            height={BAR_HEIGHT}
            fill="none"
            stroke="var(--rating-purple-border)"
            strokeWidth="1.25"
          />
        ) : null}
        {amberWidth > 0 ? (
          <rect
            data-testid="zone-amber"
            x={amberStartX.toFixed(1)}
            y={BAR_Y}
            width={amberWidth.toFixed(1)}
            height={BAR_HEIGHT}
            fill={`url(#${amberPatternId})`}
          />
        ) : null}
        {redWidth > 0 ? (
          <rect
            data-testid="zone-red"
            x={redStartX.toFixed(1)}
            y={BAR_Y}
            width={redWidth.toFixed(1)}
            height={BAR_HEIGHT}
            fill={`url(#${redPatternId})`}
          />
        ) : null}
      </g>

      {!hasPersonalLimit && !hasAircraftLimits ? (
        <rect
          x={BAR_LEFT}
          y={BAR_Y}
          width={BAR_WIDTH}
          height={BAR_HEIGHT}
          rx={7}
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth="1.25"
        />
      ) : null}
      {amberWidth > 0 ? (
        <rect
          x={amberStartX.toFixed(1)}
          y={BAR_Y}
          width={amberWidth.toFixed(1)}
          height={BAR_HEIGHT}
          fill="none"
          stroke="var(--rating-amber-border)"
          strokeWidth="1.25"
        />
      ) : null}
      {redWidth > 0 ? (
        <rect
          x={redStartX.toFixed(1)}
          y={BAR_Y}
          width={redWidth.toFixed(1)}
          height={BAR_HEIGHT}
          fill="none"
          stroke="var(--rating-red-border)"
          strokeWidth="1.25"
        />
      ) : null}

      <g data-testid="steady-pin">
        <line
          x1={steadyX.toFixed(1)}
          y1={16}
          x2={steadyX.toFixed(1)}
          y2={42}
          stroke="var(--foreground)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx={steadyX.toFixed(1)} cy={15} r={3} fill="var(--foreground)" />
        <text
          x={steadyLabelX.toFixed(1)}
          y={steadyLabelY}
          textAnchor={steadyAnchor}
          className="aviation-svg-value"
        >
          {steadyText}
        </text>
      </g>

      {gustX !== null && gustText !== null ? (
        <g data-testid="gust-pin">
          <line
            x1={gustX.toFixed(1)}
            y1={16}
            x2={gustX.toFixed(1)}
            y2={42}
            stroke="var(--rating-purple-border)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <polygon
            points={`${gustX.toFixed(1)},13 ${(gustX - 4).toFixed(1)},19 ${(gustX + 4).toFixed(1)},19`}
            fill="var(--rating-purple-border)"
          />
          <text
            x={gustLabelX.toFixed(1)}
            y={gustLabelY}
            textAnchor={gustAnchor}
            className="aviation-svg-value aviation-svg-value-gust"
          >
            {gustText}
          </text>
        </g>
      ) : null}

      <text x={BAR_LEFT} y={56} className="aviation-svg-label">
        0 kt
      </text>

      {personalX !== null && hasPersonalLimit ? (
        <>
          <line
            x1={personalX.toFixed(1)}
            y1={38}
            x2={personalX.toFixed(1)}
            y2={46}
            stroke="var(--foreground)"
            strokeWidth="1.4"
          />
          <text x={personalX.toFixed(1)} y={56} textAnchor="middle" className="aviation-svg-label">
            {`${personalLimitKt} pers`}
          </text>
        </>
      ) : null}

      {redX !== null && hasAircraftLimits ? (
        <>
          <line
            x1={redX.toFixed(1)}
            y1={38}
            x2={redX.toFixed(1)}
            y2={46}
            stroke="var(--foreground)"
            strokeWidth="1.4"
          />
          <text x={redX.toFixed(1)} y={56} textAnchor="middle" className="aviation-svg-label-red">
            {`${redLimitKt} RED`}
          </text>
        </>
      ) : null}

      {pohX !== null && pohLimitKt !== null ? (
        <>
          <line
            x1={pohX.toFixed(1)}
            y1={38}
            x2={pohX.toFixed(1)}
            y2={62}
            stroke="var(--foreground)"
            strokeWidth="1.4"
          />
          <text
            x={Math.min(BAR_RIGHT, pohX).toFixed(1)}
            y={73}
            textAnchor="end"
            className="aviation-svg-label"
          >
            {`${pohLimitKt} POH`}
          </text>
        </>
      ) : null}
    </svg>
  );
}
