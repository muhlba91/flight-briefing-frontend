# Quality gate of the frontend. Run `make check` when a change is finished.

ACTIONLINT ?= actionlint
GITLEAKS   ?= gitleaks
HADOLINT   ?= hadolint
NODE       ?= node
RUMDL      ?= rumdl
SHELLCHECK ?= shellcheck
TRIVY      ?= trivy
YARN       ?= yarn

IMAGE         := flight-briefing-frontend
VERSION       ?= local
GITSHA        ?= $(shell git rev-parse --short HEAD)
SBOM          := node_modules/.cache/sbom.cdx.json
IMAGE_ARCHIVE := node_modules/.cache/image.tar

.DEFAULT_GOAL := help
.PHONY: help install check fix lint lint-code lint-markdown lint-actions lint-containerfile lint-shell image image-scan typecheck test build size e2e e2e-login api api-check scan secrets

help:  ## list the targets
	@grep -E '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-14s %s\n", $$1, $$2}'

install:  ## dependencies from the lockfile
	$(YARN) install --immutable

check: lint typecheck test api-check build size e2e scan secrets  ## everything a finished change must pass
	@echo "all checks passed"

fix:  ## apply the safe fixes and the formatting
	$(YARN) biome check --write .

lint: lint-code lint-markdown lint-actions lint-containerfile lint-shell  ## all linters, read-only

lint-code:  ## Biome lint and format check (biome.json)
	$(YARN) biome ci .

lint-markdown:  ## rumdl (.rumdl.toml)
	$(RUMDL) check . llms.txt

lint-actions:  ## actionlint on the workflows
	$(ACTIONLINT)

lint-containerfile:  ## hadolint on the Containerfile
	$(HADOLINT) Containerfile

lint-shell:  ## shellcheck on shell scripts
	@dirs=""; \
	for d in scripts .github/scripts; do [ -d "$$d" ] && dirs="$$dirs $$d"; done; \
	if [ -n "$$dirs" ]; then \
		find $$dirs -type f -name '*.sh' -exec $(SHELLCHECK) {} +; \
	fi

image:  ## build the container image with Podman
	podman build --build-arg VERSION="$(VERSION)" --build-arg GITSHA="$(GITSHA)" --tag $(IMAGE):$(VERSION) --file Containerfile .

# unmodified upstream Caddy carries non-critical OS/Go findings until upstream rebuilds, so gate on CRITICAL
image-scan:  ## scan the built container image, failing on critical vulnerabilities
	mkdir -p $(dir $(IMAGE_ARCHIVE))
	rm -f $(IMAGE_ARCHIVE)
	podman save --format oci-archive --output $(IMAGE_ARCHIVE) $(IMAGE):$(VERSION)
	$(TRIVY) image --input $(IMAGE_ARCHIVE) --scanners vuln
	$(TRIVY) image --input $(IMAGE_ARCHIVE) --scanners vuln --severity CRITICAL --exit-code 1
	rm -f $(IMAGE_ARCHIVE)

typecheck:  ## TypeScript without output
	$(YARN) typecheck

test:  ## unit tests
	$(YARN) test

build:  ## production build in dist/
	$(YARN) build

size:  ## gzip sizes of dist/, after make build
	$(YARN) size

e2e:  ## app, CSP and offline tests on dist/, after make build
	$(YARN) test:e2e

e2e-login:  ## local OIDC login test against live backend and Dex
	E2E_LOCAL=1 $(YARN) playwright test e2e/login.local.spec.ts

api:  ## refresh the API contract and client, API_SPEC=<path to openapi.yaml>
	@test -n "$(API_SPEC)" || { echo "usage: make api API_SPEC=<path to openapi.yaml>"; exit 1; }
	cp "$(API_SPEC)" api/openapi.yaml
	$(YARN) api:generate

# the generator empties its output folder itself
api-check:  ## fail if src/api does not match api/openapi.yaml
	$(YARN) openapi-ts --output node_modules/.cache/api-check
	diff -r src/api node_modules/.cache/api-check

scan:  ## Trivy vulnerabilities and licenses, after make install
	TRIVY_INCLUDE_DEV_DEPS=true $(TRIVY) fs --config trivy.yaml --scanners vuln --severity UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL .
	TRIVY_INCLUDE_DEV_DEPS=true $(TRIVY) fs --config trivy.yaml --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 .
	TRIVY_INCLUDE_DEV_DEPS=true $(TRIVY) fs --config trivy.yaml --scanners license --severity UNKNOWN,HIGH,CRITICAL --exit-code 1 .
	mkdir -p $(dir $(SBOM))
	TRIVY_INCLUDE_DEV_DEPS=true $(TRIVY) fs --scanners license --format cyclonedx --output $(SBOM) .
	$(NODE) scripts/license-gate.mjs $(SBOM)

secrets:  ## gitleaks over the working tree (.gitleaks.toml)
	$(GITLEAKS) detect --no-git --source . --redact
