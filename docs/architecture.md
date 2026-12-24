# Architecture

The frontend is an installable React and TypeScript single-page app under a strict Content Security Policy. It provides OIDC session handling, Settings, Aircraft & Profiles management, reference aerodrome browsing, single-aerodrome Quick Check creation, briefing run progress and briefing pack rendering while weather fetching and rating calculations stay in the backend.

## Overview

```mermaid
flowchart LR
  subgraph browser [Browser]
    app[App]
    worker[Service worker]
    store[(IndexedDB, planned)]
  end
  server[Vite server or Caddy]
  gateway[Gateway]
  backend[Backend]
  app -->|loads and API calls| worker
  app -.->|offline briefings, planned| store
  worker -->|app files and /api| server
  server -->|/api, Vite only| backend
  worker -.->|/api| gateway
  gateway -.-> backend
  gateway -.->|app files| server
  classDef planned stroke-dasharray: 5 5
  class gateway,store planned
```

Solid lines exist, dashed lines are planned. The app files come from the [Vite](https://vite.dev) development or preview server, or from [Caddy](https://caddyserver.com) in the container. Offline reading currently relies only on the in-memory TanStack Query cache and cached app shell files; IndexedDB offline briefing persistence is planned (the existing Dexie setup backs only the standalone `/form` storage test and is cleared on logout).

## Stack

- [React](https://react.dev) 19 and [TypeScript](https://www.typescriptlang.org) 6.0, built with Vite; TypeScript 7 is held back because tooling built on its API does not support it yet
- [TanStack Router](https://tanstack.com/router) with routes defined in code (`src/router.tsx`); feature routes, map and form pages load on demand behind the authenticated shell
- [TanStack Query](https://tanstack.com/query) (`src/lib/query.ts`, `src/lib/query-keys.ts`) for API caching, request cancellation, retries on transient errors, online reconnect refetching and cache invalidation across settings and profile revisions
- [shadcn/ui](https://ui.shadcn.com) components on [Base UI](https://base-ui.com) with [Tailwind CSS](https://tailwindcss.com) v4, copied into `src/components/ui`; `number-field.tsx` is the project's own wrapper on Base UI
- [MapLibre GL](https://maplibre.org) with a local style (`src/map/style.ts`): no tiles, glyphs or sprites from another host
- [react-hook-form](https://react-hook-form.com) with [Zod](https://zod.dev) for forms; [Dexie](https://dexie.org) (IndexedDB) is currently wired only to the standalone `/form` storage test and logout cache clearing, while offline briefing persistence in IndexedDB is planned
- [vite-plugin-pwa](https://vite-pwa-org.netlify.app) with [Workbox](https://developer.chrome.com/docs/workbox): the build output is precached, `/api` is never cached
- [Inter](https://rsms.me/inter) and [Maple Mono](https://github.com/subframe7536/maple-font) from [Fontsource](https://fontsource.org) packages, served by the app itself under the SIL Open Font License; ligatures are off for Maple Mono, as they would alter METAR groups

## Sessions, CSRF and Client Configuration

`src/lib/auth.tsx` loads `/api/me` on startup with `credentials: "same-origin"` and stores the server-issued CSRF token in memory (`src/lib/api-client.ts`).

- Same-origin `/api/` mutations automatically carry `X-CSRF-Token`; cross-origin requests never receive the token and never trigger session-expiry listeners.
- `src/lib/api-client.ts` applies a 30-second timeout to every request. An in-flight request aborts immediately when the browser transitions offline (`window` `offline` event).
- HTTP 401 on startup redirects to `/login` with the current path preserved via `?next=`. Server 5xx, offline or network failures show a retry view with the official Austro Control link, a `Not checked` list and the advisory notice instead of logging the user out.
- HTTP 401 during an active session opens a non-destructive session-expired banner so visible data remains readable until the user signs in again.
- Sign-out calls `POST /api/auth/logout`, clears TanStack Query caches and the Dexie IndexedDB store (used only by the `/form` storage test today; offline briefing persistence in IndexedDB is planned) unconditionally, and warns on `/login?error=logout_failed` if server revocation fails.

## Briefing Runs

`POST /api/flights` and `POST /api/flights/{id}/refresh` answer 202 with a queued briefing run, and the app treats any other success as a failed request; only a completed run writes a snapshot (`docs/adr/0005-asynchronous-briefing-polling-and-sse.md`, changed in part by `docs/adr/0007-one-request-timeout-and-server-reported-refresh-failure.md`). `src/lib/briefing-runs.ts` is the only poller, shared by the flight page and the flight lists, with one poll loop per flight.

- `GET /api/flights/{id}/briefing-status` is polled after 1 s, then 2 s, then every 5 s, with `If-None-Match`. Polling stops on a final state, on 404, on 401, while offline and when no view of the flight is mounted. A final state reloads the flight and the list. A 401 of any request pauses all active runs at once.
- `src/lib/briefing-runs.ts` takes in every server answer about a flight and keeps the one with the highest `briefing_sequence`: snapshot ID, run and `refresh_failed`, for the page and the lists. A lower one changes nothing, and it never replaces a newer one in the query cache. A read which leaves the cache with another snapshot than that answer is repeated once.
- A shown briefing with another snapshot ID than that answer is outdated: `GREEN` is stale on the page and in the list, and the page offers `Load again`. Cached flight and list queries which do not hold the snapshot are reloaded, also while not shown.
- After 2 minutes without a final state, counted from the time the run was queued, the result is unknown: `GREEN` is stale and page and list say `Result unknown`. The app derives this from the run and records no failure. It stays for that run until the run ends, also offline, after `Check status`, a new sign-in or a changed device clock. The limit is measured with `performance.now()`, and the age of a run with the server's clock, taken from the `Date` header of its responses. When the limit passed while the run was not watched, one status request comes first; `GREEN` is stale meanwhile. Window focus or `Check status` asks again, with a new 2-minute limit for polling.
- While an active run is not polled, offline or after a 401, no spinner turns and the run's notice says when the app checks the status again. After a 401 it does so once the session is confirmed again, which window focus asks for. `Check status` and `Load again` are disabled.
- A `failed` or `expired` run, a passed 2-minute limit and a failed refresh request, 503 included, degrade an existing briefing. A canceled run, a 429 cooldown and a request aborted offline do not. A cooldown counts down and disables every refresh button. After a failed refresh request other than 401, 404 and 503, the flight and the list are reloaded, because a run may be queued or, for a 429, has just succeeded.
- `refresh_failed` is true while a refresh failed or expired and no later run succeeded. The degradation is derived from it, so it outlasts a reload, a new run and a cancel.
- What the server cannot know is kept in memory: a 503 and a network error. It ends when an answer brings another snapshot: a failed read or an expired session does not replace it.
- A device clock more than 2 minutes behind the server's makes `GREEN` stale with the clock alert. Expiry times are compared with the later of the two clocks.
- A flight without a snapshot shows the run without a rating: checking, canceled, could not check or result unknown, with `Not checked`, including unavailable reference data, and the official briefing link.
- A first check and a refresh show the same progress: a station count and a collapsible list of station states.
- An active run can be canceled with `POST /api/flights/{id}/briefing-jobs/{job_id}/cancel`.

Server-Sent Events are planned (ADR 5).

## Themes, Time Display and Workspace Views

- `src/tokens.css` and `src/lib/theme.tsx` implement `system`, `light` and `dark` themes via CSS custom properties and `.dark` / `data-theme` on the root element, persisted in `localStorage` and synced through `PATCH /api/settings`.
- `src/lib/time.ts` formats aviation timestamps in UTC as `hhmmZ` and in optional `Europe/Vienna` local time as `hhmmZ (hhmm LT)`, covering CET/CEST transitions.
- `src/routes/settings.tsx` manages display preferences, units, departure window defaults, preferred aircraft selection (marking unverified aircraft fail-closed across both type and registration) and read-only station pins.
- `src/routes/profiles.tsx` and `src/components/profiles/` manage the pilot profile, personal minima with live diffs and numeric validation, and aircraft types and registrations with `base_rev_no` optimistic locking, confirmation against `last_confirmed_revision`, named delete confirmations and 1 MiB YAML/JSON imports.
- `src/routes/quick-check.tsx` and `src/components/quick-check/` create single-aerodrome quick checks from active reference seed aerodromes with server-resolved departure windows and aircraft defaults (without mutating preferred aircraft settings), debounced aerodrome search and recent quick-check management.
- `src/routes/flight-briefing.tsx` (`/flights/$flightId`) and `src/components/aviation/` render immutable briefing snapshots: direction and count chips, flight-ordered collapsible aerodrome blocks, CSP-safe SVG runway wind dials, linear crosswind scales, ceiling sky lines, daylight rows, responsive finding detail sheets/drawers with verbatim source payloads, change-since-mark diffs, `Not checked` lists, official briefing links and pilot marks.
- `src/components/aviation/staleness.ts` and the external trust store in `src/lib/briefing-trust.ts` evaluate `Finding.stale_at`, device clock skew and online refresh/refetch failures against the live device clock (`useDeviceClock`, refreshed on interval, tab visibility and window focus). Every consumer (header, count chips, instruments, finding drawer, `Change since your mark`, Home and Recent quick checks) derives `GREEN` eligibility from `src/lib/briefing-trust.ts`. Offline reading uses the in-memory TanStack Query cache and cached app shell files only; `/api` is never cached by the service worker, so a reloaded offline briefing is not available until dedicated IndexedDB offline persistence (planned) is added. Offline cached data keeps `GREEN` while still fresh with a single `Offline, as of <time>` banner and degrades to `PURPLE · stale` once stale or clock-skewed; a background refetch failing only for lack of network while offline counts as offline. A failed manual refresh while online degrades `GREEN` to `PURPLE · stale` across navigation and while retrying, and is cleared only when the server reports a newer snapshot ID (never by an answer with the same snapshot ID). A failed online `GET` refetch degrades `GREEN` until a fetch succeeds. Going offline after a prior online failure keeps `GREEN` degraded under one single offline banner without stacking retry errors. Worse ratings stand with a stale indicator, and the browser never computes or upgrades ratings.
- `src/routes/home.tsx` lists recent flights and quick checks grouped by UTC date (`Today`, `Upcoming`, `Earlier`) with inset rating rails, workspace shortcuts and active reference seed status. Each flight card shows a compact direction chip and the state of its run as muted text, or plain `Briefing HHMMZ` when neither exists.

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
