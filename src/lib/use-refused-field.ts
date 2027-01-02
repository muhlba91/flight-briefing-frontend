import { useEffect } from "react";

import type { PlausibilityMessage } from "@/api";

// what takes the focus by itself
const FOCUSABLE = "input, button, select, textarea, [tabindex]";

// one function for all renders, as the effect depends on it
const always = () => true;

// moves to the first field for which the server refused a save. fieldIds maps the field names of the
// server to element ids and must not change between renders
export function useRefusedField(
  messages: readonly PlausibilityMessage[],
  fieldIds: Readonly<Record<string, string>>,
  canMove: () => boolean = always,
): void {
  const refused = messages.find(
    ({ severity, field }) => severity === "error" && typeof field === "string" && field in fieldIds,
  );

  useEffect(() => {
    const element = document.getElementById(fieldIds[refused?.field ?? ""] ?? "");
    if (!element || !canMove()) {
      return;
    }
    // an id can name a group, whose first enabled control takes the focus, or else the group
    const control = element.matches(FOCUSABLE)
      ? element
      : element.querySelector<HTMLElement>("input:not(:disabled), button:not(:disabled)");
    const field = control ?? element;
    if (!control) {
      field.tabIndex = -1;
    }
    field.setAttribute("aria-invalid", "true");
    field.focus();
    // the focus alone can leave it behind the sticky header of a page; a dialog has none, and
    // scrollIntoView would also move its parts
    if (!field.closest('[role="dialog"]')) {
      field.scrollIntoView?.({ block: "center" });
    }
    return () => {
      field.removeAttribute("aria-invalid");
      if (!control) {
        field.removeAttribute("tabindex");
      }
    };
  }, [refused, fieldIds, canMove]);
}
