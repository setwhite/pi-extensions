# pi-extensions

English | [简体中文](README.zh-CN.md)

Install only the extensions you need. Use npm for published versions: Pi's Git installer reads the repository root, not individual packages.

```sh
pi install npm:pi-todo-lite
pi list
```

Restart Pi and ask it to put your next three tasks on the list. To try another extension, replace `pi-todo-lite` with its package name.

| Extension | Use it for | Requirements |
|---|---|---|
| [pi-todo-lite](packages/pi-todo-lite/README.md) | Keep an ordered checklist visible outside the chat | Pi TUI for the overlay |
| [pi-ask-question-lite](packages/pi-ask-question-lite/README.md) | Ask up to four questions at once, with choices and notes | Pi TUI |
| [pi-web-search-lite](packages/pi-web-search-lite/README.md) | Search the web and read public pages | A provider key for search |
| [pi-demand-compact](packages/pi-demand-compact/README.md) | Archive older context locally and read it back on demand | Local storage |
| [pi-herdr-subagents-lite](packages/pi-herdr-subagents-lite/README.md) | Delegate work to Pi processes in separate panes | Run Pi inside herdr. Install at user scope so children can load it |
| [pi-browser-use-lite](packages/pi-browser-use-lite/README.md) | Operate a Chromium browser | Load the companion from `/chrome status`, then run `/chrome on` |

[agy2pi](packages/agy2pi/README.md) is a standalone CLI for delegating Antigravity tasks to Pi. Install it with `pnpm add -g agy2pi`, not `pi install`. Child processes still need the herdr extension.

## Development

Use Node.js ≥ 22.19 and the pnpm version in [package.json](package.json).

```sh
pnpm install --frozen-lockfile
pnpm -C packages/pi-todo-lite check  # one package
pnpm check                           # lint, imports, docs, types and tests
git config core.hooksPath .githooks  # optional: static checks before commit
```

See [repository conventions](docs/ARCHITECTURE.md) for module boundaries and documentation. Each package keeps its own usage and configuration in its README.

### Live tests

`pnpm test:e2e` runs **compact, ask, todo, web search and herdr** sequentially. It sends test prompts and tool output to real providers and consumes quota. Neither `pnpm check` nor [CI](.github/workflows/ci.yml) runs it.

- Sign in to Pi and select a default model. Override it with `PI_E2E_MODEL=provider/model`.
- Web search also needs a configured search provider and internet access. Herdr needs `herdr`, `pi` and the selected provider in Pi's `auth.json`. Missing prerequisites fail the suite.
- Run a single suite with `pnpm -C packages/pi-todo-lite test:e2e`. [Browser tests](packages/pi-browser-use-lite/README.md#manual-tests) run separately against a connected browser.
- `pnpm -C packages/pi-web-search-lite test:integration` checks the network and providers directly, without a model. Providers without keys are skipped.

## Release

Update the changed packages' changelogs and versions, run `pnpm check`, then push to `main`. A change to `packages/*/package.json` triggers [Publish](.github/workflows/npm-publish.yml). It checks each package against npm, tests and checks the tarball for each unpublished version, then publishes via OIDC. Verify the workflow and the versions on npm.

## License

MIT. See each package's LICENSE.
