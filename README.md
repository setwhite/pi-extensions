# pi-extensions

English | [简体中文](README.zh-CN.md)

Extensions and a CLI for Pi. Install only what you need. Use npm for published versions: Pi's Git installer reads the repository root, not individual packages.

## Install

```sh
pi install npm:pi-todo-lite
pi list
```

Restart Pi and ask it to put your next three tasks on the list. To try another extension, replace `pi-todo-lite` with its package name.

## Choose a package

Start with the package README for setup and permissions. For changes, follow the entry point and run the package checks first. Local checks do not verify live behavior.

<!-- generated:docs -->
| Package | Host | Task | Entry |
|---|---|---|---|
| [agy2pi](packages/agy2pi/README.md) | CLI | A standalone CLI that hands Antigravity CLI tasks to pi subagents in herdr panes. | [src/bin.ts](packages/agy2pi/src/bin.ts) |
| [pi-ask-question-lite](packages/pi-ask-question-lite/README.md) | Pi | The model asks 1–4 questions in one dialog; you answer with keys, and Esc aborts the turn. | [src/index.ts](packages/pi-ask-question-lite/src/index.ts) |
| [pi-browser-use-lite](packages/pi-browser-use-lite/README.md) | Pi | Use one `browser` call to open a tab, interact and read the result in your Chromium browser. | [src/index.ts](packages/pi-browser-use-lite/src/index.ts) |
| [pi-codex-reset-lite](packages/pi-codex-reset-lite/README.md) | Pi | Shows announced and completed Codex usage resets in the footer while a Codex model is active. | [src/index.ts](packages/pi-codex-reset-lite/src/index.ts) |
| [pi-demand-compact](packages/pi-demand-compact/README.md) | Pi | Pi extension that archives older branch messages as one plaintext file and leaves a deterministic readback with the archive path and retained user requests. | [src/index.ts](packages/pi-demand-compact/src/index.ts) |
| [pi-herdr-subagents-lite](packages/pi-herdr-subagents-lite/README.md) | Pi | Each subagent runs as a separate pi process in its own herdr tab; results arrive later as messages. | [src/index.ts](packages/pi-herdr-subagents-lite/src/index.ts) |
| [pi-todo-lite](packages/pi-todo-lite/README.md) | Pi | The model keeps one ordered task table in a corner overlay, outside the chat lines. | [src/index.ts](packages/pi-todo-lite/src/index.ts) |
| [pi-web-search-lite](packages/pi-web-search-lite/README.md) | Pi | Two tools for pi: `web_search` finds pages, `web_fetch` extracts their text. | [src/index.ts](packages/pi-web-search-lite/src/index.ts) |
<!-- /generated:docs -->

## Development

Use Node.js ≥ 22.19 and the pnpm version in [package.json](package.json).

```sh
pnpm install --frozen-lockfile
pnpm -C packages/pi-todo-lite check  # one package
pnpm check                           # lint, imports, docs, types and tests
```

See [repository conventions](docs/ARCHITECTURE.md) for module boundaries and documentation. Each package keeps its own usage and configuration in its README.

### Live tests

`pnpm test:e2e` runs the suites selected in [package.json](package.json) sequentially. It sends prompts and tool output to model providers and consumes quota. Neither `pnpm check` nor [CI](.github/workflows/ci.yml) runs these suites.

- Sign in to Pi and select a default model. Override it with `PI_E2E_MODEL=provider/model`. Missing credentials fail the suite.
- Web search also needs a configured search provider and internet access. Herdr needs `herdr` and `pi` installed. The selected provider must be in Pi's `auth.json`.
- Example: `pnpm -C packages/pi-todo-lite test:e2e`. Browser runs separately. See [Manual browser tests](packages/pi-browser-use-lite/README.md#manual-tests).
- `pnpm -C packages/pi-web-search-lite test:integration` checks the network and providers directly, without a model. Providers without keys are skipped.

## Release

Update the package version and CHANGELOG. Run `pnpm changelog:trim` to prune older releases already in Git, `pnpm docs:sync` to refresh indexes, then `pnpm check`. See [Publish](.github/workflows/npm-publish.yml) for triggers and packaging. Verify the workflow and npm version after release.

## License

MIT. See each package's LICENSE.
