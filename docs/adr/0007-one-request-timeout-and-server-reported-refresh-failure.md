# 7. One Request Timeout and Server-Reported Refresh Failure

Accepted, 2026-12-23

## Context

[ADR 4](0004-client-side-staleness-only-boundary.md) sets the request timeouts for a server that fetches weather while the client waits. [ADR 5](0005-asynchronous-briefing-polling-and-sse.md) and [ADR 6](0006-briefing-job-cancellation-activity-and-offline-cache.md) decide the asynchronous flow. The backend now answers create and refresh before it fetches weather, and reports failed refreshes itself.

## Decision

This record replaces only the following points. Everything else in ADR 4, ADR 5 and ADR 6 stays valid.

- **One timeout:** every request has a 30-second timeout. Create and refresh no longer have a 65-second timeout or a notice after 10 seconds.
- **202 only:** the app does not accept 200 from create and refresh.
- **Failures come from the server where it knows them:** a failed or expired refresh degrades `GREEN` through `refresh_failed`, so it outlasts a reload. The trust store keeps only what the server cannot know: a failed refresh request.
- **Newest answer wins:** the app keeps the answer with the highest `briefing_sequence` per flight. While another briefing than the reported one is shown, `GREEN` is stale.
- **The list polls per flight:** each listed flight with an active run polls its status, shared with the flight page, instead of the whole list.
- **A canceled run is labeled in the list only when the flight has no briefing.** After a canceled refresh, the previous briefing still counts.
- **The 2-minute limit is derived from the run, not kept in the trust store.** Unlike in ADR 5, it also counts while offline: a run older than that without a known end degrades `GREEN` until the run ends, so a cancel ends it. Being offline alone still keeps `GREEN`.
- **A device clock behind the server's counts as skewed:** beyond the tolerance `GREEN` is stale, and expiry times are compared with the later of the two clocks.
- **A 401 pauses all runs.** They continue once the session is confirmed again, which the app checks on window focus.

## Alternatives

- **Keep 65 seconds for create and refresh:** no request waits for weather anymore, so a longer wait would only delay the error.
- **Keep all failures in the trust store (close second):** needs no server field, but a reload would show `GREEN` again.
- **Poll the whole list:** one request for all flights, but a second poller beside the one of the flight page, whose answers can disagree.
- **Label every canceled refresh:** suggests a problem with a briefing that is still valid.

## Consequences

- Page and list use the same state per flight and degrade `GREEN` together.
- After a reload the app no longer knows of a refresh rejected with 503; the normal staleness rules still apply.
- Several active runs in the list cause one status request each per interval.

## More Information

- Backend ADR 11: `flight-briefing-backend/docs/adr/0011-refresh-only-deduplication-and-server-side-refresh-failure.md`
