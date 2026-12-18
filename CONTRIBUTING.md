# Contribution Guidelines

## Contributor License Agreement

Contributors sign the Contributor License Agreement (CLA) through [CLA assistant](https://cla-assistant.io), which asks for it on the pull request.

## Checks

Set up [mise](https://mise.jdx.dev): run `mise trust`, `mise install` and `make install` once, then install the [pre-commit](https://pre-commit.com) hooks, which check each commit and its message:

```bash
# install the commit hooks
pre-commit install
```

Run the checks before pushing (`docs/development.md` names the test browser):

```bash
# every check of the quality gate, without the image
make check
```

`make check` excludes the image build and the container tests: run `make image`, then the tests with `BASE_URL` (see `docs/development.md`).

Pull requests run these checks:

- commit messages ([conform](https://github.com/siderolabs/conform))
- code lint and format ([Biome](https://biomejs.dev))
- types, unit tests and the generated API client
- build and bundle sizes
- Containerfile ([hadolint](https://github.com/hadolint/hadolint)) and image build, with the tests against the running container
- Content Security Policy and offline use ([Playwright](https://playwright.dev))
- vulnerabilities, licenses and SBOM ([Trivy](https://trivy.dev))
- Markdown ([rumdl](https://github.com/rvben/rumdl))
- workflows ([actionlint](https://github.com/rhysd/actionlint), [CodeQL](https://codeql.github.com))
- secrets ([gitleaks](https://gitleaks.io))
- dependency review

Release pull requests from release-please do not run these checks automatically.

## Pull Requests and Commits

- Branch from `main` and open a pull request; pull requests are rebase merged.
- Keep one logical change per commit: every commit lands on `main`.
- Write commits as [Conventional Commits](https://www.conventionalcommits.org): lowercase imperative, 3 to 6 words (100 characters at most), no trailing period, no body.
- Use no scope except `ci`, `deps` and `release`.
