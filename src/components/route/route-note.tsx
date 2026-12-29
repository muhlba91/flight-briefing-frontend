import { Info } from "lucide-react";

// a note which appears after an action stands in a region which is always there, so that it is said
export function RouteNote({ title, text }: { title: string; text: string }) {
  return (
    <div
      data-slot="route-note"
      className="flex items-start gap-2 rounded-xl border border-info-border/60 bg-info-bg px-3.5 py-2.5 text-xs text-foreground"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
      <div className="min-w-0 wrap-anywhere">
        <p className="font-bold">{title}</p>
        <p>{text}</p>
      </div>
    </div>
  );
}
