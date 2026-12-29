import { useRef } from "react";

import type { PerfOptions } from "@/api";
import { Button } from "@/components/ui/button";
import {
  type CruiseOption,
  MAX_CRUISE_SETTINGS,
  pruneOptions,
  toggleDefault,
  toggleOption,
} from "@/lib/cruise-settings";

export function DefaultTag() {
  return (
    <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-foreground">
      Default
    </span>
  );
}

// 1 to 3 of the settings, one of them the default; null with none ticked
export function CruiseChecklist({
  options,
  value,
  onChange,
}: {
  options: readonly CruiseOption[];
  value: PerfOptions | null;
  onChange: (value: PerfOptions | null) => void;
}) {
  // one which the type no longer has cannot be unticked, so it does not count
  const known = pruneOptions(value, options);
  const chosen = known?.options ?? [];
  // the button goes with the click, so its row keeps the focus
  const boxes = useRef(new Map<string, HTMLInputElement>());
  const isFull = chosen.length >= MAX_CRUISE_SETTINGS;

  return (
    <div className="flex flex-col gap-1.5">
      <ul className="flex flex-col gap-1.5">
        {options.map(({ key, label, range }) => {
          const isChosen = chosen.includes(key);
          return (
            <li
              key={key}
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-1 has-checked:border-primary"
            >
              <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3 has-disabled:opacity-50">
                <input
                  ref={(element) => {
                    if (element) {
                      boxes.current.set(key, element);
                    } else {
                      boxes.current.delete(key);
                    }
                  }}
                  type="checkbox"
                  checked={isChosen}
                  disabled={isFull && !isChosen}
                  onChange={() => onChange(toggleOption(known, key))}
                  className="size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
                />
                <span className="min-w-0 wrap-anywhere">
                  <bdi className="block text-sm font-semibold">{label}</bdi>
                  {range ? (
                    <span className="block text-xs text-muted-foreground">{range}</span>
                  ) : null}
                </span>
              </label>
              {known?.default === key ? (
                <DefaultTag />
              ) : isChosen ? (
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={`Make ${label} the default`}
                  onClick={() => {
                    boxes.current.get(key)?.focus();
                    onChange(toggleDefault(known, key));
                  }}
                  className="min-h-11 shrink-0 px-2 text-xs font-semibold text-primary"
                >
                  Make default
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p role="status" className="text-xs text-muted-foreground">
        {isFull
          ? `${MAX_CRUISE_SETTINGS} of ${MAX_CRUISE_SETTINGS} chosen: untick one to choose another.`
          : `${chosen.length} of ${MAX_CRUISE_SETTINGS} chosen.`}
      </p>
    </div>
  );
}
