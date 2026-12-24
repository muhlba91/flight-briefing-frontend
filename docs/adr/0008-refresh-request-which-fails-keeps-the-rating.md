# 8. A Refresh Request Which Fails Keeps the Rating

Accepted, 2026-12-24

## Context

[ADR 7](0007-one-request-timeout-and-server-reported-refresh-failure.md) has the backend run a refresh after it has answered, and report a failed run itself. A request to refresh which does not get through says nothing about the weather, like a 429 cooldown and a request aborted offline, which never degraded `GREEN`.

## Decision

A request to refresh which does not get through never changes a rating. `GREEN` depends only on what the server reports, the age of the data, whether another briefing than the reported one is shown, the 2-minute limit of a known run, failed reads, the device clock and an expired session.

- **Nothing was started:** after a 503, 401, 429, 404 or an offline abort the app says why. After a 429 and a 404 it also reads the flight and the list again. An expired session degrades `GREEN` as after any 401.
- **A run may have started:** after any other failure the app says so and reads the flight and the list again. A queued run is followed, `refresh_failed` degrades, and a failed read degrades until a read succeeds. This read counts as failed also when it is aborted offline, as does the read after a 429 and a 404.

This record replaces only the following points. Everything else in [ADR 4](0004-client-side-staleness-only-boundary.md), [ADR 5](0005-asynchronous-briefing-polling-and-sse.md), [ADR 6](0006-briefing-job-cancellation-activity-and-offline-cache.md) and ADR 7 stays valid.

- **ADR 4:** a failed refresh request neither degrades `GREEN` nor has to be cleared.
- **ADR 6:** the activity list offers `Retry` only on the newest run of a flight.
- **ADR 7:** the trust store keeps no failed refresh request.

## Alternatives

- **Degrade after every failed request:** more cautious, but marks a fresh briefing as stale although nothing in its data says so, and needs a guess which briefing failed.
- **Degrade only when a run may have started (close second):** the same guess, for the cases where the read which follows answers the question.
- **`Retry` on every ended run, as ADR 6 has it:** a later run already replaced the older one, so a retry from its row would not repeat what the row shows.

## Consequences

- `GREEN` can stay after a rejected refresh, and the message says that the refresh did not start.
- A request which reaches the server after the read which follows is seen with the next read.
- The app keeps less state, and a reload changes nothing about a rejected request.
