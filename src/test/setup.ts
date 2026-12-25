import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { resetRequestTimeoutMs, resetServerTime } from "@/lib/api-client";
import { resetBriefingRuns } from "@/lib/briefing-runs";
import { resetBriefingTrustStore } from "@/lib/briefing-trust";
import { resetQuickCheckSubmitForTests } from "@/lib/quick-check-submit";
import { setOnline } from "@/test/online";

afterEach(() => {
  cleanup();
  // after the cleanup, so that no view hears of it
  setOnline(true);
  resetBriefingRuns();
  resetBriefingTrustStore();
  resetQuickCheckSubmitForTests();
  resetRequestTimeoutMs();
  resetServerTime();
});
