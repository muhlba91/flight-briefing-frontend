# 6. Briefing Job Cancellation, Activity View and Offline Cache

Accepted, 2026-12-21

## Context

[ADR 5](0005-asynchronous-briefing-polling-and-sse.md) defined the asynchronous polling contract, neutral checking states and failed-refresh degradation boundary. Adding user-triggered job cancellation, live progress feedback, overview-list status visibility, an activity view for recent runs and IndexedDB offline briefing persistence requires frontend UX and storage decisions aligned with `flight-briefing-backend/docs/adr/0010-briefing-job-lifecycle-extensions-and-route-contracts.md` without rewriting merged decision records.

## Decision

### Rating-Free Progress and User Cancellation

- **Rating-free live progress:** while a briefing job is `queued` or `running`, the UI displays stage and per-station or per-aerodrome fetch progress from `/api/flights/{id}/briefing-status`, never partial ratings or provisional directions.
- **User cancellation and deduplicated refresh feedback:** active jobs expose a Cancel control wired to `POST /api/flights/{id}/briefing-jobs/{job_id}/cancel`. Canceling a refresh leaves the prior snapshot visible under normal staleness rules without activating `TrustBannerMode` `"refresh_failed"`; canceling an initial run with no snapshot renders a neutral canceled state with a manual run action and never `GREEN`. When a refresh response carries `already_running: true`, the UI shows an informational notice alongside the Cancel control.

### Flights Overview List Polling and Activity View

- **Overview-list status and polling:** the Flights overview list displays explicit per-row status for `queued`, `running`, `failed`, `expired` and `canceled` jobs, applying `src/lib/briefing-trust.ts` so a failed or expired refresh never leaves a stale `GREEN` chip on the overview list. While any listed flight has an active job, the overview list polls conditionally with `ETag`.
- **Dedicated Activity sidebar view:** add a top-level `Activity` entry in the flight-workflow sidebar group backed by `GET /api/briefing-jobs`, keeping the Flights list focused. Each entry shows the flight link, trigger, state, timestamps, rating-free fetch progress, safe error message and a pruning indicator when `retain_until` is approaching, with Cancel for active runs and confirmed Retry (enqueuing a new run) for `failed`, `expired` or `canceled` runs.

### IndexedDB Offline Briefing Cache

- **User-scoped offline storage:** replace the placeholder Dexie store in `src/lib/db.ts` with `user_id`-scoped tables for cached flights (including latest and marked snapshots), mirrored user settings and minimal non-secret session metadata (`user_id` and display identity only, never tokens or cookies) to support read-only offline cold starts when `/api/me` fails for lack of network.
- **Retention window, cap and invalidation:** cache flights whose departure time falls within the user's server-backed settings window (`offline_cache_days_past` default 1, `offline_cache_days_future` default 3, `offline_cache_max_flights` default 20) plus the most recently opened flight, prioritizing marked flights during eviction. Expose a local cache readout and a `"Clear device cache"` control in Settings, remove deleted flights from IndexedDB immediately, guard cached payloads with a `cache_schema_version` constant and wipe the user's IndexedDB entries on logout or account switch. Service worker precaching remains limited to app shell assets; `/api` responses are never cached by the service worker.

## Alternatives

- **Render partial per-aerodrome ratings as weather arrives:** reduces perceived wait on multi-aerodrome routes, but can present a premature `GREEN` before a hazard at another field arrives and breaks the single-snapshot trust boundary.
- **Nest the job list inside the Flights page (close second):** avoids an extra sidebar entry, but crowds the primary flight overview with operational run history and retry controls.
- **Store offline cache limits in browser `localStorage` only:** allows device-specific limits, but splits user settings across two storage mechanisms and drops consistency between phone and desktop.
- **Cache only flights of the current UTC day:** simplifies eviction, but omits tomorrow morning's flight when briefed the evening before.

## Consequences

- The single trust boundary in [ADR 4](0004-client-side-staleness-only-boundary.md) and [ADR 5](0005-asynchronous-briefing-polling-and-sse.md) governs both the briefing page and the Flights overview list, including read-only offline cold starts from IndexedDB.
- Expired sessions (HTTP 401) keep cached briefings readable under a non-destructive sign-in banner, while explicit logout wipes cached flight data from the device.
- IndexedDB read or write errors (for example in private browsing or quota exhaustion) degrade cleanly without blocking online use.

## More Information

- [ADR 4: Client-Side Staleness-Only Boundary](0004-client-side-staleness-only-boundary.md)
- [ADR 5: Asynchronous Briefing Polling and SSE](0005-asynchronous-briefing-polling-and-sse.md)
- Backend companion record: `flight-briefing-backend/docs/adr/0010-briefing-job-lifecycle-extensions-and-route-contracts.md`
