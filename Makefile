# Quality gate of the frontend. Run `make check` when a change is finished.

ACTIONLINT ?= actionlint
GITLEAKS   ?= gitleaks
RUMDL      ?= rumdl

.DEFAULT_GOAL := help
.PHONY: help check lint lint-markdown lint-actions secrets

help:  ## list the targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-14s %s\n", $$1, $$2}'

check: lint secrets  ## everything a finished change must pass
	@echo "all checks passed"

lint: lint-markdown lint-actions  ## all linters, read-only

lint-markdown:  ## rumdl (.rumdl.toml)
	$(RUMDL) check . llms.txt

lint-actions:  ## actionlint on the workflows
	$(ACTIONLINT)

secrets:  ## gitleaks over the working tree (.gitleaks.toml)
	$(GITLEAKS) detect --no-git --source . --redact
