# pi-extensions

English | [简体中文](README.zh-CN.md)

Six independently published packages: five pi extensions and one standalone CLI. Install only what you need, and no extension depends on another.

## Packages

| Package | What it does | Extra requirement |
|---|---|---|
| [pi-web-search-lite](packages/pi-web-search-lite/README.md) | `web_search` and `web_fetch`, with a configurable provider and fetch chain | One search provider key |
| [pi-todo-lite](packages/pi-todo-lite/README.md) | One ordered task table in a corner overlay, taking no lines from the chat | None |
| [pi-herdr-subagents-lite](packages/pi-herdr-subagents-lite/README.md) | pi subagents in herdr panes; results arrive later as messages | herdr, and a parent session inside a herdr pane |
| [pi-browser-use-lite](packages/pi-browser-use-lite/README.md) | Five `chrome_*` tools that drive the browser you are already logged into, through a local bridge | A Chromium browser with the bundled extension loaded |
| [pi-ask-question-lite](packages/pi-ask-question-lite/README.md) | `ask` puts 1–4 questions at once: single choice, multi choice, inline notes, Esc aborts the round | None |
| [agy2pi](packages/agy2pi/README.md) | A standalone CLI that hands Antigravity CLI tasks to pi subagents in herdr panes. Not a pi extension | herdr, plus `pi-herdr-subagents-lite` in the local pi |

## Install

```sh
pi install npm:<package>                 # any package from the table
pi install ./packages/pi-todo-lite       # from the working copy
npm i -g agy2pi && agy2pi install-plugin # the CLI, which is not a pi package
```

Notes:

- Never pass `-l` to `pi install` for `pi-herdr-subagents-lite`. `-l` writes project settings only, so a child started elsewhere never loads the package.
- `pi-browser-use-lite` needs its Chrome extension loaded once: run `/chrome status`, load the printed directory in `chrome://extensions`, then run `/chrome authorize on` in every session that should use the tools.
- `agy2pi` installs globally and registers nothing in pi. Without `pi-herdr-subagents-lite` in the local pi, its children cannot write their settlements.
- A git install only reads the repository root, so it cannot reach a package subdirectory. Published versions come from npm.

Upgrade extensions with `pi update --extensions`, remove them with `pi remove <source>`.

## Development

### Environment

Node `>= 22.19` and pnpm. `packageManager` in the root `package.json` pins the pnpm version.

```sh
pnpm install # once at the root; all six packages share pnpm-lock.yaml
```

### Checks

Four gates, all run from the repository root:

```sh
pnpm check         # the four below, in order
pnpm lint          # biome checks format and lint; warnings fail
pnpm check:imports # dependency direction and single exits, from each package's scripts/import-graph.mjs
pnpm typecheck     # tsc --noEmit in every package
pnpm test          # vitest; no network
```

Fix format and lint automatically:

```sh
pnpm -r --no-bail lint:fix
```

### One package and e2e

When you touch one package, run its own four gates there:

```sh
pnpm -C packages/<pkg> check # lint, imports, typecheck and tests for that package
```

Only a change to the root config (`package.json`, `biome.json`, `tsconfig`), the shared scripts (`scripts/`, `.githooks/`) or `pnpm-lock.yaml` needs the root `pnpm check`.

```sh
pnpm -C packages/pi-todo-lite test                 # one package's tests
pnpm -C packages/pi-web-search-lite test:e2e       # real network, needs a provider key
pnpm -C packages/pi-herdr-subagents-lite test:e2e  # isolated herdr session; needs herdr, pi and auth
pnpm -C packages/pi-browser-use-lite test:e2e      # an open browser with the extension already loaded
```

E2E runs in neither `pnpm check` nor CI. The web-search suite needs a provider key and the open internet. The herdr suite starts its own named herdr session and a temporary agent directory, covers three real-machine paths only (pane closed mid-run, question round trip, steer while running), and skips as a group when herdr, pi or auth.json is missing. The browser-use suite starts no browser: it attaches to one that is already open with the extension loaded by hand.

```sh
export PI_E2E_MODEL=<model> # model the e2e runs use
export PI_E2E_KEEP=1        # keep the e2e temp directory
```

### Hooks and CI

```sh
git config core.hooksPath .githooks # enable the commit hook
```

pre-commit runs the three static gates (`pnpm lint`, `pnpm check:imports`, `pnpm typecheck`) and stops there; tests stay out. To include tests before a commit, run `pnpm -C packages/<pkg> check` first.

CI runs all four gates on Linux (Node 22 and 24) and Windows (Node 22), see [ci.yml](.github/workflows/ci.yml).

## Release

Each of the six packages releases on its own. Bump `version` in `packages/<pkg>/package.json` and push to main: [npm-publish.yml](.github/workflows/npm-publish.yml) runs a six-package matrix, asks the registry once per package, and publishes only the versions that are missing.

- `agy2pi` ships `dist/` and `plugins/` only, so its `prepack` runs esbuild over `src/bin.ts` and bundles the whole CLI into `dist/bin.js`. The other five ship `src/` as TypeScript.
- Every package has its `package.json` `files` entries checked against the real tarball before publishing, so a missing directory fails the job instead of the install.
- Publishing uses npm trusted publishing over OIDC. The first release of a brand-new package still has to go out by hand with `npm publish`.

## Docs

Every package keeps `docs/` next to its code. It stays out of the npm tarball and is read on GitHub.

| Package | ARCHITECTURE | GLOSSARY | modules | decisions | specs | research | audit | todos |
|---|---|---|---|---|---|---|---|---|
| `agy2pi` | ✓ | — | — | — | — | — | — | — |
| `pi-web-search-lite` | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| `pi-todo-lite` | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | — |
| `pi-herdr-subagents-lite` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `pi-browser-use-lite` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `pi-ask-question-lite` | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ |

`agy2pi` keeps a flat `docs/` instead: `ARCHITECTURE.md` and `cli.md`, the per-module usage and trade-offs that no other package has.

| Path | Content |
|---|---|
| `docs/ARCHITECTURE.md` | Modules, dependency direction, test seams |
| `docs/GLOSSARY.md` | The only source for terms |
| `docs/modules/` | Trade-offs and traps per module |
| `docs/decisions/` | One file per decision |
| `docs/specs/` | External contracts |
| `docs/research/` | Measurements of other systems |
| `docs/audit/` | One acceptance record per review |
| `docs/todos/` | Implementation checklists |

Repository-level decisions live in [docs/decisions/](docs/decisions/): why the packages share one repository.

Conventions: every package ships an English and a Chinese README. `docs/` is written in Chinese. Model-visible copy is English. One decision per file, cited as `DEC-0001`; every `decisions/` directory carries its own `README.md` index.

## License

MIT. Each package carries its own LICENSE file.
