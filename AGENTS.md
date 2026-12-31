# pi-extensions

pnpm monorepo of Pi extensions. Packages ship separately. Most tasks touch one package.

## Find the code

| Package | Look in `src/` |
|---|---|
| `pi-ask-question-lite` | `state/` answers, focus and submit; `view/` rendering; `component/` keys; `schema/` tool input; `extension/` tool |
| `pi-codex-reset-lite` | `news/` which event to show; `source/` AIHOT requests and cache; `view/` footer and details text; `extension/` model switching and `/codex-reset` |
| `pi-demand-compact` | `archive/` archive text, readback and cleanup; `extension/` compaction and watermark |
| `pi-todo-lite` | `plan/` validation and replay; `command/` `/todos`; `overlay/` and `view/` display; `extension/` state and model context |
| `pi-web-search-lite` | `tools/` search, fetch and truncation; `extractors/` page to text; `providers/` search APIs; `handlers/` GitHub and Reddit; `http/`, `ssrf/` |
| `pi-browser-use-lite` | `tools/` browser actions; `format/` output; in-page code is in `browser-extension/` |
| `pi-herdr-subagents-lite` | subagent processes in herdr panes |
| `agy2pi` | CLI built on `pi-herdr-subagents-lite` |

- `src/index.ts` only forwards. `src/config/` holds defaults and validation. Each module exports through its `index.ts`.
- `test/` mirrors `src/`. Search for the nearest `it(` and read that range. `test/index.test.ts` and `view.test.ts` exceed 1,000 lines.
- `packages/<pkg>/docs/ARCHITECTURE.md` explains why. Read it before you change module boundaries, model-visible text or an invariant.
- Skip `.tmp/`, `assets/` and `pnpm-lock.yaml`.

## Change it

- Import other modules only through their `index.ts`. Allowed edges are in `scripts/import-graph.mjs` of each package.
- Write comments, test names and changelogs in Chinese. Write model-visible and TUI text in English.
- If users see a difference, update `README.md`, `README.zh-CN.md` and `CHANGELOG.md` under `## 未发布`. Tests compare README config examples with the defaults.

## Check it

- `pnpm -C packages/<pkg> check` runs lint, imports, types and tests. `lint:fix` formats.
- Run root `pnpm check` only if you touched `scripts/`, root files or several packages.
- `test:e2e` calls real models. Run it when model-visible behavior changes.
