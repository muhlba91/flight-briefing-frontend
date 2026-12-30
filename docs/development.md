# Development

## Setting Up

[mise](https://mise.jdx.dev) installs the tools, [pre-commit](https://pre-commit.com) runs the hooks.

```bash
# install the pinned tools
mise trust
mise install
# install the dependencies
make install
# install the browser of the Playwright tests
yarn playwright install chromium
# install the commit hooks
pre-commit install
```

## Running the App

```bash
# development server on http://localhost:5173, without the Content Security Policy
yarn dev
# production build on http://localhost:4173, with the policy and the service worker
make build
yarn preview
```

Both servers forward `/api` (including `/api/auth/*`) to a backend on `http://localhost:8080`. With a running backend and no active session (HTTP 401), the app displays `/login`; if the backend is unreachable, it shows a retry view.

To run the full stack locally, start PostgreSQL and Dex in `../flight-briefing-backend`, apply migrations and load a reference seed before starting `serve` on `http://localhost:8080` with `OIDC_REDIRECT_URL="http://localhost:5173/api/auth/callback"` (see `../flight-briefing-backend/docs/development.md`), then start `yarn dev` on `http://localhost:5173`:

```bash
cd ../flight-briefing-backend
# apply embedded SQL migrations
DB_OWNER_URL="postgres://flight_briefing_owner@127.0.0.1:5432/flight_briefing?sslmode=disable" \
  go run ./cmd/flight-briefing-backend migrate
# load the synthetic reference seed fixture before starting serve and signing in (or point --file at a local seed YAML file)
DB_OWNER_URL="postgres://flight_briefing_owner@127.0.0.1:5432/flight_briefing?sslmode=disable" \
  go run ./cmd/flight-briefing-backend seed --file deploy/dev/seed-fixture.yaml
```

Once the backend and `yarn dev` are running, verify the real OIDC sign-in flow against Dex in a separate shell:

```bash
# run the local OIDC login flow against http://localhost:5173, backend and Dex
make e2e-login
# or override target URL and local Dex test credentials (see e2e/login.local.spec.ts for defaults)
BASE_URL=http://localhost:5173 LOCAL_LOGIN_EMAIL=pilot@example.test LOCAL_LOGIN_PASSWORD=<password> make e2e-login
```

`make e2e` and `yarn test:e2e` ignore `e2e/*.local.spec.ts` and stub `/api/*` responses so CI runs without a backend or Dex instance.

To try the app on a phone in the same network, run `yarn dev --host` and open the printed network address. Plain HTTP on such an address is no secure context, so there is no service worker, installation or offline use there.

## Container

[Podman](https://podman.io) builds and runs the image; it is not installed by mise.

```bash
# build the image
make image
# scan the built image for critical vulnerabilities
make image-scan
# serve it on http://localhost:8081
podman run --rm --publish 127.0.0.1:8081:8080 --read-only --cap-drop all --cap-add NET_BIND_SERVICE --tmpfs /data --tmpfs /config flight-briefing-frontend:local
# in a second shell: the app, CSP, offline and server tests against the container
BASE_URL=http://localhost:8081 yarn test:e2e
```

`architecture.md` explains why the container needs `NET_BIND_SERVICE`.

## Running the Checks

```bash
# linters, types, tests, contract, build, sizes, app, CSP and offline tests, scans
make check
# every hook on every file
pre-commit run --all-files
```

`make check` excludes the image build, the container tests and `make e2e-login`: run `make image`, then the tests with `BASE_URL` as under [Container](#container), and run `make e2e-login` against the local full stack as under [Running the App](#running-the-app).

`make help` lists the single targets.

## Updating the API Contract

```bash
# copy the contract of the backend and regenerate the client
make api API_SPEC=../flight-briefing-backend/api/openapi.yaml
```

Commit both `api/openapi.yaml` and `src/api`.

## Adding a Component

```bash
# copy the component from the shadcn registry into src/components/ui
yarn shadcn add <component>
# apply the lint fixes and the formatting
make fix
```

Check `package.json` afterwards: the command adds the dependencies a component needs.

[shadcn](https://ui.shadcn.com) components stay as generated, so that they can be replaced by a newer version: `biome.json` turns off the accessibility and suspicious rules they break, for all of `src/components/ui` except the project's own `number-field.tsx`. It also skips `src/api` (generated), `work` (temporary), `.yarn` and `.mise` (tooling), and keeps the layout of `release-please-config.json` and `renovate.json`.

## Licenses and Vulnerabilities

`make scan` and the `Trivy` job run [Trivy](https://trivy.dev). They report known vulnerabilities of every severity and fail on a high or critical one that has a fix. They also fail on any license that `trivy.yaml` does not list. Trivy passes a package without a detected license, so `scripts/license-gate.mjs` fails on an installed package without one, and if no license is read at all. A vulnerable package that a dependency pins is raised with `resolutions` in `package.json`; remove the entry once the dependency ships the fix. A blocking finding which cannot be resolved yet goes into a `.trivyignore.yaml` with its reason and an expiry date, named in the failing scan of the `Makefile` and the workflow.

The `Trivy` job also uploads a [CycloneDX](https://cyclonedx.org) list (SBOM) of every package in `yarn.lock`, dev dependencies included, because shipped code comes from them too. It is a list of the build's packages, not of what ends up in the bundle, and it does not cover the base image. `make image-scan` and the `Container Build` job scan the built container image separately: both report vulnerabilities of every severity and fail on critical ones, and `Container Build` also uploads all findings as SARIF; non-critical findings in the unmodified upstream Caddy image wait for an upstream rebuild.

Trivy reads licenses from the installed packages: packages that are not installed, such as binaries for other platforms and their dependencies, are not checked.

## Releasing

On every push to `main`, [release-please](https://github.com/googleapis/release-please) opens or updates a release pull request; merging it tags the version, creates the GitHub release and writes `CHANGELOG.md`. Nothing is built or deployed.
