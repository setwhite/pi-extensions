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

One global file: `<agent-dir>/pi-browser-use-lite/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. There is no project config. A missing file means all defaults. Run `/reload` or restart pi after editing.

An unknown key or a wrong type fails at startup and names every bad field. Numbers clamp to their range instead of failing; an unknown `screenshot.format` falls back to `png`. Keep at least one tool group enabled. Screenshot files go to `<agent-dir>/pi-browser-use-lite/screenshots` unless `screenshot.dir` is set. The `//` comments only explain, so a real file must be strict JSON.

```jsonc
{
  // Port of the local bridge the companion extension polls. Clamped to 1–65535.
  "bridge": { "port": 17318 },
  "policy": {
    "authorizeOnStart": false,                  // true = authorize at every session start
    "closeOwnTabsOnExit": true                  // close tabs Pi opened when the session ends
  },
  "input": {
    "dragSteps": 10,                            // drag interpolation steps, clamped to 1–100
    "scrollSteps": 5                            // wheel steps per scroll, clamped to 1–100
  },
  "timing": {
    "navigateTimeoutMs": 15000                  // navigation timeout in ms, clamped to 1000–120000
  },
  "output": {
    "maxElements": 80,                          // controls listed per read, clamped to 1–1000
    "refsChars": 8000,                          // read budget in chars, clamped to 500–32000
    "textChars": 4000,                          // text budget in chars, clamped to 1000–200000
    "evalChars": 4000                           // eval budget in chars, clamped to 200–32000
  },
  "screenshot": {
    "format": "png",                            // png / jpeg
    "keepNewest": 20                            // files kept in dir, clamped to 1–1000
  },
  // Capability groups. Each switch defaults to true:
  //   chrome_tab: open tabs use close
  //   chrome_act: go click hover drag type key scroll upload wait eval
  //   chrome_see: read text changes inspect console network request
  //   chrome_vision: shot
  //   chrome_cdp: cdp
  "tools": {
    "chrome_tab": { "enabled": true },
    "chrome_act": { "enabled": true },
    "chrome_see": { "enabled": true },
    "chrome_vision": { "enabled": true },
    "chrome_cdp": { "enabled": true }           // false removes raw CDP
  }
}
```

Since 0.13, `tools.*.enabled` controls capability groups as listed in the example. `tools.<id>.name` and `guidance` are still validated, but only the legacy entry uses them. Old `chrome_*` calls, tool renaming and `guidance` require loading `src/extension/legacy.ts` **instead of** the default entry.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, invariants and test seams |
| [GLOSSARY](docs/GLOSSARY.md) | One name per concept |
| [Step reference](docs/specs/0001-tool-surface.md) | Steps, arguments and limits |
| [CHANGELOG](CHANGELOG.md) | Release notes |

## Development

Test commands and prerequisites are maintained in the [repository README](../../README.md#development).

### Manual tests

Run from this package in a source checkout. Reload the unpacked companion in Vivaldi first. Keep only one browser polling. Do not use the temporary test windows during a run.

- `pnpm test:smoke` runs seven scripted browser checks without a model.
- `pnpm test:e2e` uses **real model quota**. Keep a Pi session with a connected, idle bridge open (`/chrome status`). Model selection and credentials follow the [live test setup](../../README.md#live-tests). Each task starts a fresh SDK session, runs `/chrome on`, gives the model a local URL and goal, then checks the answer and server events. No personal window is attached. The model receives the local test task and tool output.
- Select tasks with `pnpm test:e2e search newtab`. With no arguments all six run sequentially: search, duplicate, form, extract, debug, newtab. Each allows 90 seconds of model/tool work, 9 model responses and 8 calls. Reports: `.tmp/browser-e2e-*/` at the repository root. Neither live suite runs in CI or `pnpm check`.

## Credits

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome): base bridge, extension, authorize flow and CDP input layer.
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro): five-tool shape and tool-surface budget.

## License

MIT, see [LICENSE](LICENSE).
