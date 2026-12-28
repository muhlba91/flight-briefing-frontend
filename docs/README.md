# Documentation

- `architecture.md`: how the app is built and why
- `development.md`: run, test and release
- `maintenance.md`: manual upkeep files, contracts, CSP and token contrast rules
- `adr/`: architecture decision records, one file per decision
  - `adr/0001-react-single-page-app.md`: React 19 SPA with Vite and TanStack Router
  - `adr/0002-strict-csp-without-nonces.md`: static Content Security Policy without nonces or unsafe directives
  - `adr/0003-shadcn-ui-on-base-ui.md`: shadcn/ui on Base UI with Tailwind CSS v4 tokens
  - `adr/0004-client-side-staleness-only-boundary.md`: client-side staleness-only degradation boundary
  - `adr/0005-asynchronous-briefing-polling-and-sse.md`: asynchronous briefing polling contract and SSE seams
  - `adr/0006-briefing-job-cancellation-activity-and-offline-cache.md`: briefing job cancellation, activity view and the planned IndexedDB offline cache
  - `adr/0007-one-request-timeout-and-server-reported-refresh-failure.md`: changes to 4, 5 and 6 for the timeout, refresh failures and list polling
  - `adr/0008-refresh-request-which-fails-keeps-the-rating.md`: changes to 4, 6 and 7, a failed refresh request keeps the rating
  - `adr/0009-changed-profiles-end-a-green.md`: adds to 4 and 8, changed personal minima or aircraft data end a `GREEN`
  - `adr/0010-error-codes-explain-a-refused-request.md`: changes to 8, the `code` of an answer tells a full queue from a gateway
  - `adr/0011-a-slow-run-is-not-a-failed-run.md`: changes to 5, 7 and 8, a run is doubted when it is not confirmed or past its end
  - `adr/0012-a-changed-flight-drops-its-earlier-briefing.md`: changes to 4, 6 and 8, a new ETD, aircraft or alternate drops the earlier briefing, also offline
  - `adr/0013-a-confirmed-failed-refresh-keeps-a-green.md`: changes to 7 and 8, a failed refresh which the server confirms keeps a `GREEN`
  - `adr/0014-a-listed-failed-refresh-keeps-a-green.md`: changes to 13, a failed refresh reported by the activity list counts as confirmed
