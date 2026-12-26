import { cn } from "cn";
import { useLayoutEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { focusMain } from "@/lib/focus";
import { useIsOffline } from "@/lib/online";

// for a read: disabled while it runs and offline, where asking is not possible. It stays focusable,
// and hands the focus to the main content when it goes away with it, so that it does not fall back
// to the page. In a dialog, the dialog holds the focus
export function RetryButton({
  isRetrying,
  onClick,
  label = "Retry",
  pendingLabel = "Retrying...",
  disabled = false,
  variant = "outline",
  className,
}: {
  isRetrying: boolean;
  onClick: () => void;
  label?: string;
  pendingLabel?: string;
  disabled?: boolean;
  variant?: "default" | "outline";
  className?: string;
}) {
  const isOffline = useIsOffline();
  const isBusy = isRetrying && !isOffline;
  const buttonRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = buttonRef.current;
    return () => {
      if (button === document.activeElement && !button?.closest('[role$="dialog"]')) {
        // after the page, which may move the focus itself
        setTimeout(focusMain);
      }
    };
  }, []);
  return (
    <Button
      ref={buttonRef}
      type="button"
      variant={variant}
      disabled={isBusy || isOffline || disabled}
      focusableWhenDisabled
      onClick={onClick}
      className={cn("min-h-11 aria-disabled:opacity-50", className)}
    >
      {isBusy ? pendingLabel : label}
    </Button>
  );
}
