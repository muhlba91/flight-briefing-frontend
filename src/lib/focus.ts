export function isSafeToMoveFocus(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const active = document.activeElement;
  if (
    active === null ||
    active === document.body ||
    active === document.documentElement ||
    // where the focus is put when what had it went away
    active.tagName === "MAIN" ||
    !active.isConnected
  ) {
    return true;
  }
  if ("disabled" in active && (active as { disabled?: unknown }).disabled) {
    return true;
  }
  if (active.getAttribute("aria-disabled") === "true") {
    return true;
  }
  return false;
}

export function focusAlertIfSafe(el: HTMLElement | null): boolean {
  if (!el?.isConnected) {
    return false;
  }
  if (!isSafeToMoveFocus()) {
    return false;
  }
  el.focus();
  return true;
}

// for a focus whose element went away, so that it does not fall to the page
export function focusMain(): void {
  const main = document.querySelector("main");
  if (!main || !isSafeToMoveFocus()) {
    return;
  }
  main.tabIndex = -1;
  // the user stays where the retried part is
  main.focus({ preventScroll: true });
}
