# Development

The repository holds no application code yet: the checks cover Markdown, workflows, secrets and commit messages.

## Setting Up the Tools

```bash
# install the pinned tools
mise trust
mise install
# install the commit hooks
pre-commit install
```

## Running the Checks

```bash
# linters and secret scan
make check
# every hook on every file
pre-commit run --all-files
```

`make help` lists the single targets.

## Releasing

On every push to `main`, [release-please](https://github.com/googleapis/release-please) opens or updates a release pull request; merging it tags the version, creates the GitHub release and writes `CHANGELOG.md`. Nothing is built or deployed.
