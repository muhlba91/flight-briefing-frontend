# Architecture

The frontend is an installable React and TypeScript single-page app under a strict Content Security Policy. It provides OIDC session handling, Settings, Aircraft & Profiles management, and reference aerodrome browsing while briefing calculations stay in the backend.

## Overview

```mermaid
flowchart LR
  subgraph browser [Browser]
    app[App]
    worker[Service worker]
    store[(IndexedDB)]
  end
  server[Vite server or Caddy]
  gateway[Gateway]
  backend[Backend]
  app -->|loads and API calls| worker
  app -->|local cache| store
  worker -->|app files and /api| server
  server -->|/api, Vite only| backend
  worker -.->|/api| gateway
  gateway -.-> backend
  gateway -.->|app files| server
  classDef planned stroke-dasharray: 5 5
  class gateway planned
```

Solid lines exist, dashed lines are planned. The app files come from the [Vite](https://vite.dev) development or preview server, or from [Caddy](https://caddyserver.com) in the container.

## Stack

- [React](https://react.dev) 19 and [TypeScript](https://www.typescriptlang.org) 6.0, built with Vite; TypeScript 7 is held back because tooling built on its API does not support it yet
- [TanStack Router](https://tanstack.com/router) with routes defined in code (`src/router.tsx`); feature routes, map and form pages load on demand behind the authenticated shell
- [TanStack Query](https://tanstack.com/query) (`src/lib/query.ts`, `src/lib/query-keys.ts`) for API caching, request cancellation, retries on transient errors and cache invalidation across settings and profile revisions
- [shadcn/ui](https://ui.shadcn.com) components on [Base UI](https://base-ui.com) with [Tailwind CSS](https://tailwindcss.com) v4, copied into `src/components/ui`; `number-field.tsx` is the project's own wrapper on Base UI
- [MapLibre GL](https://maplibre.org) with a local style (`src/map/style.ts`): no tiles, glyphs or sprites from another host
- [react-hook-form](https://react-hook-form.com) with [Zod](https://zod.dev) for forms, [Dexie](https://dexie.org) (IndexedDB) loaded dynamically when needed for device storage and logout cache clearing
- [vite-plugin-pwa](https://vite-pwa-org.netlify.app) with [Workbox](https://developer.chrome.com/docs/workbox): the build output is precached, `/api` is never cached
- [Inter](https://rsms.me/inter) and [Maple Mono](https://github.com/subframe7536/maple-font) from [Fontsource](https://fontsource.org) packages, served by the app itself under the SIL Open Font License; ligatures are off for Maple Mono, as they would alter METAR groups

## Sessions, CSRF and Client Configuration

`src/lib/auth.tsx` loads `/api/me` on startup with `credentials: "same-origin"` and stores the server-issued CSRF token in memory (`src/lib/api-client.ts`).

- Same-origin `/api/` mutations automatically carry `X-CSRF-Token`; cross-origin requests never receive the token and never trigger session-expiry listeners.
- HTTP 401 on startup redirects to `/login` with the current path preserved via `?next=`. Server 5xx or network failures show a retry view instead of logging the user out.
- HTTP 401 during an active session opens a non-destructive session-expired banner so visible data remains readable until the user signs in again.
- Sign-out calls `POST /api/auth/logout`, clears TanStack Query caches and IndexedDB unconditionally, and warns on `/login?error=logout_failed` if server revocation fails.

## Themes, Time Display and Workspace Views

- `src/tokens.css` and `src/lib/theme.tsx` implement `system`, `light` and `dark` themes via CSS custom properties and `.dark` / `data-theme` on the root element, persisted in `localStorage` and synced through `PATCH /api/settings`.
- `src/lib/time.ts` formats aviation timestamps in UTC as `hhmmZ` and in optional `Europe/Vienna` local time as `hhmmZ (hhmm LT)`, covering CET/CEST transitions.
- `src/routes/settings.tsx` manages display preferences, units, departure window defaults, preferred aircraft selection (marking unverified aircraft fail-closed across both type and registration) and read-only station pins.
- `src/routes/profiles.tsx` and `src/components/profiles/` manage the pilot profile, personal minima with live diffs and numeric validation, and aircraft types and registrations with `base_rev_no` optimistic locking, confirmation against `last_confirmed_revision`, named delete confirmations and 1 MiB YAML/JSON imports.
- `src/routes/quick-check.tsx` and `src/routes/home.tsx` surface active reference seed status (`ok`, `not_yet_effective`, `expired`, `missing`) and debounced aerodrome search.

## Content Security Policy

`csp.ts` holds the policy: no `unsafe-inline` or `unsafe-eval`. The Vite preview server sends it, and the container writes it into the Caddy configuration when it is built. The development server sends none, because Vite injects style elements there.

The policy shapes the code:

- Base UI renders no inline style elements (`CSPProvider` in `src/main.tsx`); `src/index.css` carries the scrollbar class it expects instead
- Zod runs with `jitless`, because its probe for `eval` is a violation
- the service worker is registered from the bundle, not by an inline script
- libraries that inject styles at runtime are banned in `biome.json`

Lint does not see what a dependency does at runtime, so `e2e/csp.spec.ts` opens the overlays, the form and the map with [Playwright](https://playwright.dev) and fails on a violation of the document, a `<style>` element or a console error. Violations inside the map worker are not caught.

The service worker serves cached responses with the headers they arrived with. `vite.config.ts` therefore adds a hash of the policy to every precache entry, so a change of `csp.ts` alone reaches installed clients. An open app looks for a new version every hour and when it becomes visible.

## Container

`Containerfile` builds the app and serves it with the unmodified official Caddy image as user 20000 on port 8080, without TLS, admin endpoint or volume. `Caddyfile` sends the policy, `X-Content-Type-Options`, `X-Frame-Options` and `Referrer-Policy`, answers unknown paths with the app, and `/api` and missing files in `/assets` with 404 (the gateway routes `/api` to the backend). Hashed files in `/assets` are cached for a year, everything else is checked on every load, so an update of the service worker is seen. No image is published yet.

A deployment drops all capabilities and adds `NET_BIND_SERVICE` back: the Caddy binary carries that file capability and does not start without it, also on port 8080.

## API Contract

The backend owns the OpenAPI contract. `api/openapi.yaml` is a copy, and `src/api` is generated from it with [Hey API](https://heyapi.dev). CI fails when `src/api` does not match the copy; nothing compares the copy with the contract of the backend.
