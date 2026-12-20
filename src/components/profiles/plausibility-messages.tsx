import { AlertCircle, X } from "lucide-react";

import type { PlausibilityMessage } from "@/api";
import { Button } from "@/components/ui/button";

export function MessageList({ messages }: { messages: readonly PlausibilityMessage[] }) {
  if (messages.length === 0) {
    return null;
  }
  return (
    <ul className="flex flex-col gap-1.5 text-xs">
      {messages.map((msg, index) => (
        <li
          key={`${msg.code}-${msg.field ?? index}`}
          className="flex flex-wrap items-baseline gap-2 rounded-lg border border-border bg-surface-subtle px-2.5 py-1.5"
        >
          <span
            className={
              msg.severity === "error"
                ? "rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive uppercase"
                : "rounded-full border border-dashed border-muted-foreground bg-card px-2 py-0.5 text-[11px] font-semibold text-foreground uppercase"
            }
          >
            {msg.severity}
          </span>
          <span className="font-mono font-semibold text-foreground">{msg.code}</span>
          {msg.field ? <span className="font-mono text-muted-foreground">{msg.field}</span> : null}
          <span className="text-foreground">{msg.message}</span>
        </li>
      ))}
    </ul>
  );
}

export function PlausibilityWarningsBanner({
  title = "Plausibility warnings",
  messages,
  onDismiss,
}: {
  title?: string;
  messages: readonly PlausibilityMessage[];
  onDismiss?: () => void;
}) {
  if (messages.length === 0) {
    return null;
  }
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-xl border border-dashed border-info-border bg-info-bg p-3 text-sm text-foreground"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold">
          <AlertCircle className="size-4 shrink-0 text-info-icon" aria-hidden="true" />
          <span>{title}</span>
        </div>
        {onDismiss ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Dismiss warnings"
            onClick={onDismiss}
            className="min-h-11 min-w-11"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      <MessageList messages={messages} />
    </div>
  );
}
