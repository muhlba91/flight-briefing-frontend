# Flight Briefing Frontend (Read Me First)

The web frontend of a briefing assistant for VFR (visual flight rules) flights. The repository is public. The authenticated platform, settings, profiles, aircraft management, reference aerodrome browsing, single-aerodrome quick checks, the import of SkyDemon routes, briefing views of quick checks and route flights, changes of flight names, descriptions, departure times, aircraft, alternates and cruise settings, the activity list, the data sources of each briefing and an About page with a privacy section are implemented; fuel, weight and balance, airspace overlays and NOTAM summaries are planned.

## Layout

- `README.md`: purpose, status and the advisory notice
- `CONTRIBUTING.md`: CLA, checks and commit style
- `llms.txt`: machine-readable index
- `docs/`: documentation, indexed in `docs/README.md`
- `src/`: the app; `components/ui` holds shadcn components, `api/` is generated
- `api/openapi.yaml`: copy of the backend contract, refreshed with `make api`
- `csp.ts`: the Content Security Policy; `e2e/`: Playwright tests
- `Containerfile`, `Caddyfile`: the image that serves the built app
- `Makefile`, `mise.toml`: check targets and pinned tools
- `.github/workflows/`: checks, security scans and release-please
- `work/`: gitignored temporary working data, never committed, reviewed or linted

## Safety Rules

- Advisory only: never make or suggest a go/no-go decision.
- Official briefing sources remain mandatory, and the output says so.
- Unknown is never green: missing, stale, unparseable or conflicting data can only make a result worse.
- Ratings and calculations come from the backend; the frontend displays them and never computes or upgrades them; it only degrades `GREEN` to "was GREEN".
- A `GREEN` is degraded past `stale_at` unless the briefing was checked in time, which keeps the color with the expired mark (`docs/adr/0015-expired-and-past-briefings-are-marked.md`), when no end of the `GREEN` is known, after a failed read, after a failed run which the server reports neither in `refresh_failure` nor, as a refresh, in the activity list, for a run which the server has not confirmed for 2 minutes or which should have ended, when another briefing than the reported one is shown, when the personal minima, the aircraft data, the reference data or the cruise settings changed after the briefing, after a save of personal minima or aircraft data until the flight is read again, after an unanswered change of the departure time, aircraft, alternate or cruise settings until the flight is read again, with a skewed device clock and with an expired session. A briefing from before such a change is removed, not degraded (`docs/adr/0012-a-changed-flight-drops-its-earlier-briefing.md`). A failed refresh reported in either ends no `GREEN` and is only noted (`docs/adr/0013-a-confirmed-failed-refresh-keeps-a-green.md`, `docs/adr/0014-a-listed-failed-refresh-keeps-a-green.md`).
- An expired rating of any color is marked as expired until the end of the departure window.
- Expiry is judged by the latest known time, so that no wrong device clock keeps a `GREEN` valid longer.
- Nothing of a user outlives a switch to another one: data, drafts, dialogs, chosen files and running checks.
- Show the source, timestamp and age of the data behind every flag, and the original text next to any summary.
- List everything that could not be checked.

## Boundaries

- Never commit secrets, personal data, real pilot or aircraft data, or copyrighted or access-restricted aeronautical content; use invented test data.

## Working Rules

- Write in the owner's style: use the `style-write` skill, from the style guide, before creating a file or text.
- Work on a branch; `main` takes changes through pull requests, an agent merges only with the owner's approval; only automated dependency updates merge by themselves.
- `make check` passes before a change is done.
- The policy allows no `unsafe-inline` or `unsafe-eval`: add no library that injects styles or evaluates code, and no override CSS.
- Never edit `src/api` by hand.
- A new dependency needs the owner's approval.
- Add a decision record to `docs/adr/` in the same pull request when a choice is costly to reverse and had real alternatives; most changes need none. Follow the format of the existing records.
- Never rewrite a merged decision record: add a new one and mark the old one as superseded.
- Commit and push only when asked. Commits follow `CONTRIBUTING.md` and carry no attribution.
