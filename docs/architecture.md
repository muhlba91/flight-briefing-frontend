# Architecture

The frontend is an installable React and TypeScript single-page app under a strict Content Security Policy. It provides OIDC session handling, Settings, Aircraft & Profiles management, reference aerodrome browsing, single-aerodrome Quick Check creation, the import of SkyDemon routes, briefing run progress, briefing pack rendering, editing of flight names and descriptions, and an activity list of recent runs while weather fetching and rating calculations stay in the backend.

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
- [react-hook-form](https://react-hook-form.com) with [Zod](https://zod.dev) for forms, except the one of "New Route", whose changes ask for a preview; [Dexie](https://dexie.org) (IndexedDB) is currently wired only to the standalone `/form` storage test and logout cache clearing, while offline briefing persistence in IndexedDB is planned
- [vite-plugin-pwa](https://vite-pwa-org.netlify.app) with [Workbox](https://developer.chrome.com/docs/workbox): the build output is precached, `/api` is never cached
- [Inter](https://rsms.me/inter) and [Maple Mono](https://github.com/subframe7536/maple-font) from [Fontsource](https://fontsource.org) packages, served by the app itself under the SIL Open Font License; ligatures are off for Maple Mono, as they would alter METAR groups

## Sessions, CSRF and Client Configuration

`src/lib/auth.tsx` loads `/api/me` on startup with `credentials: "same-origin"` and stores the server-issued CSRF token in memory (`src/lib/api-client.ts`).

- Same-origin `/api/` mutations automatically carry `X-CSRF-Token`; cross-origin requests never receive the token and never trigger session-expiry listeners.
- `src/lib/api-client.ts` applies a 30-second timeout to every request. An in-flight request aborts immediately when the browser transitions offline (`window` `offline` event). The timeout, the offline event and the caller's abort signal end a request until its whole body has been read. A read whose answer or whole body is there only after more than 30 s, as after a sleep, counts as timed out. The device clock and `performance.now()` both measure this, and the longer time counts. A mutating request keeps such an answer, but its `Date` header is ignored. A mutating request made while the browser is offline is not sent and says that nothing was changed.
- Mutations run with `networkMode: "always"` (`src/lib/query.ts`), so none is paused offline and sent later. A save of profiles, settings, the theme or the name and description of a flight, an import, a delete, the creation of a flight or a briefing mark may have taken effect when it got no answer, a 502, a 504 or a 408 or 503 without a `code`, and the message says so (`isUnanswered` in `src/lib/api-client.ts`). A 503 or 408 with a `code` is an answered request, which changed nothing. An unexpected 2xx leaves the result unknown too.
- A dialog cannot be closed while its request is pending, and fields are locked while a save or an import runs (`src/components/locked-fields.tsx`). When the page was left or its tab is inactive and the request fails, a toast says what failed and what to do, also after a 401, but not after a sign-out or a change of user. The message of an inactive tab closes when the tab is shown again (`src/lib/use-dialog-request.ts`).
- Error toasts stay until closed, until their action is tried again or another user signs in (`src/lib/error-toast.ts`). A message is plain text of the app or of the backend, never a status text such as `Internal Server Error`; codes with an action have their own (`explainErrorCode`). An unanswered delete of a flight reads the flight list and the activity again; a 404 says that the flight is already gone and clears it from them; the flight page is left when the dialog is closed.
- A change of user and a sign-out end the session of every pending request. `useSessionMutation` (`src/lib/use-session-mutation.ts`) and `inSession` in `src/lib/briefing-runs.ts` drop the answer of a request from an earlier one: it writes nothing into the cache and shows no message, and its 401 does not end the present session. The pages of the authenticated layout are keyed by the user (`src/router.tsx`), so another user starts without the drafts and open dialogs of the previous one; an expired session and the same user again keep them.
- HTTP 401 on startup redirects to `/login` with the current path preserved via `?next=`. Server 5xx, offline or network failures show a retry view with the official Austro Control link, a `Not checked` list and the advisory notice instead of logging the user out.
- A 403 with `account_not_allowed` on any request, also on a save, reads `/api/me` again. When that answers the same, the session ends and the page says so, also with cached data, with `Retry` and `Sign in again`.
- HTTP 401 during an active session opens a non-destructive session-expired banner so visible data remains readable until the user signs in again. When the same user is confirmed again, also after signing in in another tab, which focus notices, the cached flights and lists and the failed queries are read again, and their success ends the failures the 401 left.
- `/login` says when the server is not reachable, with `Retry` and the official briefing link, disables signing in offline and sends a signed-in user to the page asked for. When the server answered without confirming the session, it shows the reason from the server instead, without `Retry` for `account_not_allowed`. A page which crashes or cannot be loaded shows `src/components/error-page.tsx` with reload, home, the official briefing link and the advisory notice.
- Sign-out calls `POST /api/auth/logout`, clears TanStack Query caches and the Dexie IndexedDB store (used only by the `/form` storage test today; offline briefing persistence in IndexedDB is planned) unconditionally, and warns on `/login?error=logout_failed` if server revocation fails.

## Briefing Runs

`POST /api/flights` and `POST /api/flights/{id}/refresh` answer 202 with a queued briefing run, and the app treats any other success as a failed request; only a completed run writes a snapshot (`docs/adr/0005-asynchronous-briefing-polling-and-sse.md`, changed in part by `docs/adr/0007-one-request-timeout-and-server-reported-refresh-failure.md`, `docs/adr/0008-refresh-request-which-fails-keeps-the-rating.md` and `docs/adr/0011-a-slow-run-is-not-a-failed-run.md`). `src/lib/briefing-runs.ts` is the only poller of a flight's status, shared by the flight page and the flight lists, with one poll loop per flight.

- `GET /api/flights/{id}/briefing-status` is polled after 1 s, then 2 s, then every 5 s, with `If-None-Match`. Polling stops on a final state, 30 s after the `expires_at` of the run, on 404 unless the flight, which is then read, still shows the run, on 401, while offline and when no view of the flight is mounted. A final state reloads the flight and the list. A 401 of any request pauses all active runs at once.
- `src/lib/briefing-runs.ts` takes in every server answer about a flight and keeps the one with the highest `briefing_sequence`: snapshot ID, run and `refresh_failed`, for the page and the lists. A lower one changes nothing, and it never replaces a newer one in the query cache. A read which leaves the cache with another snapshot than that answer is repeated once.
- `changed_profiles` of a flight lists what differs from the profiles of its briefing: while it is not empty, `GREEN` is stale on every view and the flight page says what changed, for any rating (`docs/adr/0009-changed-profiles-end-a-green.md`). The sequence does not rise with it, so of two reads with one sequence the later started one counts, and the cached list and detail are changed to match.
- After a save of minima or aircraft data, or an import, `GREEN` is stale until the flight has been read again. `useSessionMutation` starts this read of the list and all cached flights, also after a failed save, unless the server refused it (400, 401, 422, `account_not_allowed`, `csrf_rejected`, `request_timeout`) or it was never sent. When it takes more than 1 s, the flight page says that the changes are being checked.
- A shown briefing with another snapshot ID than that answer is outdated: `GREEN` is stale on the page and in the list, and the page offers `Load again`. Cached flight and list queries which do not hold the snapshot are reloaded, also while not shown.
- 1 minute after `enqueued_at`, on the server's clock, the flight page titles an active run `Taking longer than expected`, says that the check continues when the page is left, and links to the activity list. The title changes by itself and no rating changes. The lists say nothing.
- After 2 minutes without an answer which reports the run as active, the result is unknown: `GREEN` is stale and page and list say `Result unknown`. A status (200 or 304), the flight, the flight list and the activity list count. Data which is only shown again does not, nor do failed or outdated answers and the answers to requests which change something, such as a refresh, a mark or a new name. The time is measured with `performance.now()`. It starts when the app first holds the run. Polling goes on, and the next such answer before `expires_at` ends this. An answer at or after `expires_at` ends no doubt: the result is then unknown with the text of the next point.
- 30 s after `expires_at` of the run, offline at `expires_at`, the result is unknown too, with its own text, and `GREEN` is stale until the run ends. The server's clock, taken from the `Date` header of its responses, and the elapsed time count, whichever passes first. Polling stops 30 s after `expires_at`: a device which was offline at `expires_at` and is online again before that polls on, while the doubt stays. After that, window focus, a visible page, reconnecting, a new sign-in and `Check status` ask once, without starting the polling again.
- When one of the two limits passes, `GREEN` is stale at once and one status request comes before `Result unknown`, also after a hidden page, a sleeping device or a view which was not mounted. A request which was sent before the limit passed does not count as that one. For a silent run there is none when the requests have just been failing. Offline, after a 401 of any request and after a 404 of the status nobody can ask, so the result is unknown at once. The app derives all of this from the run and records no failure.
- While an active run is not polled, offline or after a 401, no spinner turns and the run's notice says when the app checks the status again. After a 401 it does so once the session is confirmed again, which window focus asks for. `Check status` and `Load again` are disabled.
- Where one status has several causes, the `code` of the answer decides (`isApiErrorCode`): a 503 without a `code` can come from a gateway (`docs/adr/0010-error-codes-explain-a-refused-request.md`).
- A run which failed with `aerodrome_not_found` names the aerodrome, which is no longer in the reference data. The activity list and the error banner offer no `Retry` for it; the button to check again stays, as new reference data can bring the aerodrome back. The flight stays in all lists.
- A `failed` or `expired` run, a silent run, a run past its end and a failed read degrade an existing briefing. A canceled run and a refresh request which does not get through do not (ADR 8). A cooldown counts down and disables all refresh buttons on the flight page, and only `Retry` of that flight on the activity list.
- `refresh_failed` is true while a refresh failed or expired and no later run succeeded. The degradation is derived from it, so it outlasts a reload, a new run and a cancel.
- A device clock more than 2 minutes behind the server's makes `GREEN` stale with the clock alert. Expiry times are compared with the later of the two clocks.
- A flight without a snapshot shows the run without a rating: checking, canceled, could not check or result unknown, with `Not checked`, including unavailable reference data, and the official briefing link.
- A first check and a refresh show the same progress: a station count and a collapsible list of station states.
- An active run can be canceled with `POST /api/flights/{id}/briefing-jobs/{job_id}/cancel`.
- Every refresh request goes through `requestRefresh` in `src/lib/briefing-runs.ts`. One which does not get through shows why; a full queue says that the refresh was not started, with the wait of `Retry-After`. After a failure the flight and the list are read again, also while not shown, and what they say counts. There is no such read after a full queue, which answers `briefing_queue_full`, or after missing reference data, which answers `reference_data_missing`. There is none after a 401 or a request aborted offline either. Such a read, also the one after a 404 of the status poll, counts as failed also when it is aborted offline. On the flight page the notice has `Retry`, except for a flight which is gone, `account_not_allowed` and `csrf_rejected`, and before the first briefing, where the run notice has the button; it gives way to a banner which says more, and ends with the next refresh, a new run or another briefing. On the activity list it ends with the next `Retry`, a newer run of the flight or when the flight is no longer listed.

Server-Sent Events are planned (ADR 5).

## Route Import

"New route" on Flights, and "New Route" in the sidebar, open `/new-route` (`src/routes/new-route.tsx`). The backend reads the files and computes every distance and time; the app computes none.

- One `.flightplan` file and at most one `.gpx` file, each at most 2 MiB, are read in the browser and sent as text (`src/lib/route-import.ts`). The app keeps them in the memory of the page only: not in IndexedDB, local storage, the query cache or a log. A sign-out and a change of user end the page. Files which are still being read when the page is left are not sent.
- `POST /api/routes/preview` stores nothing. `src/lib/use-route-preview.ts` aborts the earlier request and counts only the answer to the last one. While one is pending, and after one failed, the old times stay dimmed and "Create briefing" is disabled. A button which is disabled for a missing entry or a failed update says why.
- `registration_id` goes to the preview only once the pilot has picked an aircraft, `alternate_icao` only once the alternate differs from the one of the file, and `null` means no alternate. A typed name is never replaced by a later preview, and an ETD of the file which has passed, by the last preview or by the clock since, is shown as an error and blocks "Create briefing". A typed ETD which has passed is only noted, as the backend accepts it until the departure window has ended. While the pilot has entered no ETD, the date and time fields are those of the last answer, also when it has none.
- A first preview which is refused for a kept aircraft or ETD is asked for again without it, and the page says which entry was left out.
- A failed first preview has an error card, a failed update is said at the button. "Try again" is missing where the same request would be refused again, and offline.
- "Create briefing" is also disabled for an aircraft whose preview has no times, as the server refuses it.
- The refusal codes of the preview and the creation have their own texts in the app. A code which the app does not know gets a general one.
- The creation shares its flow with Quick Check, `createFlightSubmit` in `src/lib/flight-submit.ts`: one request at a time, nothing repeated or sent later, and an unknown result says to check the flights, also while the name or description are typed. A request is pending until the flight page has opened, so that a second tap sends nothing, but for 10 s at most after the server's answer, or until no page is left to open it. A failure which comes after the page was left is a toast for a route and a banner of the app shell for a quick check. The app shell announces a started flight whose page was left or cannot be loaded, in `src/components/flight-submit-banner.tsx`.

## Route Flights

A route flight is rated at its departure, destination and alternate only, and the page says that the weather along the route is not checked.

- The lists take the two ends from `departure` and `destination` of a flight, the page takes them from its `route`. Everything of an aerodrome is keyed by its role, `subject_role`, not by its code, so that the two ends of a round trip stay apart: lines, blocks, changes since the mark, "Not checked" and the finding detail, which names the role. See `src/lib/route-briefing.ts`.
- The summary has one line for each aerodrome, which opens its block. An aerodrome without reference data has no rating and no block. A finding whose role has no block is listed under "Other checks". When the flight may not be `GREEN`, no line and no block of it stays `GREEN`, nor a TAF trend, which holds for a quick check too. The summary shows the ETD with its date, and a line carries a date only for a time of another day.
- `RouteLegs` (`src/components/route/route-legs.tsx`) shows the legs and the still air times of a stored route, also before the first briefing, and of a preview. An alternate which is the destination, by its code or within 0.1 NM, has no line of its own.

## Names and Descriptions

`Edit` in the header of the flight page (`src/components/aviation/edit-flight-dialog.tsx`) changes the name and the description with `PATCH /api/flights/{id}`, which starts no briefing and changes no rating.

- Only changed fields are sent, `null` for an emptied one: the flight then has its automatic name again, or no description. The limits of 80 and 500 characters count code points of the trimmed text, like the backend, and apply to changed fields only.
- A failed save keeps the dialog and the text, and the dialog cannot be closed while saving. After an unknown result the fields already sent are sent again, also when set back, so that they can be restored, except a stored name over the limit. `Edit` and `Save` are disabled offline and after the session has expired. After an unknown result or a 404 the flight, the list and the activity are read again. The page of a flight which is gone keeps the dialog and its text until it is closed.
- `saveFlightTexts` in `src/lib/briefing-runs.ts` changes the texts of the cached detail, list and activity, which keep their age, and restarts those of their reads which are pending, as a canceled read restores the data from before the change. Every answer of a read which started before the save was answered gets the saved texts; a later read wins.
- The header cuts a long name, while the lists wrap it. A flight with a description shows it in the card `Your description`, below the notices and before the briefing, as plain text with its line breaks and the full name. Lists do not show it.

## Activity

`src/routes/activity.tsx` (`/activity`) lists the 50 newest briefing runs of all flights from `GET /api/briefing-jobs`, their state, times, station progress and, for a failed or timed out run, a text the app holds. When `has_more` says that there are older runs, the page says that they are not shown.

- The list has its own query. It is read again every 5 s while a listed run is queued or running, and not while offline, signed out or the view is not mounted. It is not a second poller of flights and rates nothing itself, but an answer which lists a followed run as active confirms that run. When the newest listed run of a flight has ended and the app holds another run or state for that flight, `reloadEndedRuns` takes it in at once, under the sequence the app holds, and reads the flight and the list again. Until the answer, a failed or timed out run degrades `GREEN`, a canceled run which the app followed does not, and any other counts as a briefing which is not shown yet. After a failed read, the list is read again every 30 s.
- `Cancel` and a confirmed `Retry` use the same requests as the flight page, and their answers go into `src/lib/briefing-runs.ts`. The list is read again after either, but not after a 401, a full queue, missing reference data or a request aborted offline. A cancel on the flight page and a created flight read it again too, and a deleted flight loses its rows.
- On the page, a 401 adds no message to the session banner. A cancel which did not go through offline or with any other error says that the check is, or may be, still running.
- `Retry` is offered on a failed, timed out or canceled run which is the newest of its flight, but not after `aerodrome_not_found`. The `Retry` dialog stays open until the server has answered.
- `Deleted within 24 h` marks a run whose `retain_until` is less than 24 h ahead by the server's clock, except the last failed or expired run of a flight, which the backend keeps until a later run ends with a result.

## Themes, Time Display and Workspace Views

- `src/tokens.css` and `src/lib/theme.tsx` implement `system`, `light` and `dark` themes via CSS custom properties and `.dark` / `data-theme` on the root element, persisted in `localStorage` and synced through `PATCH /api/settings`.
- `src/lib/time.ts` formats aviation timestamps in UTC as `hhmmZ` and in optional `Europe/Vienna` local time as `hhmmZ (hhmm LT)`, covering CET/CEST transitions.
- `src/routes/settings.tsx` manages display preferences, units, departure window defaults, preferred aircraft selection (marking unverified aircraft fail-closed across both type and registration) and read-only station pins. After a failed read, loaded data and unsaved edits stay, with a notice and `Retry`.
- `src/routes/profiles.tsx` and `src/components/profiles/` manage the pilot profile, personal minima with live diffs and numeric validation, and aircraft types and registrations with `base_rev_no` optimistic locking, confirmation against `last_confirmed_revision`, named delete confirmations and 1 MiB YAML/JSON imports. After a failed read, a tab keeps loaded data and unsaved edits and shows a notice with `Retry`. Unsaved edits also stay when the tab changes. `Reload latest` drops the edits only when its read succeeds and nothing was typed meanwhile; otherwise the edits and the conflict stay.
- `src/routes/quick-check.tsx` and `src/components/quick-check/` create single-aerodrome quick checks from active reference seed aerodromes with server-resolved departure windows and aircraft defaults (without mutating preferred aircraft settings), debounced aerodrome search and recent quick-check management.
- `src/routes/new-route.tsx` and `src/components/route/` import a route, as above. `src/components/route/` also renders the legs and the aerodrome lines of the flight page. The import shares `src/components/departure-fields.tsx` with Quick Check.
- `src/routes/flight-briefing.tsx` (`/flights/$flightId`) and `src/components/aviation/` render immutable briefing snapshots: direction and count chips, flight-ordered collapsible aerodrome blocks, CSP-safe SVG runway wind dials, linear crosswind scales, ceiling sky lines, daylight rows, responsive finding detail sheets/drawers with verbatim source payloads, change-since-mark diffs, `Not checked` lists, official briefing links and pilot marks. The header of a flight without a briefing shows the ETD in the time display setting. When a stored `GREEN` is stale only because its `stale_at` is 2 h before departure, a notice below the header says so with the time of the briefing, with its date when it is not from today, and asks for a refresh. From ETD on the notice is gone and `Before you go` says that the departure time has passed.
- `src/components/aviation/staleness.ts` and the external trust store in `src/lib/briefing-trust.ts` evaluate `Finding.stale_at`, device clock skew, failed reads, and the failed refresh and changed profiles which the server reports. They compare against the live device clock, `useDeviceClock`, which is refreshed on an interval, on tab visibility and on window focus. A `GREEN` without `stale_at` is stale. So is a `GREEN` direction without a `GREEN` check, also the one of an aerodrome of a route, which makes the whole flight stale, and a listed `GREEN` without `earliest_green_stale_at`. Every consumer derives `GREEN` eligibility from `src/lib/briefing-trust.ts`: header, count chips, instruments, finding drawer, `Change since your mark`, Home and Recent quick checks. Offline reading uses the in-memory TanStack Query cache and cached app shell files only; `/api` is never cached by the service worker, so a reloaded offline briefing is not available until dedicated IndexedDB offline persistence (planned) is added. Offline cached data keeps `GREEN` while still fresh with a single `Offline, as of <time>` banner and degrades to `PURPLE · stale` once stale or clock-skewed; a background refetch failing only for lack of network while offline counts as offline. A failed online `GET` refetch degrades `GREEN` to `PURPLE · stale` across navigation until a fetch succeeds. After a failed read of a flight its list rows stay stale until the flight is read, or a read of the list reports the same briefing as the cached flight or the flight is not cached. It counts from the first attempt, so a retry which goes offline leaves it; Home's list read retries once, except after a timeout, a 4xx or offline. Going offline after a prior online failure keeps `GREEN` degraded under one single offline banner without stacking retry errors. Worse ratings stand with a stale indicator, and the browser never computes or upgrades ratings.
- `src/routes/home.tsx` lists recent flights and quick checks grouped by UTC date (`Today`, `Upcoming`, `Earlier`) with inset rating rails, workspace shortcuts and active reference seed status. Each flight card shows a compact direction chip and the state of its run as muted text, or the plain ETD in the time display setting when neither exists. Without an active run the text says why the briefing needs attention: `Refresh failed`, `Could not update` after a failed read, `Minima changed`, `Aircraft changed` or `Profiles changed`, `Checking changes` after a profile save (`Changes not checked` offline), or `Refresh due` before ETD when a `GREEN` has expired. The list says when older flights are not shown (`has_more`). What did not work out or has an unknown result is bold.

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
