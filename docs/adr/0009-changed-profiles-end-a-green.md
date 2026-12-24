# 9. Changed Profiles End a GREEN

Accepted, 2026-12-24

## Context

A briefing is rated against the personal minima and the aircraft data of its time. The backend lists what differs since then in `changed_profiles` of a flight, without a new `briefing_sequence`. A `GREEN` rated against other values says nothing about the present ones.

## Decision

While `changed_profiles` is not empty, every `GREEN` of the flight is shown as `PURPLE · stale`; worse ratings stay. This adds a cause to those of [ADR 4](0004-client-side-staleness-only-boundary.md) and [ADR 8](0008-refresh-request-which-fails-keeps-the-rating.md), which stay valid. It is not a failure: no failure banner is shown and none is recorded.

- **Order of reads:** of two answers with the same `briefing_sequence`, the one whose request started later counts. The cached list and detail of the flight are changed to match it, without another read.
- **After a save:** after a save of minima, an aircraft type or registration, or an import, also a failed one which may have reached the server, every `GREEN` is stale until its flight has been read by a request which started after the save. The list and all cached flights are read again, and a failed read counts as any failed read. A save which was not sent because the app was offline changes nothing.

## Alternatives

- **Read again only, without degrading meanwhile (close second):** fewer changes of the chips, but a cached `GREEN` stays after a save while the read is pending or cannot be made.
- **Comparing revisions in the app:** shows the change without a read, but repeats a rule of the backend and misses changes made on another device.
- **Order of arrival:** no bookkeeping, but a slow answer from before a save brings the `GREEN` back.

## Consequences

- After any save of minima or aircraft data, unaffected flights are briefly stale too, and offline until they are read again.
- A change made on another device is seen with the next read.
- A save which reaches the server after the reads that follow it is seen with the next read.
