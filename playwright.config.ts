import { defineConfig, devices } from "@playwright/test";

// BASE_URL tests a server that already runs, such as the container
const external = process.env.BASE_URL;
const baseURL = external ?? "http://localhost:4173";

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  use: { baseURL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // the build output is tested, so that the CSP applies to what ships
  webServer: external
    ? undefined
    : {
        command: "yarn preview --port 4173 --strictPort",
        url: baseURL,
        reuseExistingServer: false,
      },
});
