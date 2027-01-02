import { WifiOff } from "lucide-react";

// why a page offers no change now, and how old what it shows is
export function OfflineNotice({ title, detail }: { title: string; detail?: string }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-xl border border-dashed border-info-border bg-info-bg px-4 py-3 text-sm text-foreground"
    >
      <WifiOff className="mt-0.5 size-4 shrink-0 text-info-icon" aria-hidden="true" />
      <div>
        <p className="font-semibold">{title}</p>
        {detail ? <p className="text-xs">{detail}</p> : null}
      </div>
    </div>
  );
}
