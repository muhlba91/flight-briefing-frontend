import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";

import type { RevisionDiffItem } from "@/api";
import { valueLabel } from "@/lib/field-labels";

type DiffChangeKind = "added" | "removed" | "changed";
export type ConfirmationRowKind = DiffChangeKind | "unchanged";

interface DiffEntry {
  path: string;
  kind: DiffChangeKind;
  previous: unknown;
  next: unknown;
}

interface ConfirmationRow {
  path: string;
  kind: ConfirmationRowKind;
  previous: unknown;
  next: unknown;
}

interface RevisionDiffProps {
  previous?: object | null;
  next?: object;
  entries?: readonly DiffEntry[];
  title?: string;
  emptyMessage?: string;
  className?: string;
}

export const MAX_DIFF_DEPTH = 32;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function flattenValue(value: unknown, prefix: string, out: Map<string, unknown>, depth = 0): void {
  if (depth >= MAX_DIFF_DEPTH) {
    if (prefix) {
      out.set(prefix, value);
    }
    return;
  }

  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    if (keys.length === 0) {
      if (prefix) {
        out.set(prefix, {});
      }
      return;
    }
    for (const key of keys) {
      const nextPath = prefix ? `${prefix}.${key}` : key;
      flattenValue(value[key], nextPath, out, depth + 1);
    }
    return;
  }

  if (Array.isArray(value) && value.some((item) => isPlainObject(item))) {
    value.forEach((item, index) => {
      flattenValue(item, `${prefix}[${index}]`, out, depth + 1);
    });
    return;
  }

  if (prefix) {
    out.set(prefix, value);
  }
}

export function flattenRecord(record: unknown): Map<string, unknown> {
  const result = new Map<string, unknown>();
  flattenValue(record, "", result, 0);
  return result;
}

export function valuesEqual(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (depth >= MAX_DIFF_DEPTH) {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length && a.every((item, index) => valuesEqual(item, b[index], depth + 1))
    );
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return (
      keysA.length === keysB.length &&
      keysA.every((key) => Object.hasOwn(b, key) && valuesEqual(a[key], b[key], depth + 1))
    );
  }
  return false;
}

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

export function diffEntriesFromItems(items: readonly RevisionDiffItem[]): DiffEntry[] {
  const entries: DiffEntry[] = [];
  for (const item of items) {
    const hasOld = isPresent(item.old_value);
    const hasNew = isPresent(item.new_value);
    if (!hasOld && hasNew) {
      entries.push({ path: item.path, kind: "added", previous: undefined, next: item.new_value });
    } else if (hasOld && !hasNew) {
      entries.push({ path: item.path, kind: "removed", previous: item.old_value, next: undefined });
    } else if (hasOld && hasNew && !valuesEqual(item.old_value, item.new_value)) {
      entries.push({
        path: item.path,
        kind: "changed",
        previous: item.old_value,
        next: item.new_value,
      });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

export function computeRevisionDiff(previous: unknown, next: unknown): DiffEntry[] {
  const prevMap = isPresent(previous) ? flattenRecord(previous) : new Map<string, unknown>();
  const nextMap = isPresent(next) ? flattenRecord(next) : new Map<string, unknown>();

  const allPaths = Array.from(new Set([...prevMap.keys(), ...nextMap.keys()])).sort();
  const entries: DiffEntry[] = [];

  for (const path of allPaths) {
    const prevVal = prevMap.get(path);
    const nextVal = nextMap.get(path);
    const hasPrev = prevMap.has(path) && isPresent(prevVal);
    const hasNext = nextMap.has(path) && isPresent(nextVal);
    if (!hasPrev && hasNext) {
      entries.push({ path, kind: "added", previous: undefined, next: nextVal });
    } else if (hasPrev && !hasNext) {
      entries.push({ path, kind: "removed", previous: prevVal, next: undefined });
    } else if (hasPrev && hasNext && !valuesEqual(prevVal, nextVal)) {
      entries.push({ path, kind: "changed", previous: prevVal, next: nextVal });
    }
  }

  return entries;
}

export function computeConfirmationRows(
  lastConfirmed: unknown,
  current: unknown,
  requiredPaths: readonly string[] = [],
): ConfirmationRow[] {
  const hasLastConfirmed = isPresent(lastConfirmed);
  const confirmedMap = hasLastConfirmed ? flattenRecord(lastConfirmed) : new Map<string, unknown>();
  const currentMap = isPresent(current) ? flattenRecord(current) : new Map<string, unknown>();

  const allPaths = Array.from(
    new Set([...confirmedMap.keys(), ...currentMap.keys(), ...requiredPaths]),
  ).sort();
  const rows: ConfirmationRow[] = [];

  for (const path of allPaths) {
    const prevVal = confirmedMap.get(path);
    const nextVal = currentMap.get(path);
    const hasPrev = confirmedMap.has(path) && isPresent(prevVal);
    const hasNext = currentMap.has(path) && isPresent(nextVal);

    if (!hasLastConfirmed) {
      rows.push({ path, kind: "added", previous: undefined, next: hasNext ? nextVal : null });
      continue;
    }

    if (!hasPrev && hasNext) {
      rows.push({ path, kind: "added", previous: undefined, next: nextVal });
    } else if (hasPrev && !hasNext) {
      rows.push({ path, kind: "removed", previous: prevVal, next: undefined });
    } else if (!hasPrev && !hasNext) {
      rows.push({ path, kind: "unchanged", previous: null, next: null });
    } else if (hasPrev && hasNext) {
      if (valuesEqual(prevVal, nextVal)) {
        rows.push({ path, kind: "unchanged", previous: prevVal, next: nextVal });
      } else {
        rows.push({ path, kind: "changed", previous: prevVal, next: nextVal });
      }
    }
  }

  return rows;
}

export function formatLeafValue(value: unknown): string {
  if (value === undefined || value === null) {
    return "not set";
  }
  if (typeof value === "string") {
    return value.length === 0 ? "(empty)" : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value) ?? "[nested value]";
  } catch {
    return "[nested value]";
  }
}

const KIND_LABELS: Record<DiffChangeKind, string> = {
  added: "Added",
  changed: "Changed",
  removed: "Removed",
};

const KIND_BADGE_CLASSES: Record<DiffChangeKind, string> = {
  added: "border-transparent bg-accent text-accent-foreground",
  changed: "border-primary/40 bg-card text-primary",
  removed: "border-dashed border-border-strong bg-muted text-muted-foreground",
};

export function ValueBadge({ kind }: { kind: DiffChangeKind }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold",
        KIND_BADGE_CLASSES[kind],
      )}
    >
      {KIND_LABELS[kind]}
    </span>
  );
}

