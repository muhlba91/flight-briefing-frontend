# Flight Briefing Frontend

[![License](https://img.shields.io/github/license/muhlba91/flight-briefing-frontend?style=for-the-badge)](LICENSE.md)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/muhlba91/flight-briefing-frontend/badge?style=for-the-badge)](https://scorecard.dev/viewer/?uri=github.com/muhlba91/flight-briefing-frontend)

This repository is for the web frontend of a briefing assistant for VFR (visual flight rules) flights. The backend lives in [flight-briefing-backend](https://github.com/muhlba91/flight-briefing-backend).

> [!IMPORTANT]
> The tool is advisory only and never makes a go/no-go decision; that decision is always the pilot's.
> Official briefing sources (aeronautical information and meteorological services) remain mandatory.

> [!WARNING]
> This project is AI-generated: AI coding assistants write the code and documentation. Automated checks and AI reviewers examine the changes. The maintainer checks them selectively but **does not review every line or file**, and automated dependency updates are not reviewed. Do not assume a human has verified any particular part.

---

## Status

The app implements the authenticated platform under a strict Content Security Policy: OIDC sessions, settings, pilot and personal minima profiles, aircraft types and registrations with Pilot's Operating Handbook (POH) revision confirmation and YAML/JSON imports, reference aerodrome browsing, single-aerodrome quick checks, the import of SkyDemon routes, briefing views of quick checks and route flights with runway wind, ceiling, daylight, verbatim source inspection and briefing marks, editable flight names, descriptions, departure times, aircraft and alternates, and an activity list of recent weather checks. A route is rated at its aerodromes only, not along the way. Fuel calculations, weight and balance, airspace overlays and NOTAM summaries are planned.

---

## Requirements

- [mise](https://mise.jdx.dev)

## Continuous Integration and Automations

- GitHub Actions: lints commits, code, Markdown, workflows and the Containerfile, tests and builds the app and the container image, scans for secrets, licenses, dependencies and security issues, and prepares releases
- Renovate Bot: updates dependencies, tools, hooks and actions

## Development

Tool versions (Node.js, Yarn, Python, pre-commit, actionlint, gitleaks, hadolint, rumdl, ShellCheck, Trivy) are managed with mise: run `mise trust` and `mise install` once, then use `make install`, `yarn dev` and `make check`. See `docs/development.md`.

---

## Contributing

See `CONTRIBUTING.md`.

## License

The project is licensed under AGPL-3.0, see `LICENSE.md`.
