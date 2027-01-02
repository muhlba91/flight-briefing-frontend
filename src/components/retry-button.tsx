import { cn } from "cn";
import { useLayoutEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { focusMain } from "@/lib/focus";
import { useIsOffline } from "@/lib/online";

// the retry of a read. It is not shown offline, where nothing can be asked, and is disabled while
// the read runs. It stays focusable. When it disappears while it has the focus, the focus moves to
// the main content, so that it does not fall back to the page. In a dialog, the dialog holds it
export function RetryButton(props: Parameters<typeof OnlineRetryButton>[0]) {
  return useIsOffline() ? null : <OnlineRetryButton {...props} />;
}

function OnlineRetryButton({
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
      disabled={isRetrying || disabled}
      focusableWhenDisabled
      onClick={onClick}
      className={cn("min-h-11 aria-disabled:opacity-50", className)}
    >
      {isRetrying ? pendingLabel : label}
    </Button>
  );
}
