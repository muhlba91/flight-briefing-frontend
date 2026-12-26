import { cn } from "cn";
import type { ComponentProps } from "react";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { serverNow } from "@/lib/api-client";
import {
  addUtcDays,
  combineUtcDateAndTime,
  formatAviationTime,
  formatUtcDate,
  type TimeDisplay,
} from "@/lib/time";

type BoundInput = Pick<ComponentProps<"input">, "onChange" | "onBlur" | "ref"> & { value: string };

export function DepartureFields({
  date,
  time,
  onPickDate,
  deviceNow,
  timeDisplay,
  dateError,
  timeError,
  note,
}: {
  date: BoundInput;
  time: BoundInput;
  onPickDate: (date: string) => void;
  deviceNow: Date;
  timeDisplay: TimeDisplay;
  dateError?: { message?: string };
  timeError?: { message?: string };
  note?: string | null;
}) {
  const now = serverNow(deviceNow);
  const days = [
    ["Today", formatUtcDate(now)],
    ["Tomorrow", addUtcDays(now, 1)],
  ] as const;
  const etd = combineUtcDateAndTime(date.value, time.value);
  const preview = etd && timeDisplay === "local" ? formatAviationTime(etd, "local") : null;
  // an error of the date without a text of its own is said by the one of the time
  const timeErrorId = timeError?.message ? "etd-utc-error" : undefined;
  const dateDescribedBy = dateError?.message ? "departure-date-error" : dateError && timeErrorId;
  const timeDescribedBy = [preview && "etd-utc-preview", note && "etd-utc-note", timeErrorId]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field data-invalid={!!dateError}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FieldLabel htmlFor="departure-date">Departure date (UTC)</FieldLabel>
          <div className="flex items-center gap-1.5">
            {days.map(([label, day]) => (
              <button
                key={label}
                type="button"
                aria-pressed={date.value === day}
                onClick={() => onPickDate(day)}
                className={cn(
                  "min-h-11 cursor-pointer rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  date.value === day
                    ? "border-primary bg-accent text-accent-foreground"
                    : "border-border bg-surface-subtle text-foreground hover:border-primary/50",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <Input
          {...date}
          id="departure-date"
          type="date"
          aria-invalid={!!dateError}
          aria-describedby={dateDescribedBy}
          className="min-h-11 font-mono"
        />
        <FieldError id="departure-date-error" errors={[dateError]} />
      </Field>

      <Field data-invalid={!!timeError}>
        <FieldLabel htmlFor="etd-utc">ETD (UTC)</FieldLabel>
        <Input
          {...time}
          id="etd-utc"
          type="time"
          aria-invalid={!!timeError}
          aria-describedby={timeDescribedBy || undefined}
          className="min-h-11 font-mono"
        />
        {preview ? (
          <FieldDescription id="etd-utc-preview" className="font-mono">
            {`Local preview: ${preview}`}
          </FieldDescription>
        ) : null}
        {note ? <FieldDescription id="etd-utc-note">{note}</FieldDescription> : null}
        <FieldError id="etd-utc-error" errors={[timeError]} />
      </Field>
    </div>
  );
}
