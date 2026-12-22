> **0.13.0 — breaking change.** The default entry now registers one tool, `browser`. Update the unpacked Chrome companion to the same version, then run `/chrome authorize on`. Use `/chrome status` to check connectivity.
>
> Batch up to 50 ordered steps per call. Example: `browser({steps:[{open:"https://example.org"},{read:""}]})`. Append `{read:"Price"}` for matching controls and lines or `{text:""}` for body text. Example interaction: `{type:"pi",at:"Search",key:"Enter"}`. On error, check progress before retrying.
>
> The five `chrome_*` tools, custom tool names and guidance below apply to the optional `src/extension/legacy.ts` entry only. Load it **instead of** the default entry if needed. The default entry still honors `tools.*.enabled` by capability.

# pi-browser-use-lite

Five `chrome_*` tools that drive the browser you are already logged into, through a local bridge.

English | [简体中文](README.zh-CN.md)

## Install

```bash
pi install npm:pi-browser-use-lite
```

Requires Node `>= 22.19` and a Chromium browser.

The companion extension ships inside the package. Load it once per browser:

1. Run `/chrome status` in pi. When the extension is missing, the reply prints the directory to load.
2. Open `chrome://extensions`, enable Developer mode, click Load unpacked and pick that directory.
3. Run `/chrome status` again. `connected: yes` means the bridge sees the extension.

Authorize the tools for the session:

```text
/chrome authorize on
```

`/chrome authorize off` hides the five tools. Other sessions, including subagents, do not inherit access. Set `policy.authorizeOnStart` to authorize new sessions by default.

## Quick start

Authorize the tools, then ask for a task that needs your session:

```text
Open the dashboard tab and read the three account balances.
```

The model lists tabs with `chrome_tab`, picks the one you named, and reads it with `chrome_see`. Every session gets its own browser window, so the tools never touch your own tabs unless you attach one of your windows with `/chrome attach`.

## Features

- **Five tools, one job each.** `chrome_act` interacts, `chrome_see` reads snapshots and logs, `chrome_tab` manages tabs, `chrome_vision` saves screenshots, `chrome_cdp` sends raw CDP.
- **Session isolation.** Each session drives its own window and target. `/chrome attach` explicitly adopts a user window; adopted tabs are never closed.
- **Trusted input.** Click and key input goes through trusted CDP events, so pages that reject synthetic events still react.
- **Result first.** Action results include change lines and new refs directly, so the model usually does not need a follow-up snapshot.
- **Capture starts at navigation.** Console and network capture begins when the page navigates, not at the first read.
- **Structured errors.** Failures carry a class, an optional hint, and whether the command ran.

## Tools

Numeric `tab` strings match IDs only. Other strings match a URL or title substring, even when displayed text is shortened.

Every `chrome_*` tool accepts optional `tab`.

### chrome_act

Argument validation lives in the executor, so invalid or mixed action fields fail before any browser command. The schema stays a flat object with types, enums and field descriptions.

| Action | Main fields | Behavior |
|---|---|---|
| `navigate` | `url`, optional `init` | Navigate and wait for load. |
| `click` | `ref` / `selector` / `label` / `x`+`y` | Trusted mouse click. |
| `hover` | `ref` / `selector` / `label` / `x`+`y` | Move the pointer. |
| `type` | `text` or `key`, optional locator, `replace`, `per_char` | Insert text or send keys; click a locator first if given. |
| `fill` | locator + `value` | Replace the field with one `Input.insertText` call. |
| `press` | `key`, optional locator | Send a key or chord such as `Ctrl+A`. |
| `drag` | `from`, `to` | Drag between two locators or coordinates. |
| `scroll` | `dx`, `dy`, optional `ref` / `selector` | Scroll and report actual movement. No coordinates. |
| `upload` | `paths`, optional `ref` / `selector` | Set files on an `input[type=file]`. No coordinates. |
| `eval` | `js`, optional `timeout` | Evaluate JavaScript and await promises. Default 30 seconds. |
| `wait` | `kind`, `value`, optional `timeout` | Wait for `selector`, `expression` or `text`. Default 15 seconds. |
| `batch` | `steps` | Run 1–50 single-action steps in order. Steps inherit `tab`, may be `optional`, cannot nest `batch`. |

Locators are `ref`, `selector`, `label` or `x`+`y` (coordinates are not allowed for `scroll` and `upload`). `label` matches an accessible name or visible text, preferring exact matches; an ambiguous label returns candidates and refs instead of acting. Shared `see` appends a snapshot after the action and accepts a mode string or `{ mode, query, selector, offset, limit }`; with `selector` it takes a separate snapshot after the action. Without `see`, a single action appends its changed element lines (with fresh refs) to the result. Batch steps keep only the change count line. A batch shares a 30-second deadline; a failed optional step is skipped, but an unknown outcome is not. A failed batch reports completed steps and the failed step, and keeps completed results. Click, type, fill and press wait for a newly opened tab to load and make it the session target.

### chrome_see

