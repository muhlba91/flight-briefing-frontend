# 5. Asynchronous Briefing Polling and SSE

Accepted, 2026-12-21

## Context

Single-aerodrome weather checks fit inside a synchronous HTTP request while only one upstream source is queried, using a 65-second client timeout above the backend's 60-second write timeout. Adding a second briefing data source or multi-leg route checks will push slow upstream fetches past a single request window and increase timeout-induced unknown-result states. The frontend needs a contract for asynchronous briefing creation and refresh before a second data source is introduced, while preserving the safety boundary of `docs/adr/0004-client-side-staleness-only-boundary.md` and matching the backend execution contract in `flight-briefing-backend/docs/adr/0009-asynchronous-briefing-execution.md`.

## Decision

Briefing creation and refresh move to an asynchronous polling contract before the second data source is added, with seams reserved for Server-Sent Events (SSE) in a later iteration.

### Rating Rule, OpenAPI Shape and No-Snapshot States

- **Snapshots and `checking`:** A snapshot is only written by a completed evaluation. `checking` is a read-model state, not a snapshot and not a rating (never `GREEN`, `AMBER`, `RED`, `PURPLE` or `UNKNOWN`, and with no provisional direction).
- **OpenAPI representation:** Flight list and detail responses expose a nullable `latest_snapshot` alongside a `briefing_job` object. When `latest_snapshot` is `null` and a job is `queued` or `running`, the UI renders a neutral `checking` view alongside `Not checked` and the advisory line. During a refresh on a flight that already has a snapshot, `latest_snapshot` stays visible with a `refreshing` flag rendered under a `Refreshing` label.
- **Failed flight without a snapshot:** A `failed` job on a flight with `latest_snapshot: null` renders a terminal `"could not check, try again"` view, never `GREEN`, `PURPLE` or a provisional rating.
- **Creation, rollout overlap and pilot marks:** `POST /api/flights` returns HTTP `202`, and the client accepts both `200` and `202` during pod rollout overlap. Marking a flight briefed before a snapshot exists returns HTTP `409`.

### Status Document, HTTP Semantics and Polling

- **Status endpoint:** While a job is active, the client polls `/api/flights/{id}/briefing-status` with `If-None-Match` carrying the per-flight monotonic sequence `ETag`. The backend increments this per-flight sequence in the same transaction as every job state change and snapshot insert (not via a `bigserial`).
- **Headers and partial results:** The server sends `Cache-Control: private, no-cache` on status responses. Partial per-source results returned while a run is in progress never carry a rating (`GREEN`, `AMBER`, `RED`, `PURPLE` or `UNKNOWN`).
- **Back-off, `404` and `401`:** Polling starts on a 1 to 2 s interval and backs off to 5 s. The client stops polling immediately on HTTP `404` and follows the existing HTTP `401` and session-expiry handling.
- **Non-terminal 2-minute poll cap:** Stopping active polling at the 2-minute cap shows `"result unknown"`. This state is not terminal: because the backend job `max_age` of 6 min is longer than the 2-minute client poll cap, the backend job may still complete later, so the next window focus or manual poll resumes polling against `/api/flights/{id}/briefing-status`.

### Failed-Refresh Degradation

- **Shared failure boundary:** Failed-refresh degradation shifts from synchronous HTTP failure to two asynchronous triggers: a job reporting state `failed`, and reaching the 2-minute poll cap. Reaching the poll cap counts as failed-refresh degradation, not an offline state, unless `navigator.onLine === false`.
- **Exact trust-store call:** Both triggers call `recordFlightOnlineFailure(flightId, "error", message, { source: "refresh", snapshotIdAtFailure: previousSnapshotId, isTimeout })` in `src/lib/briefing-trust.ts`, activating `TrustBannerMode` `"refresh_failed"` (`isTimeout: true` on the 2-minute poll cap and `isTimeout: false` on job `failed`). Cached `GREEN` ratings stay degraded to `PURPLE · stale` until a newer snapshot arrives.
- **No-snapshot failures:** When a failure occurs on a flight without a snapshot (`latest_snapshot: null`), there is no `GREEN` rating to degrade, yet the failure banner still renders without showing any rating.

### SSE Seams

