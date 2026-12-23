# pi-browser-use-lite

English | [简体中文](README.zh-CN.md)

Use one `browser` call to open a tab, interact and read the result in your Chromium browser.

Requires Node `>= 22.19` and a Chromium browser.

## Setup

1. Run `pi install npm:pi-browser-use-lite`, then restart Pi.
2. Run `/chrome status`. In `chrome://extensions`, enable **Developer mode** and **Load unpacked** from the printed directory. After upgrading, reload the matching companion.
3. Check for `connected: yes`, then run `/chrome on` for this session. Revoke with `/chrome off`. The footer shows `chrome on` or `chrome off` without a notification. This indicates authorization, not connectivity. Use `/chrome status` for details.

Pi opens its own window without requesting focus. `use` activates a tab without bringing its window to the front. If you are viewing that window, you will still see the tab change.

`/chrome attach` lets you select and confirm an existing window. This grants access to **all HTTP(S) tabs in that window, including future tabs**, not just the active page. Only attach a window you trust Pi to control.

## One call, several steps

Starting in 0.14, the tool is still named `browser`, but each step is an array: `[verb, ...args]`. Update saved prompts and scripts. Object steps are no longer accepted.

```js
browser({ steps: [
  ["open", "https://example.org"],
  ["text", "Example Domain"]
] })
```

- `open` creates a tab; `go` navigates the current target. With reading enabled, a final navigation previews controls and a short text excerpt.
- Use `["read"]` for controls, `["read","Price"]` for matching controls and lines, or `["text",["Price","Stock"]]` for body lines matching either term. Omit the filter for full text, not `{}`.
- `["type","Search","pi","Enter",true]` replaces the field and submits. For a delayed result, append `["wait","Results",5000]` then a read. This waits up to 5 seconds on the current target tab only. Use plain text without a `text:` prefix.
- Expect a new tab? Use `[["click","View report"],["tabs"]]`. A click or Enter immediately followed by `tabs` briefly waits for a new tab. Only a unique, confirmed child becomes the target. Check `*` before reading. `[active]` only marks the active tab in its window. If the new tab is missing, check `tabs` again rather than clicking twice.
- To debug a submission, try `[["click","Sync"],["network","api",true],["console"]]`. This briefly waits for requests started after the click with `api` in the URL. If a request is still `pending`, reread the logs rather than submitting again. Extension resources are hidden by default.
- Click by exact label, `@ref` or `css:selector`. Ambiguous labels return candidates. Validation errors run no steps. Runtime failures stop the batch without undoing completed actions. Check progress before retrying.

## Configuration

Optional: `<agent-dir>/pi-browser-use-lite/config.json`. Run `/reload` after changes. The example shows the default policy and capability fields; set `chrome_cdp.enabled` to `false` to remove raw CDP.

```jsonc
{
  "policy": { "authorizeOnStart": false, "closeOwnTabsOnExit": true },
  "tools": { "chrome_cdp": { "enabled": true } }
}
```

Since 0.13, `tools.*.enabled` controls capability groups, mapped to steps in [config](docs/modules/config.md). Old `chrome_*` calls, tool renaming and `guidance` require loading `src/extension/legacy.ts` **instead of** the default entry.

[Step reference](docs/specs/0001-tool-surface.md) · [Architecture](docs/ARCHITECTURE.md)

## Manual tests

Run from this package in a source checkout. Reload the unpacked companion in Vivaldi first. Keep only one browser polling. Do not use the temporary test windows during a run.

- `pnpm test:smoke` runs seven scripted browser checks without a model.
- `pnpm test:e2e` uses **real model quota**. Keep a Pi session with a connected, idle bridge open (`/chrome status`). Configure `opencode-go/deepseek-v4.1-flash` in Pi. Each task starts a fresh SDK session, runs `/chrome on`, gives the model a local URL and goal, then checks the answer and server events. No personal window is attached. The model receives the local test task and tool output.
- Select tasks with `pnpm test:e2e search newtab`. With no arguments all six run sequentially: search, duplicate, form, extract, debug, newtab. Each allows 90 seconds of model/tool work, nine model responses and eight calls. Reports: `.tmp/browser-e2e-*/` at the repository root. Neither live suite runs in CI or `pnpm check`.

## Credits

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome): base bridge, extension, authorize flow and CDP input layer.
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro): five-tool shape and tool-surface budget.

## License

MIT, see [LICENSE](LICENSE).
