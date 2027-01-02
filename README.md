# Flight Briefing Frontend

[![License](https://img.shields.io/github/license/muhlba91/flight-briefing-frontend?style=for-the-badge)](LICENSE.md)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/muhlba91/flight-briefing-frontend/badge?style=for-the-badge)](https://scorecard.dev/viewer/?uri=github.com/muhlba91/flight-briefing-frontend)

This repository is for the web frontend of a briefing assistant for VFR (visual flight rules) flights. The backend lives in [flight-briefing-backend](https://github.com/muhlba91/flight-briefing-backend).

> [!IMPORTANT]
> Advisory only. Does not replace the official, legally required briefing. Never a go/no-go decision; the pilot-in-command is responsible.

> [!WARNING]
> This project is AI-generated: AI coding assistants write the code and documentation. Automated checks and AI reviewers examine the changes. The maintainer checks them selectively but **does not review every line or file**, and automated dependency updates are not reviewed. Do not assume a human has verified any particular part.

---

## Status

The app implements the authenticated platform under a strict Content Security Policy: OIDC sessions, settings, pilot and personal minima profiles, aircraft types and registrations with Pilot's Operating Handbook (POH) revision confirmation and YAML/JSON imports, reference aerodrome browsing, single-aerodrome quick checks, the import of SkyDemon routes, briefing views of quick checks and route flights with runway wind, ceiling, daylight, verbatim source inspection and briefing marks, editable flight names, descriptions, departure times, aircraft, alternates and cruise settings, and an activity list of recent weather checks. A route is rated at its aerodromes only, not along the way. Each briefing ends with the data sources it used, and an About page with a privacy section is readable without signing in. Fuel calculations, weight and balance, airspace overlays and NOTAM summaries are planned.

---

## Intended Use

Flight Briefing is intended for personal, non-commercial use; this does not change or restrict the AGPL-3.0 license.

## Data Sources

The project is not affiliated with or endorsed by these providers. The frontend gets all data through the backend and fetches nothing from these providers itself.

| Data                          | Source                                                                                                                                                                                 | Terms                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| METAR and TAF                 | [NOAA Aviation Weather Center](https://aviationweather.gov/)                                                                                                                           | [disclaimer](https://www.weather.gov/disclaimer), [API rules](https://aviationweather.gov/data/api/) |
| Aerodromes, runways, stations | a file prepared by the operator and not part of the repository; for Austria compiled from the [electronic Aeronautical Information Publication (eAIP)](https://eaip.austrocontrol.at/) | on the same page; commercial use needs prior written consent                                         |
| Legal limits                  | [Standardised European Rules of the Air (SERA), Regulation (EU) No 923/2012](https://eur-lex.europa.eu/eli/reg_impl/2012/923/oj), and the eAIP, ENR 1.2                                | on the same pages                                                                                    |
| Public holidays               | [rickar/cal](https://github.com/rickar/cal), a library which the backend uses                                                                                                          | BSD-3-Clause                                                                                         |

## Route Import

Route flights use files exported from [SkyDemon](https://www.skydemon.aero/) and uploaded by the user: the `.gpx` file gives the route, and the optional `.flightplan` file pre-fills aircraft, departure time and alternate. The app does not connect to SkyDemon or fetch anything from it. SkyDemon's [subscription terms](https://www.skydemon.aero/Store/subscriptionterms_1.htm) apply to the exported files.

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
