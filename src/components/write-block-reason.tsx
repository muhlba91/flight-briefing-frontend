import { cn } from "cn";

// beside a disabled button, which names it with aria-describedby
export function WriteBlockReason({
  id,
  reason,
  inDialog = false,
}: {
  id: string;
  reason: string | null;
  // between the parts of a dialog, which bring their own padding
  inDialog?: boolean;
}) {
  return reason ? (
    <p id={id} className={cn("text-xs text-muted-foreground", inDialog && "shrink-0 px-4 py-2")}>
      {reason}
    </p>
  ) : null;
}
