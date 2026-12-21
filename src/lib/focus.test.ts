import { describe, expect, test } from "vitest";

import { focusAlertIfSafe } from "@/lib/focus";

describe("focusAlertIfSafe", () => {
  test("moves focus when activeElement is document.body", () => {
    const alert = document.createElement("div");
    alert.tabIndex = -1;
    document.body.appendChild(alert);
    document.body.focus();

    expect(focusAlertIfSafe(alert)).toBe(true);
    expect(document.activeElement).toBe(alert);
    alert.remove();
  });

  test("moves focus when activeElement is a disabled button", () => {
    const button = document.createElement("button");
    const alert = document.createElement("div");
    alert.tabIndex = -1;
    document.body.append(button, alert);
    button.focus();
    button.disabled = true;

    expect(focusAlertIfSafe(alert)).toBe(true);
    expect(document.activeElement).toBe(alert);
    button.remove();
    alert.remove();
  });

  test("moves focus when activeElement has aria-disabled=true", () => {
    const control = document.createElement("button");
    control.setAttribute("aria-disabled", "true");
    const alert = document.createElement("div");
    alert.tabIndex = -1;
    document.body.append(control, alert);
    control.focus();

    expect(focusAlertIfSafe(alert)).toBe(true);
    expect(document.activeElement).toBe(alert);
    control.remove();
    alert.remove();
  });

  test("does not steal focus from an enabled input, textarea, select, button or link", () => {
    const alert = document.createElement("div");
    alert.tabIndex = -1;
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const button = document.createElement("button");
    const link = document.createElement("a");
    link.href = "#details";
    document.body.append(alert, input, textarea, select, button, link);

    for (const control of [input, textarea, select, button, link]) {
      control.focus();
      expect(document.activeElement).toBe(control);
      expect(focusAlertIfSafe(alert)).toBe(false);
      expect(document.activeElement).toBe(control);
    }

    for (const node of [alert, input, textarea, select, button, link]) {
      node.remove();
    }
  });

  test("returns false for null or disconnected target elements", () => {
    const detached = document.createElement("div");
    detached.tabIndex = -1;
    expect(focusAlertIfSafe(null)).toBe(false);
    expect(focusAlertIfSafe(detached)).toBe(false);
  });
});
