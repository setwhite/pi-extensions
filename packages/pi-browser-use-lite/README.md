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

Each step is an array, `[verb, ...args]`. Steps run in order:

```js
browser({ steps: [
  ["open", "https://example.org"],
  ["text", "Example Domain"]
] })
```

| Goal | Steps |
|---|---|
| List controls, or find them by name or row text | `["read"]`, `["read","Jane Doe"]` |
| Search body text | `["text",["Price","Stock"]]` |
| Replace, submit, wait for the result | `["type","Search","pi","Enter",true]`, `["wait","Results",5000]` |
| Click and follow a new tab | `["click","View report"]`, `["tabs"]` |
| Click, then check requests and errors | `["click","Sync"]`, `["network","api",true]`, `["console"]` |

- Target a control by exact label, `@ref` or `css:selector`. Ambiguous labels return candidates.
- Invalid arguments run no steps and show the correct form. A runtime failure stops the batch without undoing completed actions.
- If a submission has an unknown outcome, the page must be read before any further input, to prevent a double submit.

See the [step reference](docs/specs/0001-tool-surface.md) for all steps, arguments and limits.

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

Both suites join a running Vivaldi. They never start a browser and do not run in CI. Reload the companion first, keep one Pi session open and check `/chrome status`. Leave the temporary windows alone during a run.

- `pnpm test:smoke`: seven scripted checks, no model.
- `pnpm test:e2e`: uses **real model quota**, see [live tests](../../README.md#live-tests) for model setup. It checks both the answer and server events. Tasks replay real requests (find my article, read a video's comments, find a coupon in the mail) on local replicas of heavy sites; names are in [site.ts](test/e2e/site.ts). Run selected ones with `pnpm test:e2e mail order`. Four run at once; change that with `--jobs`, and use `--repeat 3` to compare versions. Each allows 180 seconds of model/tool work, 19 model responses and 18 calls. Reports and `summary.json` go to `.tmp/browser-e2e-*/` at the repository root. From inside an agent, run it in the background and poll: a call that blocks for over five minutes can expire the prompt cache.

## Credits

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome): base bridge, extension, authorize flow and CDP input layer.
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro): five-tool shape and tool-surface budget.

## License

MIT, see [LICENSE](LICENSE).
