# 14. A Listed Failed Refresh Keeps a Green

Accepted, 2026-12-28

## Context

[ADR 13](0013-a-confirmed-failed-refresh-keeps-a-green.md) ends a `GREEN` after a failed refresh which only the activity list has reported, until the flight is read. A refresh started elsewhere then makes the rating stale for no reason in the data.

## Decision

A failed refresh of the shown briefing which the activity list reports counts as confirmed, with the finish time and error code of the listed run. It does not count when a briefing may have been made since: the list holds a later success, or no longer holds the run which was followed. A read of the flight follows, and a failed read ends the `GREEN`.

This record supersedes only that point of ADR 13. Everything else in it stays valid.

## Alternatives

- **Stale until the flight is read (close second):** simpler, but the `GREEN` flickers to stale although the server reports the same failure a moment later.

## Consequences

- The time and cause in the note come from the list until the flight is read.
