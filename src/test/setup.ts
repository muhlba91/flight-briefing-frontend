import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { resetRequestTimeoutMs } from "@/lib/api-client";
import { resetBriefingTrustStore } from "@/lib/briefing-trust";
import { resetQuickCheckSubmitForTests } from "@/lib/quick-check-submit";

afterEach(() => {
  cleanup();
  resetBriefingTrustStore();
  resetQuickCheckSubmitForTests();
  resetRequestTimeoutMs();
});
