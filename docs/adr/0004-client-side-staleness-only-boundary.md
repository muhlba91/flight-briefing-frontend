# 4. Client-Side Staleness-Only Boundary

Accepted, 2026-12-20

## Context

Briefings remain open on a pilot's phone while reception drops or time passes before departure. Weather observations can expire after the server built the snapshot, and a device clock set behind server time can hide expiration. At the same time, safety calculations (METAR and TAF parsing, elevation-adjusted ceilings, crosswind components, personal minima and legal limits) must produce one consistent result across clients without duplicating weather logic in TypeScript.

## Decision

The backend computes every rating, threshold comparison and auto-direction in immutable snapshots. The frontend never computes or upgrades a rating and applies only fail-closed staleness and refresh-failure degradation through one external trust store (`src/lib/briefing-trust.ts`) evaluated against the live device clock:

- A `GREEN` finding at or past `Finding.stale_at` (or with a malformed `stale_at`) becomes `PURPLE · stale` with `isStale: true`.
- Worse ratings (`RED`, `AMBER`, `UNKNOWN`, `PURPLE · judgement`, `PURPLE · incomplete`) keep their rating and add a stale indicator.
- When any snapshot timestamp (`oldest_input_at`, `created_at` or an input's `fetched_at`) is more than 2 minutes ahead of the device clock, the UI warns the pilot and degrades all `GREEN` findings and directions to `PURPLE · stale`.
- Being offline alone does not remove `GREEN`. Offline reading uses the in-memory TanStack Query cache and cached app shell files only; `/api` is never cached by the service worker, so a reloaded offline briefing is not available until dedicated offline persistence is added. Offline cached data keeps `GREEN` while still fresh with a single `Offline, as of <time>` banner and degrades to `PURPLE · stale` once past `stale_at` or clock-skewed. A background refetch that fails only for lack of network while offline counts as offline rather than an online failure, and an in-flight request aborts immediately on the browser `offline` event.
- A failed manual refresh while online degrades `GREEN` to `PURPLE · stale` across route navigation and while a retry is in flight, and is cleared only by a successful refresh or a fetch returning a newer snapshot ID. A `GET` returning the same snapshot ID never clears a failed manual refresh. A failed online `GET` refetch degrades `GREEN` until a fetch succeeds. Going offline while a prior online failure is active keeps `GREEN` degraded under one unified offline banner instead of stacking retry alerts. Reconnecting from offline to online refetches active queries rather than restoring `GREEN` without a fresh response.
- Quick-check creation (`POST /api/flights`) and manual briefing refresh (`POST /api/flights/{id}/refresh`) use a 65-second client timeout (above the backend's 60-second server write timeout), versus 30 seconds for mark, delete and general API requests. Pending actions display a slow-request status notice after 10 seconds, and on timeout show an unknown-result alert while automatically refetching so a server-completed newer snapshot clears the failed-refresh state.
- `useDeviceClock` updates on a 30-second interval and immediately on `visibilitychange` (when visible) and `focus` so sleeping tabs reflect expiration on return.

## Alternatives

- **Server-only staleness on refresh:** avoids client clock handling, and is the close second, but leaves an open or offline briefing showing stale `GREEN` until the pilot triggers a network request.
- **Re-evaluating checks in the browser:** would allow local what-if edits offline, but splits safety rules across Go and TypeScript and risks rating drift between client and server.
- **Hiding cached briefings once stale:** prevents reading stale `GREEN`, but removes the raw METAR, TAF and runway data a pilot still needs to inspect when offline.

## Consequences

- Safety math stays in one place (the backend), and frontend tests only need to verify boundary transitions, trust-store state and display rules in `src/lib/briefing-trust.ts`, `src/components/aviation/staleness.ts` and `src/lib/flights.ts`.
- A device clock set far ahead degrades `GREEN` early (fail-closed), while a device clock set more than 2 minutes behind triggers the clock-skew warning and prevents `GREEN` from appearing.
- Storing per-flight and list online-failure state outside React components prevents route changes, in-flight retries or same-snapshot `GET` responses from restoring `GREEN` before a successful refresh or newer snapshot arrives.
- Any future offline what-if evaluation requires a separate design decision rather than incremental client rating logic.

## More Information

`docs/architecture.md` describes the snapshot display pipeline, `src/lib/briefing-trust.ts` owns the trust resolver and failure store, and `src/components/aviation/staleness.ts` implements the clock boundary.
