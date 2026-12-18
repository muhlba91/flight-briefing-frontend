# Contribution Guidelines

## Contributor License Agreement

Contributors sign the Contributor License Agreement (CLA) through [CLA assistant](https://cla-assistant.io), which asks for it on the pull request.

## Checks

Run `mise trust` and `mise install` once, then install the hooks, which check each commit and its message:

```bash
pre-commit install
```

Run the linters and the secret scan before pushing:

```bash
make check
```

Pull requests run these checks:

- commit messages (conform)
- Markdown (rumdl)
- workflows (actionlint, CodeQL)
- secrets (gitleaks)
- dependency review

Release pull requests from release-please do not run these checks automatically.

## Pull Requests and Commits

- Branch from `main` and open a pull request; pull requests are rebase merged.
- Keep one logical change per commit: every commit lands on `main`.
- Write commits as [Conventional Commits](https://www.conventionalcommits.org): lowercase imperative, 3 to 6 words (100 characters at most), no trailing period, no body.
- Use no scope except `ci`, `deps` and `release`.
