import type { RouteLeg } from "@/api";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MAX_ALTITUDE_FT } from "@/lib/route-import";

// null for no entry and for one which is not an altitude
export function parseAltitudeFt(text: string): number | null {
  const value = /^\s*\d{1,5}\s*$/.test(text) ? Number(text) : Number.NaN;
  return value <= MAX_ALTITUDE_FT ? value : null;
}

// the one altitude of all legs for which the .gpx file has none
export function AltitudeField({
  legs,
  value,
  onChange,
}: {
  legs: readonly RouteLeg[];
  value: string;
  onChange: (value: string) => void;
}) {
  const isInvalid = value.trim() !== "" && parseAltitudeFt(value) === null;
  const typed = legs.filter((leg) => leg.altitude_typed).length;
  const missing = legs.filter((leg) => leg.altitude_ft === null).length;
  const count = typed
    ? `Used for ${typed} of ${legs.length} legs.`
    : `${missing} of ${legs.length} legs ${missing === 1 ? "has" : "have"} no altitude.`;
  return (
    <Field data-invalid={isInvalid}>
      <FieldLabel htmlFor="route-altitude">Altitude for legs without one (ft)</FieldLabel>
      <Input
        id="route-altitude"
        inputMode="numeric"
        autoComplete="off"
        placeholder="e.g. 3500"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={isInvalid}
        aria-describedby={isInvalid ? "route-altitude-error" : "route-altitude-hint"}
        className="min-h-11 font-mono"
      />
      {isInvalid ? (
        <FieldError id="route-altitude-error">
          {`Enter an altitude from 0 to ${MAX_ALTITUDE_FT} ft.`}
        </FieldError>
      ) : (
        <FieldDescription id="route-altitude-hint">
          {`${count} 0 to ${MAX_ALTITUDE_FT} ft, above mean sea level.`}
        </FieldDescription>
      )}
    </Field>
  );
}
