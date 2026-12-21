export function isSafeToMoveFocus(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const active = document.activeElement;
  if (
    active === null ||
    active === document.body ||
    active === document.documentElement ||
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