| Parameter | Notes |
|---|---|
| `mode` | `refs` (default), `text` or `changes`. |
| `query` | Case-insensitive substring; an array matches any keyword. Match controls and return a body excerpt; in `mode: text` filter body lines; for network logs filter URLs. |
| `offset`, `limit` | Page body text in `mode: text`; truncated text ends with the next offset. |
| `ref`, `selector` | Inspect one element in depth. |
| `logs` | `console` or `network`. Do not combine with snapshot fields. |
| `since` | With `logs: network`: `action` keeps requests after the last action. |
| `request` | Read one captured network request with bodies and truncation flags. |
| `clear` | Clear matching log entries after reading; requires `logs` without `request`. |

Log lists are plain text, one line per record: console lines are `level text`, network lines are `id status method shortUrl [duration] [redirected]`. An empty list says `no records`; an optional note follows on a `note:` line. Over the body budget, newer records are kept and the first line reports how many earlier records were omitted.

`refs` covers open shadow roots and same-origin frames up to three levels. Get new refs after navigation. With `query`, matched links include `href` inside the existing element budget; other elements do not. Snapshot output shows state, not input values; `type` does not echo text. Each snapshot starts with its `tab` id.

Request details, `eval` values and `chrome_cdp` results are compact JSON. Over budget, long strings are shortened first, then old array entries are dropped and the root object gets `_truncated`.

### chrome_tab

`action` is `list`, `new`, `switch` or `close`. `switch` and `close` need a nonblank `tab`; `new` takes an optional absolute HTTP(S) `url`, waits for load and returns the loaded tab. `new` and `switch` accept `see`. `list` starts with the session target and marks target and active tabs on each line.

### chrome_vision

`full` captures the whole page; otherwise captures the viewport. The file is saved under `screenshot.dir` and only its path is returned.

### chrome_cdp

`method` is required; `params` is optional and passed unchanged to the target tab.

## Commands

| Command | Effect |
|---|---|
| `/chrome authorize on` | Put the five tools into the model's tool list. |
| `/chrome authorize off` | Remove them from the tool list. |
| `/chrome attach` | Choose and confirm a user window to drive in this session. |
| `/chrome status` | Print bridge, connection, queue and session target state. |

## Configuration

Config lives at `<agent-dir>/pi-browser-use-lite/config.json`; `PI_CODING_AGENT_DIR` overrides the agent directory. Missing file means all defaults. A wrong type or unknown key fails startup and names every bad field. Unknown enums fall back to defaults; out-of-range numbers clamp. Run `/reload` after editing.

```jsonc
{
  "bridge": { "port": 17318 },
  "policy": {
    "authorizeOnStart": false,
    "closeOwnTabsOnExit": true
  },
  "input": { "dragSteps": 10, "scrollSteps": 5 },
  "timing": { "navigateTimeoutMs": 15000 },
  "output": {
    "maxElements": 80,
    "refsChars": 8000,
    "textChars": 4000,
    "evalChars": 4000
  },
  "screenshot": {
    "dir": "/home/me/.pi/agent/pi-browser-use-lite/screenshots",
    "format": "png",
    "keepNewest": 20
  },
  "tools": {
    "chrome_act": { "enabled": true, "name": "chrome_act" },
    "chrome_see": { "enabled": true, "name": "chrome_see" },
    "chrome_tab": { "enabled": true, "name": "chrome_tab" },
    "chrome_vision": { "enabled": true, "name": "chrome_vision" },
    "chrome_cdp": { "enabled": true, "name": "chrome_cdp" }
  },
  "guidance": {
    "chrome_act": {
      "description": "",
      "promptSnippet": "",
      "promptGuidelines": []
    }
  }
}
```

`guidance` overrides built-in text per tool: omit a field to keep the built-in value, `""` clears a text, `[]` clears rules. Tool names must match `^[a-z][a-z0-9_]{0,31}$`, not collide with another tool or a host tool, and at least one tool must stay enabled. `bridge.port` must match the extension's stored `bridge.port`; `host` is fixed at `127.0.0.1`. See `src/config/schema.ts` for exact ranges and defaults.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Module boundaries, dependencies, invariants and test seams |
| [Modules](docs/modules/) | Behavior and tradeoffs not obvious from code |
| [Spec](docs/specs/0001-tool-surface.md) | Tools, params, errors, result envelope, nonfunctional limits |
| [Decisions](docs/decisions/) | Why the shape is what it is |
| [Research](docs/research/) | Tool-surface cost measurements |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## Development

From the repository root:

```bash
pnpm -C packages/pi-browser-use-lite lint
pnpm -C packages/pi-browser-use-lite check:imports
pnpm -C packages/pi-browser-use-lite typecheck
pnpm -C packages/pi-browser-use-lite test
```

The end-to-end test drives a real browser. Load the extension from `packages/pi-browser-use-lite/browser-extension`, keep one Chromium browser open with that extension enabled, then run:

```bash
pnpm -C packages/pi-browser-use-lite test:e2e
```

Close every other browser that has this extension. After editing extension code without a version bump, reload the extension manually.

## Credits

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome): base bridge, extension, authorize flow and CDP input layer.
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro): five-tool shape and tool-surface budget.

## License

MIT, see [LICENSE](LICENSE).
