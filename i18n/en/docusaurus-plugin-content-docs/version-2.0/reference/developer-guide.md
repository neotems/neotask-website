---
title: "Developer guide"
description: "Project layout, development setup, tests, build, release, and contribution rules."
slug: /developer-guide
sidebar_label: "Developer guide"
sidebar_position: 3
---

This chapter is for developers who want to read the source, submit a patch or cut a release. NeoTask uses a `src` layout with no runtime framework dependencies; testing and release all happen inside the repository.

## Use cases

- Orient in the source: project layout, module boundaries and data flow.
- Set up local development, run tests and builds, and follow the code style.
- Contribute and release: Conventional Commits PRs, releases, and private vulnerability reports per the security policy.

## Project structure {#project-structure}

```
neotask/
├── src/neotask/
│   ├── api/            # TaskPool, TaskScheduler (public entry points)
│   ├── core/           # lifecycle, dispatch, progress, cost, checkpoints, context
│   ├── queue/          # priority queue, delayed queue, queue scheduling, dead letter
│   ├── worker/         # worker pool, prefetcher, reclaimer
│   ├── storage/        # Memory / SQLite / Redis repository implementations
│   ├── executor/       # async / thread / process executors
│   ├── lock/           # in-memory lock, Redis lock, watchdog
│   ├── distributed/    # nodes, coordinator, sharding
│   ├── event/          # event bus and middleware
│   ├── monitor/        # metrics, health checks, reporter
│   ├── models/         # Task, config, periodic job models
│   ├── cli/            # neotask command-line entry
│   └── common/         # exceptions, constants, logging
├── tests/              # unit / integration / distributed / chaos / benchmark
├── benchmarks/         # stress scripts and results
├── examples/           # runnable examples
├── scripts/            # migration and maintenance scripts
├── pyproject.toml
└── CONTRIBUTING.md
```

Data flow: `TaskPool` → `TaskDispatcher` → `QueueScheduler` → `WorkerPool` → `TaskExecutor`, with lifecycle events broadcast on `EventBus` and state and results written to the repository.

## Development environment {#dev-environment}

```bash
git clone https://github.com/neopen/neotask.git
cd neotask
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
```

| Tool | Purpose |
| --- | --- |
| `pytest` + `pytest-asyncio` | Unit and integration tests |
| `ruff` | Lint and formatting |
| `mypy` | Type checking |
| `pre-commit` | Pre-commit hooks |
| `build` / `twine` | Building and publishing |

Minimum Python is 3.10, validated on 3.10–3.13 (3.8 / 3.9 are EOL), and CI covers 3.10 / 3.13. For local development prefer 3.13, matching the official benchmark environment.

## Local development {#local-development}

- Install in editable mode (`-e`) so source edits need no reinstall.
- Put new examples in `examples/` and keep the numeric prefix convention.
- Run a single example to verify behavior: `python examples/01_simple.py`.
- Changes touching Redis need a local Redis, or a temporary container instance.
- Log level can follow an application-side variable such as `NEOTASK_LOG_LEVEL` (NeoTask does not read environment variables itself).

Before committing, run a minimal regression:

```bash
pytest tests/unit -q
ruff check src tests
```

## Testing {#testing}

```bash
# Full suite
pytest tests/

# By layer
pytest tests/unit/ -v
pytest tests/integration/ -v
pytest tests/distributed/ -v

# One file
pytest tests/unit/test_task.py -v

# Coverage
pytest --cov=src/neotask tests/

# Timeout guard for slow cases
pytest tests/ -q --timeout=60
```

Test directories:

| Directory | Contents |
| --- | --- |
| `tests/unit` | Models, queues, parsers, config and other pure logic |
| `tests/integration` | End-to-end combinations of pool, scheduler, storage and events |
| `tests/distributed` | Redis queue, locks, nodes and reclamation |
| `tests/chaos` | Fault injection and recovery |
| `tests/benchmark` | Performance regressions and benchmark scripts |

The repository currently has 1600+ unit and integration tests; acceptance numbers for each release are in its release notes. See [Benchmarks](./benchmarks.md) for how performance is measured. New behavior needs unit tests plus at least one integration case.

## Build {#build}

