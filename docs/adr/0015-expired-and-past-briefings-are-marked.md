# 15. Expired and Past Briefings Are Marked

Accepted, 2027-01-02

## Context

An expired `GREEN` turned into `PURPLE · stale`, also when the pilot had checked shortly before departure, and an expired `AMBER` or `RED` only had a small "stale" tag. A finished flight kept the look of a current one. The API now reports for a briefing whether it was checked in time (`checked_in_time`: the last refresh was within 2 h before departure) and for a listed flight the earliest end of its weather data (`earliest_stale_at`).

## Decision

- **Expired:** once the end of a rating has passed, its pill gets stripes and a dashed border in the rating color, for every color and on an aerodrome or flight rated `UNKNOWN` over an expired check. The flight page says since when and what to do, Home says "Expired 1020Z", or "Refresh needed" when the flight was not checked in time.
- **Checked in time:** an expired `GREEN` keeps its color with that mark.
- **Was `GREEN`:** an expired `GREEN` which was not checked in time, and any `GREEN` which stops being trustworthy before its end, reads "was GREEN", gray and without fill. It replaces `PURPLE · stale`.
- **Window passed:** from the departure time plus the end of the window (of the flight, else the default of the user, else 60 min), the flight page shows no mark, and a past flight on Home shows gray text without a pill.

This record replaces only the following points. Everything else in [ADR 4](0004-client-side-staleness-only-boundary.md), [ADR 7](0007-one-request-timeout-and-server-reported-refresh-failure.md), [ADR 8](0008-refresh-request-which-fails-keeps-the-rating.md), [ADR 9](0009-changed-profiles-end-a-green.md) and [ADR 11](0011-a-slow-run-is-not-a-failed-run.md) stays valid.

- **ADR 4:** an expired `GREEN` does not always degrade: checked in time, it keeps its color with the expired mark. Every other degraded `GREEN` reads "was GREEN" instead of `PURPLE · stale`.
- **ADR 7, ADR 8, ADR 9 and ADR 11:** where a `GREEN` "is stale", it reads "was GREEN"; other ratings under the same cause get the mark.

## Alternatives

- **Every expired `GREEN` loses its color (close second):** one rule, but a pilot who checked in time loses the result of that check on the way to the aircraft.
- **Only a text next to an unchanged pill:** easy to miss, above all on Home.

## Consequences

- A `GREEN` pill may stand for data past its end. The mark, not the color, says so.
- The mark depends on the window of the user, which the app reads with the session.
