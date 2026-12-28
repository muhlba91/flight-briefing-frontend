import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { resetRequestTimeoutMs, resetServerTime } from "@/lib/api-client";
import { resetBriefingRuns } from "@/lib/briefing-runs";
import { resetBriefingTrustStore } from "@/lib/briefing-trust";
import { resetFlightSubmitsForTests } from "@/lib/flight-submit";
import { resetThemeChoice } from "@/lib/theme-save";
import { setOnline } from "@/test/online";

afterEach(() => {
  cleanup();
  // after the cleanup, so that no view hears of it
  setOnline(true);
  resetBriefingRuns();
  resetBriefingTrustStore();
  resetFlightSubmitsForTests();
  resetRequestTimeoutMs();
  resetServerTime();
  resetThemeChoice();
  // a sign-out which the server was not told of outlives the page. A test of a script has no window
  globalThis.window?.localStorage.clear();
});
