# Flight Briefing Frontend

[![License](https://img.shields.io/github/license/muhlba91/flight-briefing-frontend?style=for-the-badge)](LICENSE.md)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/muhlba91/flight-briefing-frontend/badge?style=for-the-badge)](https://scorecard.dev/viewer/?uri=github.com/muhlba91/flight-briefing-frontend)

This repository is for the web frontend of a briefing assistant for VFR (visual flight rules) flights. The backend lives in [flight-briefing-backend](https://github.com/muhlba91/flight-briefing-backend).

> [!IMPORTANT]
> The tool is advisory only and never makes a go/no-go decision; that decision is always the pilot's.
> Official briefing sources (aeronautical information and meteorological services) remain mandatory.

> [!WARNING]
> This project is fully AI-generated: code and documentation are written by AI coding assistants. The maintainer reviews all changes except automated dependency updates.

---

## Status

The app is a skeleton without briefing features: a component page, a map, a form that saves on the device, and the backend health check. It is a React and TypeScript single-page app, installable and usable offline, under a strict Content Security Policy. There is no login and no deployment yet. See `docs/architecture.md`.

---

## Requirements

- [mise](https://mise.jdx.dev)

## Continuous Integration and Automations

- GitHub Actions: lints commits, code, Markdown, workflows and the Containerfile, tests and builds the app and the container image, scans for secrets, licenses, dependencies and security issues, and prepares releases
- Renovate Bot: updates dependencies, tools, hooks and actions

## Development

Tool versions (Node.js, Yarn, Python, pre-commit, actionlint, ShellCheck, gitleaks, hadolint, rumdl, Trivy) are managed with mise: run `mise trust` and `mise install` once, then use `make install`, `yarn dev` and `make check`. See `docs/development.md`.

---

## Contributing

See `CONTRIBUTING.md`.

## License

The project is licensed under AGPL-3.0, see `LICENSE.md`.
