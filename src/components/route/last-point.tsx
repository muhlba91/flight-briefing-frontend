import { useEffect, useId, useRef, useState } from "react";

import type { RouteLastPoint, RoutePoint, RoutePreview } from "@/api";
import { pointName } from "@/components/route/route-legs";
import { Button } from "@/components/ui/button";
import { isolate } from "@/lib/bidi";

function fullName(point: RoutePoint): string {
  const { icao } = point;
  const name = pointName(point);
  return isolate(icao && icao !== name ? `${name} ${icao}` : name);
}

// asked where no .flightplan file says it; nothing is preselected, and the arrow keys move between
// the answers, so that only "Continue" sends one
export function LastPointQuestion({
  points,
  hint,
  value,
  isDisabled,
  onConfirm,
  onCancel,
}: {
  points: readonly RoutePoint[];
  hint: RouteLastPoint | null | undefined;
  value: RouteLastPoint | null;
  isDisabled: boolean;
  onConfirm: (value: RouteLastPoint) => void;
  // given while an answer is changed
  onCancel?: () => void;
}) {
  const [choice, setChoice] = useState(value);
  const changedRef = useRef<HTMLInputElement | null>(null);
  // set only while an answer is changed
  useEffect(() => changedRef.current?.focus(), []);
  const id = useId();
  const [previous, last] = points.slice(-2);
  if (!previous || !last) {
    return null;
  }
  const lastName = isolate(pointName(last));
  const choices = [
    [
      "alternate",
      "The alternate",
      `You fly to ${fullName(previous)}. ${lastName} is where you divert to.`,
    ],
    ["destination", "The destination", `You fly on to ${lastName}, over ${fullName(previous)}.`],
  ] as const;
  // the point whose name ends the route name
  const named = hint === "alternate" ? previous : last;

  return (
    <fieldset
      disabled={isDisabled}
      className="min-w-0 rounded-xl border border-primary/50 bg-card p-4 text-card-foreground shadow-card"
    >
      <legend className="sr-only">{`What is the last point, ${fullName(last)}?`}</legend>
      <div className="flex flex-col gap-3">
        <p aria-hidden="true" className="text-sm font-bold wrap-anywhere">
          {`What is the last point, ${fullName(last)}?`}
        </p>
        {hint ? (
          <p className="text-xs wrap-anywhere text-foreground">
            <strong>Hint:</strong>
            {` the route name ends with “${isolate(pointName(named))}”, the ${
              hint === "alternate" ? "second to last" : "last"
            } point. So ${lastName} looks like the ${hint}.`}
          </p>
        ) : null}
        {choices.map(([key, title, text]) => (
          <label
            key={key}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-checked:border-primary has-checked:bg-accent has-checked:text-accent-foreground"
          >
            <input
              type="radio"
              name={id}
              value={key}
              ref={onCancel && value === key ? changedRef : undefined}
              checked={choice === key}
              onChange={() => setChoice(key)}
              aria-labelledby={`${id}-${key}`}
              aria-describedby={`${id}-${key}-text`}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span className="min-w-0 wrap-anywhere">
              <span id={`${id}-${key}`} className="block text-sm font-semibold">
                {title}
              </span>
              <span id={`${id}-${key}-text`} className="block text-xs">
                {text}
              </span>
            </span>
          </label>
        ))}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {choice ? null : (
            <p id={`${id}-why`} className="mr-auto text-xs text-muted-foreground">
              Choose one of the two.
            </p>
          )}
          {onCancel ? (
            <Button
              type="button"
              variant="outline"
              aria-label="Cancel the change"
              onClick={onCancel}
              className="min-h-11"
            >
              Cancel
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={!choice}
            aria-describedby={choice ? undefined : `${id}-why`}
            onClick={() => choice && onConfirm(choice)}
            className="min-h-11 px-4 font-semibold"
          >
            Continue
          </Button>
        </div>
      </div>
    </fieldset>
  );
}

// the answer in one line
export function LastPointAnswer({
  value,
  isDisabled,
  takesFocus,
  onEdit,
}: {
  value: RouteLastPoint;
  isDisabled: boolean;
  // after the question, which had it, has closed
  takesFocus: boolean;
  onEdit: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (takesFocus) {
      buttonRef.current?.focus();
    }
  }, [takesFocus]);
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-border-soft bg-card px-4 py-1 text-sm text-card-foreground shadow-card">
      <p className="min-w-0">
        Last point: <strong>the {value}</strong>
      </p>
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        aria-label="Change the last point"
        disabled={isDisabled}
        onClick={onEdit}
        className="min-h-11 px-2 text-xs font-semibold text-primary"
      >
        Change
      </Button>
    </div>
  );
}

// all points of a route of which the end is not known yet
export function RoutePoints({ preview }: { preview: RoutePreview }) {
  return (
    <section
      aria-label="Points"
      className="flex flex-col gap-2 rounded-xl border border-border-soft bg-card p-4 text-card-foreground shadow-card"
    >
      <h2 className="text-sm font-bold wrap-anywhere text-foreground">
        <bdi>{preview.name}</bdi>
        {` · ${preview.points.length} points`}
      </h2>
      <ol className="divide-y divide-border-soft text-xs">
        {preview.points.map((point, index) => (
          <li key={point.seq} className="flex justify-between gap-3 py-1.5">
            <span className="min-w-0 wrap-anywhere">{fullName(point)}</span>
            <span className="font-mono text-muted-foreground">{index + 1}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
