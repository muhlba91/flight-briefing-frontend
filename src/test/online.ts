import { onlineManager } from "@tanstack/react-query";

// without notify only the device changes, so that no event tells the app
export function setOnline(online: boolean, { notify = true } = {}): void {
  // a test of a script runs without a window
  if (typeof window === "undefined") {
    return;
  }
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: online });
  if (notify) {
    onlineManager.setOnline(online);
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  }
}
