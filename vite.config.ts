import { createHash } from "node:crypto";
import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

import { contentSecurityPolicy } from "./csp.ts";

const proxy = { "/api": "http://localhost:8080" };

// cached responses keep their headers: a new policy has to change every precache entry
const cspRevision = createHash("sha256").update(contentSecurityPolicy).digest("hex").slice(0, 8);

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // registered from the bundle: an inline registration script would break the CSP
      injectRegister: false,
      // the glob below holds the icon, a second entry with another revision breaks the worker
      includeManifestIcons: false,
      manifest: {
        name: "Flight Briefing",
        short_name: "Briefing",
        description: "Advisory VFR flight briefing assistant",
        display: "standalone",
        theme_color: "#ffffff",
        background_color: "#ffffff",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml" }],
      },
      workbox: {
        globPatterns: ["**/*.{js,mjs,css,html,svg,woff2}"],
        navigateFallbackDenylist: [/^\/api(\/|$)/],
        manifestTransforms: [
          (entries) => ({
            manifest: entries.map((entry) => ({
              ...entry,
              revision: `${entry.revision ?? ""}-${cspRevision}`,
            })),
          }),
        ],
      },
    }),
  ],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: { proxy },
  preview: { proxy, headers: { "Content-Security-Policy": contentSecurityPolicy } },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
  },
});
