import { cn } from "cn";
import { type ChangeEvent, useRef } from "react";

import { Button } from "@/components/ui/button";
import type { RouteFiles } from "@/lib/route-import";

// a field of one file; it takes both when both are picked in it
function FileSlot({
  label,
  inputLabel,
  kind,
  name,
  hint,
  action,
  isPrimary = false,
  isDisabled,
  onChoose,
  onRemove,
  isRemoveDisabled = false,
}: {
  label: string;
  inputLabel: string;
  kind: ".gpx" | ".flightplan";
  name: string | undefined;
  hint: string;
  action: "Choose" | "Add";
  isPrimary?: boolean;
  isDisabled: boolean;
  onChoose: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemove?: () => void;
  isRemoveDisabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const verb = name ? "Replace" : action;
  return (
    <div
      className={cn(
        "flex min-w-0 items-center justify-between gap-3 rounded-lg border p-3",
        name && onRemove && "flex-wrap",
        name ? "border-border-soft" : "border-dashed border-border-strong bg-surface-subtle",
      )}
    >
      {/* with two buttons they go below the name on a narrow screen */}
      <div className={cn("min-w-0", name && onRemove && "flex-1 basis-40")}>
        <p className="text-sm font-bold text-foreground">{label}</p>
        {name ? (
          <p dir="auto" className="font-mono text-xs break-all text-foreground">
            {name}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{hint}</p>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        aria-label={inputLabel}
        tabIndex={-1}
        disabled={isDisabled}
        onChange={onChoose}
        className="sr-only"
      />
      <div className="ml-auto flex shrink-0 gap-2">
        <Button
          type="button"
          variant={isPrimary && !name ? "default" : "outline"}
          aria-label={`${verb} the ${kind} file`}
          disabled={isDisabled}
          onClick={() => inputRef.current?.click()}
          className="min-h-11 shrink-0"
        >
          {verb}
        </Button>
        {name && onRemove ? (
          <Button
            type="button"
            variant="ghost"
            aria-label={`Remove the ${kind} file`}
            disabled={isDisabled || isRemoveDisabled}
            onClick={onRemove}
            className="min-h-11"
          >
            Remove
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// the two fields of the route files, before and after the route is read
export function SkyDemonFiles({
  files,
  isLoaded,
  isDisabled,
  onChoose,
  onRemovePlan,
  isReading,
}: {
  files: RouteFiles;
  isLoaded: boolean;
  isDisabled: boolean;
  onChoose: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemovePlan: () => void;
  // while files are read nothing is removed
  isReading: boolean;
}) {
  return (
    <section
      aria-label={isLoaded ? "Chosen files" : "SkyDemon files"}
      className="flex flex-col gap-3 rounded-xl border border-border-soft bg-card p-4 text-card-foreground shadow-card"
    >
      {isLoaded ? null : <h2 className="text-sm font-bold">SkyDemon files</h2>}
      <div className={cn("grid gap-3", !isLoaded && "md:grid-cols-2")}>
        <FileSlot
          label={files.gpx || isLoaded ? "Route (.gpx)" : "Route (.gpx), required"}
          inputLabel="Route file (.gpx)"
          kind=".gpx"
          name={files.gpx?.name}
          hint="The route: points, names and altitudes."
          action="Choose"
          isPrimary
          isDisabled={isDisabled}
          onChoose={onChoose}
        />
        <FileSlot
          label={files.plan ? "Pre-fill (.flightplan)" : "Pre-fill (.flightplan), optional"}
          inputLabel="Pre-fill file (.flightplan)"
          kind=".flightplan"
          name={files.plan?.name}
          hint={
            isLoaded
              ? "Aircraft, ETD, alternate."
              : "Fills in aircraft, ETD and alternate. Can be added later."
          }
          action={isLoaded ? "Add" : "Choose"}
          isDisabled={isDisabled}
          onChoose={onChoose}
          onRemove={onRemovePlan}
          isRemoveDisabled={isReading}
        />
      </div>
    </section>
  );
}
