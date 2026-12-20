import { defineConfig, devices } from "@playwright/test";

// BASE_URL tests a server that already runs, such as the container or local dev stack
const localLogin = process.env.E2E_LOCAL === "1";
const external = process.env.BASE_URL;
const baseURL = external ?? (localLogin ? "http://localhost:5173" : "http://localhost:4173");

export default defineConfig({
  testDir: "./e2e",
  testIgnore: localLogin ? undefined : [/\.local\.spec\.ts$/],
  testMatch: localLogin ? [/\.local\.spec\.ts$/] : undefined,
  forbidOnly: !!process.env.CI,
  use: { baseURL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // the build output is tested, so that the CSP applies to what ships
  webServer:
    external || localLogin
      ? undefined
      : {
          command: "yarn preview --port 4173 --strictPort",
          url: baseURL,
          reuseExistingServer: false,
        },
});
