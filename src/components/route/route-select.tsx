import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// long names wrap instead of being cut
export const WRAPPING_TRIGGER =
  "min-h-11 w-full whitespace-normal data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:wrap-anywhere";
export const WRAPPING_ITEM = "min-h-11 *:shrink! *:wrap-anywhere *:whitespace-normal!";

export function RouteSelect({
  id,
  label,
  value,
  options,
  placeholder,
  hint,
  error,
  disabled = false,
  onChange,
}: {
  id: string;
  label: string;
  value: string | null;
  options: { value: string; label: string }[];
  placeholder?: string;
  hint?: string;
  // why the choice blocks the form
  error?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        items={options}
        disabled={disabled}
        value={value}
        onValueChange={(next) => {
          if (next !== null) {
            onChange(next);
          }
        }}
      >
        <SelectTrigger
          id={id}
          aria-describedby={describedBy || undefined}
          aria-invalid={Boolean(error)}
          className={WRAPPING_TRIGGER}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} className={WRAPPING_ITEM}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </Field>
  );
}
