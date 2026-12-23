# pi-extensions

Seven published pi packages in one repository: six extensions and one standalone CLI.

English | [简体中文](README.zh-CN.md)

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Why](#why)
- [Features](#features)
- [Usage](#usage)
- [Configuration](#configuration)
- [Docs](#docs)
- [Development](#development)
- [Release](#release)
- [License](#license)

## Install

Each package installs on its own; none depends on another.

```sh
pi install npm:<package>                 # any package from the table below
pi install ./packages/pi-todo-lite       # from the working copy
npm i -g agy2pi && agy2pi install-plugin # the CLI, which is not a pi package
```

Check the install with `pi list`:

```text
User packages:
  npm:pi-todo-lite
    <agent-dir>/npm/node_modules/pi-todo-lite
```

Upgrade extensions with `pi update --extensions`, remove them with `pi remove <source>`.

## Quick start

Install one package and use it in the same session:

```sh
pi install npm:pi-todo-lite
```

Ask for a plan:

```text
Record three tasks with todo: write the README, run the tests, tag the release.
```

A task table appears in the top-right corner, `alt+t` folds it to one line, and nothing is added to the chat. The other six packages start the same way; each README has its own quick start.

## Why

- One lockfile and one check pipeline for packages that share a toolchain, instead of seven copies of the same config.
- The packages stay independent: no package imports another, and each one releases on its own.
- Package-scoped docs and decisions sit next to the code they describe, so a change to one package never drags the other six along.

## Features

- Six pi extensions and one standalone CLI, each installable alone.
- No extension depends on another; `agy2pi` reuses `pi-herdr-subagents-lite` as a library, not at runtime.
- One `pnpm-lock.yaml` for all seven packages, pinned by `packageManager`.
- Five checks at the root: lint, import graph, docs, typecheck, tests.
- Every package ships an English and a Chinese README, `docs/` in Chinese, and model-visible copy in English.
- Each package releases on its own from `packages/<pkg>/package.json`.

## Usage

| Package | What it does | Extra requirement |
|---|---|---|
| [pi-web-search-lite](packages/pi-web-search-lite/README.md) | `web_search` and `web_fetch`, with a configurable provider and fetch chain | One search provider key |
| [pi-todo-lite](packages/pi-todo-lite/README.md) | One ordered task table in a corner overlay, outside the chat lines | None |
| [pi-herdr-subagents-lite](packages/pi-herdr-subagents-lite/README.md) | pi subagents in herdr panes; results arrive later as messages | herdr, and a parent session inside a herdr pane |
| [pi-browser-use-lite](packages/pi-browser-use-lite/README.md) | One `browser` tool to open tabs, interact and read results in a single call | A Chromium browser with the bundled extension loaded |
| [pi-ask-question-lite](packages/pi-ask-question-lite/README.md) | `ask` asks 1–4 questions at once: single choice, multi choice, inline notes. Esc aborts the turn | None |
| [pi-demand-compact](packages/pi-demand-compact/README.md) | Pages oversized tool calls and cold session history to local files for on-demand reading, compacting at the watermark | None |
| [agy2pi](packages/agy2pi/README.md) | A standalone CLI that hands Antigravity CLI tasks to pi subagents in herdr panes. Not a pi extension | herdr, plus `pi-herdr-subagents-lite` in the local pi |

Notes:

- Never pass `-l` to `pi install` for `pi-herdr-subagents-lite`. `-l` writes project settings only, so a child started elsewhere never loads the package.
- `pi-browser-use-lite` needs its Chrome extension loaded once: run `/chrome status`, load the printed directory in `chrome://extensions`, then run `/chrome authorize on` in each session that needs browser access.
- `agy2pi` installs globally and registers nothing in pi. Without `pi-herdr-subagents-lite` in the local pi, its children cannot write their settlements.
- A git install only reads the repository root, so it cannot reach a package subdirectory. Published versions come from npm.

## Configuration

Each extension reads one JSON file and has no other switch. `<agent-dir>` is `PI_CODING_AGENT_DIR`, or `~/.pi/agent` when unset. A missing file means every default is in force; an unknown key or a wrong type stops the session and lists the bad fields.

| Package | File under `<agent-dir>` |
|---|---|
| `pi-web-search-lite` | `pi-web-search-lite/config.json` |
| `pi-todo-lite` | `pi-todo/config.json` |
| `pi-herdr-subagents-lite` | `pi-herdr-subagents-lite/config.json` |
| `pi-browser-use-lite` | `pi-browser-use-lite/config.json` |
| `pi-ask-question-lite` | `pi-ask-question-lite/config.json` |
| `pi-demand-compact` | `pi-demand-compact/config.json` |

`agy2pi` has no file of its own; it reads `pi-herdr-subagents-lite/config.json` on every call.

Each package's README holds the full example with every default. The file is read when a session starts, not watched, so a change takes effect in the next session; for `agy2pi`, in the next command. Extension state sits next to the config: oversized results spill to `pi-web-search-lite/spill/`, run directories under `pi-herdr-subagents-lite/runs/`.

## Docs

Every package keeps `docs/` next to its code. It stays out of the npm tarball and is read on GitHub.

| Package | ARCHITECTURE | GLOSSARY | modules | decisions | specs | research | audit | todos |
|---|---|---|---|---|---|---|---|---|
| `agy2pi` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `pi-web-search-lite` | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| `pi-todo-lite` | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | — |
| `pi-herdr-subagents-lite` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `pi-browser-use-lite` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `pi-ask-question-lite` | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `pi-demand-compact` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

| Path | Content |
|---|---|
| `docs/ARCHITECTURE.md` | Modules, dependency direction, invariants and test points |
| `docs/GLOSSARY.md` | The only source for terms |
| `docs/modules/` | What code cannot tell |
| `docs/decisions/` | One file per decision |
| `docs/specs/` | External contracts |
| `docs/research/` | Measurements of other systems |
| `docs/audit/` | One acceptance record per review |
| `docs/todos/` | Implementation checklists |

Repository-level decisions live in [docs/decisions/](docs/decisions/): why the packages share one repository.

Conventions: every package ships an English and a Chinese README. `docs/` is written in Chinese. Model-visible copy is English. One decision per file, cited as `DEC-0001`; every `decisions/` directory carries its own `README.md` index.

## Development

### Environment

Node `>= 22.19` and pnpm. `packageManager` in the root `package.json` pins the pnpm version.

```sh
pnpm install # once at the root; all seven packages share pnpm-lock.yaml
```

### Checks

Five checks, all run from the repository root:

```sh
pnpm check         # the five checks below, in order
pnpm lint          # biome checks format and lint; warnings fail
pnpm check:imports # dependency direction and module exports, from each package's scripts/import-graph.mjs
pnpm check:docs    # links, module pages and duplicated paragraphs in agent-facing docs
pnpm typecheck     # tsc --noEmit in every package
pnpm test          # vitest; no network
```

Fix format and lint automatically:

```sh
pnpm -r --no-bail lint:fix
```

### One package and e2e

When you touch one package, run its own four checks there:

```sh
pnpm -C packages/<pkg> check # lint, imports, typecheck and tests for that package
```

Only a change to the root config (`package.json`, `biome.json`, `tsconfig`), the shared scripts (`scripts/`, `.githooks/`) or `pnpm-lock.yaml` needs the root `pnpm check`.

```sh
pnpm -C packages/pi-todo-lite test                 # one package's tests
pnpm -C packages/pi-web-search-lite test:e2e       # real network, needs a provider key
pnpm -C packages/pi-herdr-subagents-lite test:e2e  # isolated herdr session; needs herdr, pi and auth
pnpm -C packages/pi-browser-use-lite test:smoke    # fixed browser steps, no model
pnpm -C packages/pi-browser-use-lite test:e2e      # real model quota + running Vivaldi bridge
pnpm -C packages/pi-demand-compact test:e2e       # real-host e2e tests, no network
```

E2E runs in neither `pnpm check` nor CI. The web-search suite needs a provider key and the open internet. The herdr suite starts its own named herdr session and a temporary agent directory. It covers three real-machine paths: pane closed mid-run, question round trip, and steer while running. It skips as a group when herdr, pi or auth.json is missing. The [browser-use tests](packages/pi-browser-use-lite/README.md#manual-tests) use an open browser. Only `test:e2e` sends local test data to the model provider. The demand-compact suite runs against the installed pi host with a fake model.

```sh
export PI_E2E_MODEL=<model> # model the e2e runs use
export PI_E2E_KEEP=1        # keep the e2e temp directory
```

### Hooks and CI

```sh
git config core.hooksPath .githooks # enable the commit hook
```

pre-commit runs the four static checks (`pnpm lint`, `pnpm check:imports`, `pnpm check:docs`, `pnpm typecheck`) and stops there; tests stay out. To include tests before a commit, run `pnpm -C packages/<pkg> check` first.

CI runs all five checks on Linux (Node 22 and 24) and Windows (Node 22), see [ci.yml](.github/workflows/ci.yml).

## Release

Each of the seven packages releases on its own. Bump `version` in `packages/<pkg>/package.json` and push to main: [npm-publish.yml](.github/workflows/npm-publish.yml) runs a seven-package matrix, asks the registry once per package, and publishes only the versions that are missing.

- `agy2pi` ships `dist/` and `plugins/` only, so its `prepack` runs esbuild over `src/bin.ts` and bundles the whole CLI into `dist/bin.js`. The other six ship `src/` as TypeScript.
- Every package has its `package.json` `files` entries checked against the real tarball before publishing, so a missing directory fails the job instead of the install.
- Publishing uses npm trusted publishing over OIDC. The first release of a brand-new package still has to go out by hand with `npm publish`.

## License

MIT. Each package carries its own LICENSE file.