```bash
python -m build
# Output: dist/neotask-X.Y.Z-py3-none-any.whl and .tar.gz

# Verify a local install
pip install dist/neotask-*.whl
python -c "import neotask; print(neotask.__version__)"
```

Builds use `setuptools`; package data and entry points live in `pyproject.toml`. After building, verify in a clean virtual environment: import, `neotask --version` and `neotask --benchmark --tasks 50`.

## Release {#release}

Maintainers release with release-please and GitHub Actions:

1. Merge Conventional Commits into `main` (`fix:` → PATCH, `feat:` → MINOR, `feat!` / `BREAKING CHANGE` → MAJOR).
2. The bot opens a release PR that updates `pyproject.toml`, `__init__.py`, `CHANGELOG.md` and the manifest.
3. After merge, tag `vX.Y.Z` and create a GitHub Release.
4. The `publish-pypi` workflow builds and uploads to PyPI.

In an emergency you can build manually and run `twine upload dist/*`. Either way, verify afterwards that the PyPI page, install command and version number agree.

## Contributing {#contributing}

1. Search issues first to avoid duplicates; open an issue to align design and scope before a large feature.
2. Branch from `main`, for example `feat/checkpoint-resume`.
3. Keep changes focused: one PR solves one problem; no drive-by refactors.
4. Add tests and documentation; public API changes update `CHANGELOG.md` and docs.
5. Use Conventional Commits and explain why, not just what.
6. Open the PR with reproduction steps, verification method and compatibility impact.

Never commit local data files, logs, virtual environments or secrets in a PR. When Redis / SQLite behavior changes, state the backend and version used for testing.

## Code style {#code-style}

- Follow PEP 8; `snake_case` for modules, `PascalCase` for classes, `snake_case` for functions and variables, `UPPER_SNAKE` for constants.
- Public APIs need type annotations and a short docstring; write Args / Returns / Raises in the existing style.
- Prefix private members with an underscore; do not export internals from the package entry.
- No blocking calls inside async executors; hand blocking libraries to thread or process executors.
- Log through the project logger; never use bare `print`.
- Raise types from `common/exceptions.py`; avoid bare `Exception`.

```bash
ruff check src tests
ruff format src tests
mypy src/neotask/
pre-commit run --all-files
```

Passing format and lint is a merge prerequisite; type checking allows existing modules to converge gradually, but new public interfaces must not add mypy errors.

:::note

**Related:** the full contribution process lives in the repository's [CONTRIBUTING.md](https://github.com/neopen/neotask/blob/main/CONTRIBUTING.md); for security issues follow the [Security policy](#security) below and never publish vulnerability details publicly.

:::

## Security policy {#security}

Security updates cover the latest stable 1.x release only. Report vulnerabilities privately rather than opening a public issue:

1. Use [GitHub Security Advisory](https://github.com/neopen/neotask/security/advisories/new) or email neopen.dev@gmail.com.
2. Include the affected version, reproduction steps, impact and a PoC if possible.
3. Maintainers acknowledge within 48 hours and complete triage within 7 days; fixes ship in 7–30 days depending on severity.
4. After a fix is released, the changelog is updated and reporters are credited with consent.

| Severity | Examples | Target fix window |
| --- | --- | --- |
| Critical | Remote code execution, unauthenticated access, data exposure | 7 days |
| High | Privilege escalation, sensitive data leak, denial of service | 14 days |
| Medium | Information disclosure, security feature bypass | 21 days |
| Low | Issues that require specific conditions to exploit | 30 days |

Deployment-side hardening is covered in [Deployment · Security](../start/deployment.md#security).

## Notes and best practices

- Public APIs must have type annotations and a short docstring; private members use a leading underscore and internal implementation must not be exported from the package entry point.
- Avoid blocking calls inside async executors — hand blocking libraries to the thread or process executor; use the project logger instead of `print` and raise types from `common/exceptions.py`.
- Passing `ruff check`, `ruff format`, `mypy` and `pre-commit` is required to merge, and new public interfaces must not introduce new mypy errors.
- Do not open public issues for security problems; disclose privately via GitHub Security Advisory or email following the security policy, including affected versions and reproduction steps.
- Security updates cover only the latest 1.x stable release; fix windows are 7–30 days by severity, and the changelog is updated with reporter credit after a fix ships.
