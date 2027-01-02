# Maintenance

Files in this repository that require manual upkeep when contracts, security headers or visual tokens change.

## OpenAPI Contract (`api/openapi.yaml`)

- **What it controls:** the local copy of the backend OpenAPI 3 specification from which [Hey API](https://heyapi.dev) generates `src/api/types.gen.ts`, `src/api/sdk.gen.ts`, `src/api/client.gen.ts` and `src/api/index.ts`.

- **Why it matters:** frontend request shapes, response types and endpoint paths compile against `src/api/`. Stale endpoints or removed schemas stay compilable locally until runtime requests fail against the backend.

- **Who updates it and when:** the author of any backend contract change copies `api/openapi.yaml` from the backend repository and regenerates `src/api/` in the same change set.

  ```bash
  make api API_SPEC=../flight-briefing-backend/api/openapi.yaml
  ```

- **What to watch out for:** never edit files under `src/api/` by hand; `openapi-ts` overwrites the directory on each run. Removed operations must be removed from call sites before committing.

- **What catches mistakes:** `make api-check` regenerates into `node_modules/.cache/api-check` and diffs it against `src/api/`. CI runs `api-check` and `typecheck`, but nothing compares `api/openapi.yaml` against the backend repository automatically.

## About and Privacy Texts (`src/routes/about.tsx`)

- **What it controls:** the fixed texts of `/about`: the purpose, the data sources, the route import and the privacy section.
- **Why it matters:** the page states what the app stores, logs and sends, and where its data comes from.
- **Who updates it and when:** the author of a change of anything stored, logged or sent, in either repository, changes the privacy text in the same pull request. The source lines change together with the sources, as do the sections "Data Sources" and "Route Import" of `README.md`.
- **What to watch out for:** the page names neither the origin nor the edition of the reference data, signed in or out. It never says that the app fetches anything from SkyDemon.
- **What catches mistakes:** `src/routes/about.test.tsx` covers the signed-out wording and the links; nothing compares the privacy text with the code.

## Content Security Policy (`csp.ts`)

- **What it controls:** the single `contentSecurityPolicy` directive list sent by the Vite preview server (`vite.config.ts`) and written into `Caddyfile` by `scripts/csp-header.mjs` during container builds.
- **Fields and directives:**
  - `default-src 'none'`: blocks every resource type not explicitly permitted.
  - `script-src 'self'` and `style-src 'self'`: forbids inline scripts, inline style elements, `style` attributes, `unsafe-inline` and `unsafe-eval`.
  - `img-src 'self' data: blob:`: allows local assets and MapLibre GL canvas or sprite URLs.
  - `font-src 'self'`, `connect-src 'self'`, `worker-src 'self'` and `manifest-src 'self'`: restricts fonts, API calls, service workers, map workers and the PWA manifest to the app origin.
  - `object-src 'none'`, `base-uri 'none'`, `form-action 'self'` and `frame-ancestors 'none'`: disables plugins, base-tag hijacking, external form posts and clickjacking frames.
- **Why it matters:** cached service worker responses keep the headers they arrived with. `vite.config.ts` appends an 8-character SHA-256 hash of `contentSecurityPolicy` to precache revisions so a policy change reaches installed clients on update.
- **Who updates it and when:** the owner or change author updates `csp.ts` only when a deliberate architectural change requires a new directive, paired with a review of `docs/adr/0002-strict-csp-without-nonces.md`.
- **What to watch out for:** the Vite dev server does not send the CSP header because Vite injects `<style>` elements during development. Libraries that inject runtime styles are banned in `biome.json` (`noRestrictedImports`), and third-party components must not add inline `style` attributes.
- **What catches mistakes:** every Playwright test in `e2e/` runs against the production preview build and fails on any `securitypolicyviolation` event, injected `<style>` element, uncaught error or console error, except console errors which it lists in `expectedErrors` (`e2e/fixtures.ts`). `e2e/csp.spec.ts` also fails on a missing policy hash in `sw.js`. Unit tests also assert zero `[style]` attributes on rendered aviation instruments.

## Design Tokens (`src/tokens.css`)

- **What it controls:** light and dark CSS custom properties (`:root` and `.dark`) mapped to Tailwind CSS v4 utilities in `@theme inline`.
- **Token groups:**
  - **Surfaces and neutral chrome:** `--background`, `--foreground`, `--card`, `--surface-subtle`, `--instrument-bg`, `--instrument-link`, `--primary`, `--muted-foreground`, `--border`, `--border-strong` and `--border-soft`.
  - **Rating colors:** `--rating-green-*`, `--rating-amber-*`, `--rating-red-*`, `--rating-purple-*` and `--rating-unknown-*`, plus `--zone-safe`, `--zone-amber`, `--xbar-amber-dot` and `--xbar-red-hatch` for SVG instruments.
  - **Warning tone:** `--warning-bg`, `--warning-border` and `--warning-text`, for the note and the triangle of a failed refresh only; never for a rating.
  - **Awareness notes and map palette:** `--note`, `--note-heading`, `--info-border`, `--info-icon`, `--info-bg`, `--star` and `--map-*` (hex values because MapLibre GL cannot parse `oklch`).
- **Why it matters:** rating colors communicate flight-safety status and must stay isolated from neutral buttons, banners and navigation chrome. Links and text inside instrument wells (`--instrument-bg`) sit on a tinted background that requires higher contrast than `--card`.
- **Who updates it and when:** the author of any visual or theme change updates both `:root` and `.dark` together and exposes new variables in `@theme inline`.
- **What to watch out for:**
  - Never use raw Tailwind palette utilities (`bg-green-*`, `text-red-*`, `border-amber-*`) in components; always reference semantic tokens.
  - Maintain WCAG AA contrast of at least 4.5:1 for normal text and 3:1 for large text or UI graphics in both light and dark themes. Specifically, `--instrument-link` (`#0852a8` on `#d9e4f0` in light mode, 5.86:1; `#69cbff` on `#060a10` in dark mode, 10.95:1) exists because `--primary` falls below 4.5:1 on light `--instrument-bg`.
  - Keep `--map-*` values in hex or RGB rather than `oklch`.
- **What catches mistakes:** Biome enforces valid CSS and Tailwind directives (`make lint-code`), component tests verify semantic classes such as `text-instrument-link`, and `scripts/tokens-contrast.test.mjs` (run by `yarn test`) checks the contrast of the destructive, primary and warning tokens in both themes. The contrast of other tokens is checked in browser review.
