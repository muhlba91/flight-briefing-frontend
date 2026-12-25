import { type ReactNode, useLayoutEffect, useRef } from "react";

import { isSafeToMoveFocus } from "@/lib/focus";

// locks a form while it is sent, so that no entry is lost, and gives the focus back afterwards
export function LockedFields({ isLocked, children }: { isLocked: boolean; children: ReactNode }) {
  const fieldsetRef = useRef<HTMLFieldSetElement | null>(null);
  const focusedRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const fieldset = fieldsetRef.current;
    const active = document.activeElement;
    if (isLocked) {
      focusedRef.current =
        active instanceof HTMLElement && fieldset?.contains(active) ? active : null;
      return;
    }
    const focused = focusedRef.current;
    focusedRef.current = null;
    // a dialog takes the focus itself when its focused field is locked
    if (focused?.isConnected && (isSafeToMoveFocus() || active?.contains(fieldset))) {
      focused.focus();
    }
  }, [isLocked]);

  return (
    <fieldset ref={fieldsetRef} disabled={isLocked} className="contents">
      {children}
    </fieldset>
  );
}
