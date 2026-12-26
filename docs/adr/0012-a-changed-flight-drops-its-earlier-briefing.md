# 12. A Changed Flight Drops Its Earlier Briefing

Accepted, 2026-12-26

## Context

A new departure time, aircraft or alternate is checked by a new run. The briefing from before rates other values, so its `AMBER` and `RED` are as wrong as its `GREEN`. [ADR 8](0008-refresh-request-which-fails-keeps-the-rating.md) keeps a rating through a failed refresh request, and the cache of the app holds it offline.

## Decision

The app does not keep the earlier briefing as stale, it drops it, also offline. The backend hides the earlier snapshots from the moment of the change. Every answer about a flight carries a `version_floor`, which rises with a change that hides a briefing and never falls:

- The app keeps the highest `version_floor` of every answer about a flight, also of an outdated one and of a listed run.
- Flight data with a lower value loses its rating, findings, mark and changes since the mark. Pages and lists read every flight through this.
- A higher value in the activity list takes the listed run in at once, and the flight and list are read again.
- A save of these values which got no answer drops nothing: the change may not have arrived. No `GREEN` is shown until a read which started after it has succeeded.

This record changes only the following points of earlier records:

- **[ADR 4](0004-client-side-staleness-only-boundary.md):** the app also removes ratings, of any color, when the flight changed after them. It still never computes or upgrades one.
- **[ADR 6](0006-briefing-job-cancellation-activity-and-offline-cache.md):** canceling the run of a change leaves no prior snapshot visible, and the planned offline cache does not show a briefing from before a change.
- **ADR 8:** `GREEN` also depends on whether a change of the flight got no answer.

## Alternatives

- **Show it as stale (close second):** keeps something to read offline, but shows ratings of another departure time or aircraft.
- **Infer the change from the run:** a trigger `edit` or an answer without a briefing tells of most changes, but not of one seen after a retry or after the new briefing.
- **Remove it from the cache only:** a canceled read restores the data from before it, and a late answer writes it again.

## Consequences

- Until the new run succeeds there is no briefing for the flight, also when it fails or is canceled.
- Setting the old values again does not bring the old briefing back.

## More Information

- Backend ADR 16: `flight-briefing-backend/docs/adr/0016-a-changed-flight-hides-its-earlier-briefings.md`
