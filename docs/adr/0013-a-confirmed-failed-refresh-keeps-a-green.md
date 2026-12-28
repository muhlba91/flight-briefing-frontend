# 13. A Confirmed Failed Refresh Keeps a Green

Accepted, 2026-12-28

## Context

[ADR 7](0007-one-request-timeout-and-server-reported-refresh-failure.md) ends a `GREEN` after a refresh which the server reports as failed. A weather outage then removes a rating which is as valid as before the refresh. The backend now keeps the briefing through an outage and reports the failed run in `refresh_failure`.

## Decision

A failed refresh which the server confirms in `refresh_failure` ends no `GREEN`, whatever its reason. The `GREEN` still ends at its normal stale time, and the app says that the refresh failed, when, and how old the reports are.

The failure drives only this note. It is not merged with the other failures, so that each of them still ends a `GREEN` by itself: a run which is silent or past its end, a failed read of the flight or the list, an expired session, a device clock behind the server, changed profiles and a newer briefing than the shown one. A failed run without `refresh_failure`, as one which only the activity list has reported, ends it too, until the flight is read.

This record supersedes only the following points. Everything else in ADR 7 and [ADR 8](0008-refresh-request-which-fails-keeps-the-rating.md) stays valid.

- **ADR 7:** a failed or expired refresh no longer degrades `GREEN` through `refresh_failed`.
- **ADR 8:** a queued run which is followed and fails degrades nothing once the server confirms the failure.

## Alternatives

- **End the `GREEN` after every failed refresh (close second):** more cautious, but an outage then removes a rating which nothing in the data contradicts.
- **Keep it only after `weather_unavailable`:** other failures say nothing about the weather either, and the app would decide what an error code means for a rating.
- **A condition on the merged failure state:** less code, but a failed read is reported as a failed refresh when both occur, so the `GREEN` would stay after it.

## Consequences

- A `GREEN` can stay although a newer report exists which the server could not fetch. The note names the age of the reports and the official briefing.
- Of a failed run which the activity list reports first, the `GREEN` is stale until the flight is read.

## More Information

- Backend ADR 20: `flight-briefing-backend/docs/adr/0020-a-failed-refresh-keeps-a-green.md`