- **Deferred transport, fixed seams:** SSE stays deferred until polling is proven, and the polling contract preserves the protocol seams needed to add it without breaking clients. The per-flight `If-None-Match` sequence becomes the SSE `Last-Event-ID`, the server sends a 15 s heartbeat, and the gateway serves HTTP/2 with stream compression disabled on the event stream.
- **Backend notification path:** Backend PostgreSQL `LISTEN`/`NOTIFY` requires a direct database connection rather than a transaction-mode pooler.
- **Session expiry over SSE:** When the server closes the event stream on session expiry or returns HTTP `401`, the client transitions to `AuthStatus` `"session-expired"` in `src/lib/auth.tsx` and `TrustBannerMode` `"session_expired"` in `src/lib/briefing-trust.ts`, keeping visible briefing data readable until the pilot signs in again.

### Required Frontend Tests

Before enabling asynchronous briefing execution, the frontend test suite must cover:

- **No-`GREEN` property test:** A property test verifying that no `checking`, `queued`, `running`, `failed`, `"result unknown"` or no-snapshot state ever renders `GREEN`.
- **Polling schedule and cap:** Polling back-off (`1 to 2 s` to `5 s`) and the 2-minute non-terminal cap (`"result unknown"` resuming on window focus or manual poll) verified with fake timers.
- **Mark-briefed guard:** HTTP `409` handling when attempting to mark a flight briefed while no snapshot exists.
- **Mixed rollout compatibility:** Accepting both HTTP `202` and `200` responses during rolling backend upgrades.
- **Conditional status polling:** `ETag` and `304 Not Modified` handling, plus stopping polls immediately on HTTP `404`.

### Release Scope Split

- **Minimum for the first async release:** Nullable `latest_snapshot` with `briefing_job` read-model handling, neutral `checking` view, terminal `"could not check, try again"` view when a no-snapshot job fails, `202`/`200` rollout tolerance, `409` mark-briefed handling, conditional `ETag`/`304` polling with `1 to 2 s` to `5 s` back-off, non-terminal 2-minute `"result unknown"` cap with resume on focus or manual poll, stopping on `404`, failed-refresh degradation via `recordFlightOnlineFailure` (`isTimeout: true` on cap, `isTimeout: false` on `failed`) and the required test matrix above.
- **Comes with the second source:** Per-source progress rendering from rating-free partial status items and optional SSE streaming over the reserved `Last-Event-ID`, heartbeat and session-expiry seams.

## Alternatives

- **Keep synchronous create and refresh with longer timeouts:** avoids status endpoints and client polling, and is the close second, but leaves connections open across proxies, risks gateway timeouts on multi-source fetches and widens the unknown-result window on mobile drops.
- **Start with SSE immediately:** avoids polling requests, but ties rollout to gateway HTTP/2 buffering, proxy timeout tuning and reconnect testing before the asynchronous job model is validated.
- **WebSockets:** adds a stateful bidirectional protocol where server-to-client progress updates only need unidirectional HTTP delivery.

## Consequences

- Clients tolerate mixed backend pods during deployment by accepting both `200` and `202` from `POST /api/flights`.
- Failed jobs and poll-cap expiry reuse the existing external trust store (`src/lib/briefing-trust.ts`), so cached `GREEN` ratings still degrade to `PURPLE · stale` until a newer snapshot arrives while worse ratings (`AMBER`, `RED`, `PURPLE`, `UNKNOWN`) stand with their stale indicator.
- A 2-minute poll cap leaves the UI responsive without stranding jobs that complete within the backend's 6-minute `max_age`.
- Adding SSE later reuses the monotonic sequence ID, heartbeat and session-expiry boundary (`AuthStatus` `"session-expired"` and `TrustBannerMode` `"session_expired"`) without changing snapshot semantics.

## More Information

- Frontend ADR `docs/adr/0004-client-side-staleness-only-boundary.md` defines the staleness and failed-refresh degradation trust boundary.
- Backend ADR `flight-briefing-backend/docs/adr/0009-asynchronous-briefing-execution.md` defines the matching job model, fencing and status endpoint, resting on `flight-briefing-backend/docs/adr/0005-immutable-briefing-snapshots-and-cited-seeds.md` (immutable snapshots and cited seeds) and `flight-briefing-backend/docs/adr/0007-on-demand-weather-fetching-with-in-memory-cache.md` (on-demand weather fetching and per-station cache).
- `docs/architecture.md` describes the current synchronous timeouts and planned transition.
