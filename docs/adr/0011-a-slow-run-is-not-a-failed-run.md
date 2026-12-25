# 11. A Slow Run Is Not a Failed Run

Accepted, 2026-12-25

## Context

[ADR 5](0005-asynchronous-briefing-polling-and-sse.md), [ADR 7](0007-one-request-timeout-and-server-reported-refresh-failure.md) and [ADR 8](0008-refresh-request-which-fails-keeps-the-rating.md) end a run after 2 minutes without a final state: polling stops, the result is unknown and `GREEN` is stale. A run often lasts longer because it waits in the queue, which more stations and the planned routes make more likely.

## Decision

A run is doubted only when the server does not confirm it or when it should have ended. Three times apply:

- **Slow:** 1 minute after `enqueued_at`, on the server's clock, the flight page says that the run takes longer and links to the activity list. No rating changes.
- **Silent:** after 2 minutes without an answer which reports the run as active, measured with `performance.now()`, the result is unknown and `GREEN` is stale. Polling goes on, and the next such answer before `expires_at` ends this. From `expires_at` on no answer ends a doubt, which then counts as overdue.
- **Overdue:** 30 s after `expires_at`, offline at `expires_at`, the result is unknown and `GREEN` stays stale until the run ends. The server's clock and the elapsed time count, whichever passes first. Polling stops 30 s after `expires_at`, so a device which is online again before that learns how the run ended.

A status (200 or 304), the flight, the flight list and the activity list count as answers. Data from the cache and the answer to a save do not, nor does an answer to a read which arrives later than the request timeout, by the device clock or by `performance.now()`. When the silent or the overdue time passes, `GREEN` is stale and the app asks once before it says that the result is unknown. A request which was sent before that time passed does not count as that question. A silent run whose requests have just been failing is called unknown at once, as is any run which nobody can ask about: offline, after a 401 or after a 404 of the status.

This record replaces only the following points. Everything else in ADR 5, ADR 7 and ADR 8 stays valid.

- **ADR 5:** polling has no cap of 2 minutes, and no failure is recorded for one.
- **ADR 7:** "The 2-minute limit is derived from the run, not kept in the trust store" and "a run older than that without a known end degrades `GREEN` until the run ends" give way to the silent and overdue times. Both are still derived from the run, a cancel still ends them and being offline alone still keeps `GREEN`.
- **ADR 8:** in the list of what `GREEN` depends on, "the 2-minute limit of a known run" is the silence and the end of a known run.

## Alternatives

- **A longer limit (close second):** one number to change, but every value is too short for a long queue or too long for a server which is gone.
- **Ask until the run ends, without limits:** `GREEN` would stay while nobody confirms the run, and a run which the server never ends would be polled for good.
- **The age of the run instead of the last answer:** marks a confirmed run as unknown.

## Consequences

- A confirmed run keeps the normal end of its `GREEN`, and the new briefing appears by itself.
- A run is polled for up to its `expires_at` and 30 s, which is longer than before.
- A device which slept without `performance.now()` advancing notices the silence late; the end of the run holds, as it is on the server's clock.
