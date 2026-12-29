import { useId, useState } from "react";

import type { PerfOptions } from "@/api";
import { CruiseChecklist, DefaultTag } from "@/components/route/cruise-checklist";
import { Button } from "@/components/ui/button";
import { type CruiseOption, cruiseLabel } from "@/lib/cruise-settings";

// a summary of the settings, which opens their checklist in place
export function CruiseField({
  options,
  value,
  hint,
  flatKt,
  onChange,
}: {
  options: readonly CruiseOption[];
  value: PerfOptions | null;
  hint?: string;
  // the default cruise speed, where the times use it
  flatKt?: number | null;
  onChange: (value: PerfOptions | null) => void;
}) {
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const flat = flatKt == null ? "Default cruise speed" : `Default cruise speed, ${flatKt} kt`;
  const rows = value
    ? [value.default, ...value.options.filter((key) => key !== value.default)]
    : [];

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would take the button into its legend's group of fields
    <div role="group" aria-labelledby={`${id}-label`} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span id={`${id}-label`} className="text-sm font-medium">
          Cruise settings
        </span>
        {options.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            aria-expanded={isOpen}
            onClick={() => setIsOpen(!isOpen)}
            className="min-h-11 px-2 text-xs font-semibold text-primary"
          >
            {isOpen ? "Done" : "Change"}
          </Button>
        ) : null}
      </div>
      {isOpen && options.length > 0 ? (
        <CruiseChecklist options={options} value={value} onChange={onChange} />
      ) : (
        <ul className="divide-y divide-border-soft rounded-lg border border-border px-3 text-sm">
          {rows.length === 0 ? <li className="py-2.5">{flat}</li> : null}
          {rows.map((key) => (
            <li key={key} className="flex items-center justify-between gap-2 py-2.5">
              <span className="min-w-0 wrap-anywhere">{cruiseLabel(key, options)}</span>
              {key === value?.default ? <DefaultTag /> : null}
            </li>
          ))}
        </ul>
      )}
      {hint ? <p className="text-sm wrap-anywhere text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