// one value with its label, and the value before it where it changed
export function ValueRow({
  label,
  badge,
  previous,
  next,
  isChange = false,
  ...props
}: {
  label: string;
  badge?: ReactNode;
  // the text of the value before, if it is to be struck through
  previous?: string;
  next: string;
  isChange?: boolean;
} & ComponentProps<"li">) {
  return (
    <li {...props} className="border-b border-border/60 py-2 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">{label}</span>
        {badge}
      </div>
      <div dir="auto" className="mt-0.5 font-mono text-sm wrap-anywhere tabular-nums">
        {previous === undefined ? null : (
          <>
            <span className="sr-only">was </span>
            <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground line-through">
              {previous}
            </span>{" "}
            <span aria-hidden="true">→</span> <span className="sr-only">now </span>
          </>
        )}
        <span
          className={cn(
            "font-semibold",
            isChange ? "rounded bg-accent px-1.5 py-0.5 text-accent-foreground" : "text-foreground",
          )}
        >
          {next}
        </span>
      </div>
    </li>
  );
}

export function RevisionDiff({
  previous = null,
  next = {},
  entries: providedEntries,
  title = "Revision changes",
  emptyMessage = "No changes detected.",
  className,
}: RevisionDiffProps) {
  const entries = providedEntries ?? computeRevisionDiff(previous, next);
  const counts = (["added", "changed", "removed"] as const)
    .map((kind) => ({ kind, count: entries.filter((entry) => entry.kind === kind).length }))
    .filter(({ count }) => count > 0);

  return (
    <section
      aria-label={title}
      className={cn(
        "rounded-xl border border-border bg-card p-4 text-card-foreground shadow-card",
        className,
      )}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold tracking-tight">{title}</h2>
        {counts.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
            {counts.map(({ kind, count }) => (
              <span key={kind}>
                {count} {kind}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyMessage}</p>
      ) : (
        <ul>
          {entries.map((entry) => (
            <ValueRow
              key={entry.path}
              data-diff-kind={entry.kind}
              label={valueLabel(entry.path)}
              badge={<ValueBadge kind={entry.kind} />}
              previous={entry.kind === "added" ? undefined : formatLeafValue(entry.previous)}
              next={formatLeafValue(entry.next)}
              isChange
            />
          ))}
        </ul>
      )}
    </section>
  );
}
