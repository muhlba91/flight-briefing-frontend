# 10. Error Codes Explain a Refused Request

Accepted, 2026-12-24

## Context

[ADR 8](0008-refresh-request-which-fails-keeps-the-rating.md) takes every 503 as a full queue which started nothing. A gateway in front of the backend can answer 503 too, and one 409 stood for both a duplicate and an outdated revision. The backend now names the reason in the `code` of the answer.

## Decision

Where one status has several causes, the app explains a refused request by its `code`. This changes ADR 8 in one point: only a 503 with the code `briefing_queue_full` means that nothing was started. After any other 503 a run may have started, so the flight and the list are read again.

A save of profiles, settings or the theme, an import and a delete which got no answer or a 502 or 504 of a gateway have an unknown result. The message says so and what to do.

## Alternatives

- **Status and header (close second):** needs no change of the contract, but a gateway can send 503 with `Retry-After` as well.
- **Text of the message:** breaks when the wording changes.

## Consequences

- A new reason needs a new code in the contract before the app can explain it.
