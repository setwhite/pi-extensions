# pi-browser-use-lite

Use one `browser` call to open a tab, interact and read the result in your Chromium browser.

English | [简体中文](README.zh-CN.md)

<!-- generated:docs -->
[Setup](#setup) · [One call, several steps](#one-call-several-steps) · [Configuration](#configuration) · [Docs](#docs) · [Development](#development)

Source: [src/index.ts](src/index.ts) · [Tests](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-browser-use-lite check`
<!-- /generated:docs -->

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
| Pick from a dropdown, native or custom | `["type","City","Tokyo"]` |
| Answer a confirm or prompt | `["click","Delete"]`, `["dialog",true]` |
| Look at the page | `["shot"]` |

- Blank lines separate text blocks. Filtering by ID can include context from the same short record. If the page has no clear grouping, don't assume the next line belongs to that ID.
- Target a control by exact label, `@ref` or `css:selector`. Ambiguous labels return candidates. `"Edit | SO-9"` names a control together with its row.
- Cross-origin iframes are read and operated like the rest of the page.
- Alerts are accepted and quoted in the result. A finished download returns its file path. A screenshot goes straight to models that accept images.
- Invalid arguments run no steps and show the correct form. A runtime failure stops the batch without undoing completed actions.
- If an input loses its reply, its immediate check fails, or the batch drops the check from its output, run `["read"]` or another check in a separate call before further input. A completed click does not prove the submission succeeded.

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
  //   chrome_act: go click hover drag type key scroll upload dialog wait eval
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

`tools.*.enabled` controls capability groups as listed in the example. Earlier versions also accepted `tools.<id>.name` and `guidance` for the five `chrome_*` tools. Those tools are gone, so remove both fields.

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

These tests start a throwaway headless Edge or Chromium with its own profile, bridge port and copy of the companion. Your own browser is not touched. Set `PI_E2E_BROWSER` to an executable if none is found. Regular Chrome no longer loads extensions from the command line.

- `pnpm test:smoke` exercises local pages without a model.
- `pnpm test:e2e` uses a [live model](../../README.md#live-tests) on [local replicas](test/e2e/site.ts), checking answers and actual operations. Select tasks with e.g. `pnpm test:e2e mail order`.
- `pnpm test:e2e --public` visits [public sites](test/e2e/public.ts) sequentially by default. Use `--public bili` for Bilibili alone. Answers need page evidence and independent reference data. No logins, downloads or bypassing challenges. Page content goes to the model provider.
- Model runs consume quota. Each allows 180 seconds of model/tool work, 19 model responses and 18 calls. Set concurrency with `--jobs` and rounds with `--repeat`. Redact prompts, answers, tool traces and usage in the repository's `.tmp/browser-e2e-*/` before sharing.

## Credits

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome): base bridge, extension, authorize flow and CDP input layer.
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro): five-tool shape and tool-surface budget.

## License

MIT, see [LICENSE](LICENSE).
