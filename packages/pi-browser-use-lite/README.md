# pi-browser-use-lite

Five `chrome_*` tools that drive the browser you are already logged into, through a local bridge.

English | [简体中文](README.zh-CN.md)

![pi-browser-use-lite: chrome_see pulls the post links out of the logged-in Reddit tab on the left, while the pi session on the right drives it](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-browser-use-lite/assets/cover.png)

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Why](#why)
- [Features](#features)
- [Usage](#usage)
- [Configuration](#configuration)
- [Docs](#docs)
- [Development](#development)
- [Credits](#credits)
- [License](#license)

## Install

```bash
pi install npm:pi-browser-use-lite
```

Requires Node `>= 22.19` and a Chromium browser.

The companion extension ships inside the package. Load it once per browser:

1. Run `/chrome status` in pi. When the extension is missing, the reply prints the directory to load.
2. Open `chrome://extensions`, turn on Developer mode, click Load unpacked and pick that directory.
3. Run `/chrome status` again. `connected: yes` means the bridge sees the extension.

Then authorize the tools for this session:

```text
/chrome authorize on
```

`/chrome authorize off` hides the five tools. Only `/reload` in the same session preserves the choice and target tab. Other sessions, including subagents, do not inherit access. Set `policy.authorizeOnStart` to authorize new sessions by default. Type `/chrome ` and press Tab to list the subcommands.

Check the install with `pi list`:

```text
User packages:
  npm:pi-browser-use-lite
    <agent-dir>/npm/node_modules/pi-browser-use-lite
```

Upgrade with `pi update --extensions`, remove with `pi remove <source>`. The loaded browser extension needs no reinstall.

## Quick start

Authorize the tools, then ask for something that needs your session:

```text
Open the dashboard tab and read the three account balances.
```

The model lists tabs with `chrome_tab`, picks the one you named, and reads it with `chrome_see`. Every session gets its own browser window, so the tools never touch your own tabs unless you explicitly attach one of your windows with `/chrome attach`.

The check that costs nothing is `/chrome status`: it prints one `field: value` line per field, and `connected: yes` means the bridge sees the extension. When `connected` is `no`, the reply also prints the directory to load and the three install steps.

## Why

- A fresh headless browser is logged out of everything, so it cannot see the page you actually want read.
- Copying cookies into a scripted browser hands your session to a second process.
- Screenshot-only automation cannot click a button that only reacts to trusted input, and cannot read the network or console.

## Features

A session runs through these steps:

```mermaid
flowchart TD
  A["/chrome authorize on<br/>or policy.authorizeOnStart: true"] --> B["five chrome_* tools<br/>join the model's tool list"]
  B --> C["tool call: act / see / tab / vision / cdp"]
  C --> D["this session's own window and target<br/>(plus a user window you explicitly attach)"]
  D --> E["local bridge; the Chrome extension<br/>picks the command up by polling /next"]
  E --> F["the action runs in the page"]
  F --> G["result, or error with class and optional hint"]
  G --> C
  F --> H["navigate starts console<br/>and network capture"]
  E --> I["session ends: close own tabs<br/>if policy.closeOwnTabsOnExit"]
```

1. **Authorize the tools.** The five tools are inactive by default. `/chrome authorize on` puts them into the model's tool list and `/chrome authorize off` removes them again.
2. **Each session drives its own window.** The session gets its own browser window and target, separate from your own tabs; the tools never touch the tabs you opened unless you run `/chrome attach` and confirm a window. The session can then drive the HTTP(S) tabs in that window, including tabs opened there later, and switch between them with `chrome_tab`. Run `/chrome attach` again to move to another window. When the session ends, the tabs this session opened are closed if `policy.closeOwnTabsOnExit` is true (the default). Your tabs are only released and never closed.
3. **A call crosses the local bridge.** The pi extension posts a command to the bridge; the companion Chrome extension picks it up by polling `/next` and dispatches it to the page. Commands can queue for up to 120 seconds. The execution timeout starts at pickup.
4. **Five tools, one job each.** `chrome_act` interacts (navigate, click, type, fill, press, hover, drag, scroll, upload, eval, wait, batch), `chrome_see` reads snapshots (with text search and paging) and console or network logs (filterable to the last action), `chrome_tab` lists, opens, switches and closes tabs, `chrome_vision` saves a screenshot under `screenshot.dir` and returns its path, and `chrome_cdp` sends raw CDP calls.
5. **Input is trusted; reads are not emulated.** Click and key input goes through trusted CDP events, so pages that reject synthetic events still react. The window opens unfocused; when a click or key targets a hidden page, the extension turns on focus emulation so Chrome accepts it without raising the window. Reads never enable it. Scroll reports actual movement. Visible tabs correct short wheel movements; hidden tabs scroll directly and verify the position in up to three attempts. Refs check control identity and draft state before acting, so a replaced row or user-edited field fails instead of clicking the wrong element or overwriting input.
6. **Capture starts at navigation.** Console and network capture begins when the page navigates, not at the first read.
7. **Check the action result first.** A failed follow-up snapshot does not undo a successful action. Errors include a `hint` only when there is a specific next step; timeouts say whether the command never ran or its outcome is unknown. `/chrome status` prints the bridge and session state, including `connected: yes` when the extension is polling.

## Usage

### Tools

Numeric `tab` strings match IDs only. Use other strings to match a URL or title, even when the displayed text is shortened.

`chrome_act({ action, ... })`

| Parameter | Type | Required | Applies to | Description |
|---|---|---|---|---|
| `action` | string | yes | all | `navigate`, `click`, `type`, `fill`, `press`, `hover`, `drag`, `scroll`, `upload`, `eval`, `wait`, `batch`. |
| `tab` | string | no | all | Tab id, URL substring or title substring. Blank optional tabs count as omitted. The default is this session's target. |
| `see` | string | no | all | Append a snapshot after the action: `refs`, `text`, `changes` or `full`. `changes` is the cheapest. |
| `url` | string | yes for `navigate` | `navigate` | Absolute http(s) URL. |
| `init_script` | string | no | `navigate` | Script to run before the new document loads. |
| `ref` `selector` `x`+`y` | string / string / number | required for `click`, `hover` and single `fill`; optional for `type`, `press` | `click`, `hover`, `fill`, `type`, `press` | Use a fresh ref, CSS selector or viewport CSS pixels. `type`/`press` click first if given a locator. |
| `ref` or `selector` | string | no | `scroll`, `upload` | Target a scrollable container or file input. Omit for the document or a single file input. |
| `text` | string | no | `type` | Text to type. `type` needs `text` or `key`. |
| `perCharacter` | boolean | no | `type` | Send key events per character. By default, `type` and `fill` insert each nonempty value in one `Input.insertText` call. |
| `replace` | boolean | no | `type` | Clear the field before typing. |
| `fields` | array | for multi-field `fill` | `fill` | `{ ref?, selector?, x?, y?, value }` per field; or use top-level locator + `value` for one field. |
| `value` | string | with single-locator `fill`, and for `wait` | `fill`, `wait` | Fill text, or what to wait for: selector, JS expression or text substring. |
| `key` | string | yes for `press` | `type`, `press` | Key or chord. `type` sends it after text; `press` sends it alone. |
| `from`, `to` | object | yes for `drag` | `drag` | Each is `{ ref }`, `{ selector }` or `{ x, y }` in viewport CSS pixels. |
| `dx` `dy` | number | no | `scroll` | Scroll delta in CSS pixels; default 0. Positive `dy` scrolls down, positive `dx` scrolls right. |
| `paths` | string[] | yes for `upload` | `upload` | Absolute paths. Choose the input when there is more than one. |
| `js` | string | yes for `eval` | `eval` | JavaScript awaited in the page, so it may return a promise. |
| `kind` | string | yes for `wait` | `wait` | `selector`, `expression` or `text`. |
| `timeout_ms` | integer | no | `wait`, `eval` | Condition wait (default 15000) or page evaluation including promises (default 30000). Not a sleep. |
| `steps` | array | yes for `batch` | `batch` | 1–50 single-action objects, such as `{ action: "click", ref: "e1" }`. Steps inherit `tab` if omitted. No nested batch. A failure stops the batch unless the step is `optional`. |

A batch shares a 30-second deadline. A codemode `timeout_ms`, if set, limits the whole script independently. Timing out does not roll back page effects and reports an unknown outcome; `optional` does not skip such a step, so inspect the page before retrying. Use `see` to inspect the result without another tool call.

`chrome_see({ mode?, ... })`

Use `refs` to find controls, `text` to read, `changes` to compare with the last snapshot, and `full` for context. Refs cover open shadow roots and same-origin frames up to three levels deep. Get new refs after navigation. Fields show state rather than raw values; `type` does not echo its input. In `text` mode, `query` filters by line and `offset`/`limit` page long output; a truncated result ends with the next offset. In network logs, `since: "action"` keeps only requests observed after the last action.

| Parameter | Type | Required | Description |
|---|---|---|---|
| `mode` | string | no | `refs` (default), `text`, `changes` or `full`. |
| `query` | string | no | Search controls by label, text, tag, role or type. With `mode: "text"`, filter body lines. With `logs: "network"`, filter by case-insensitive URL substring. |
| `offset` `limit` | integer | no | `mode: "text"` only: read a body slice. Default `limit` is `output.textChars`. |
| `since` | string | no | `logs: "network"` lists only: `"action"` keeps requests observed after the last action. |
| `ref` | string | no | Ref to inspect in depth. |
| `selector` | string | no | CSS selector to inspect instead of a ref. |
| `logs` | string | no | `console` or `network`. Only network lists accept `query`; omit other snapshot fields. |
| `request_id` | string | no | Read one network request with its captured bodies. Do not combine with snapshot fields. |
| `clear` | boolean | no | Clear only matching entries after reading. Requires `logs` without `request_id`. |
| `tab` | string | no | Tab id, URL substring or title substring. |

Log lists return JSON with `records` and an optional `note`. Network lists omit headers and bodies. Use `request_id` for captured text bodies and truncation flags. Logs, eval values and CDP results stay valid JSON: compact first, shorten long strings, then drop the oldest array entries. The root object gets `_truncated` when entries are dropped.

`chrome_tab({ action, tab?, url? })`

| Parameter | Type | Required | Description |
|---|---|---|---|
| `action` | string | yes | `list`, `new`, `switch` or `close`. `switch` sets the session's default target. |
| `tab` | string | for `switch`, `close` | Nonblank tab id, URL substring or title substring. |
| `url` | string | no | Absolute http(s) URL for `new`; omit it to open a blank tab. |

`chrome_vision({ full_page?, tab? })`

| Parameter | Type | Required | Description |
|---|---|---|---|
| `full_page` | boolean | no | Capture the whole page instead of the viewport. |
| `tab` | string | no | Tab id, URL substring or title substring. |

The image is saved under `screenshot.dir` and the result carries the path; read that path to see the picture.

`chrome_cdp({ method, params?, tab? })`

| Parameter | Type | Required | Description |
|---|---|---|---|
| `method` | string | yes | CDP method name, such as `Page.getLayoutMetrics`. |
| `params` | any | no | Parameters passed to the method unchanged. |
| `tab` | string | no | Tab id, URL substring or title substring. |

The CDP result comes back unchanged, cut at `output.evalChars`.

### Commands

| Command | Effect |
|---|---|
| `/chrome status` | Print the bridge and session state. |
| `/chrome authorize on` | Put the five tools into the model's tool list. |
| `/chrome authorize off` | Take them out again. |
| `/chrome attach` | Pick and confirm a user window with HTTP(S) tabs to drive in this session. Run again to switch to another window; your tabs are never closed. |

`/chrome status` prints these fields:

| Field | Meaning |
|---|---|
| `host` | pi host version this extension runs in. |
| `extension` | Companion extension version, or `not connected`. |
| `authorized` | `on` or `off` for this session. |
| `bridge` | Bridge mode. |
| `port` | Port the bridge listens on. |
| `connected` | `yes` when the extension is polling the bridge. |
| `queued` | Commands waiting for an answer. |
| `target` | Tab id of this session's automation target, or `none`. |

## Configuration

One JSON file: `<agent-dir>/pi-browser-use-lite/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. Run `/reload` or restart pi after editing the config. Without the file every value is the default.

A wrong type or an unknown key fails startup and names every bad field at once. An unknown enum value falls back to the default, and an out-of-range number clamps to the nearest bound. The comments below only explain, so a real file must be strict JSON.

**Minimal configuration**: nothing. All five tools work on the defaults.

```json
{}
```

**Full example**: every key follows with its default and when to change it.

```jsonc
{
  // The local bridge. The extension polls the same port, kept in its own
  // chrome.storage.local under "bridge.port": change both sides together
  "bridge": { "port": 17318 },

  // Session rules
  "policy": {
    "authorizeOnStart": false,  // true = the tools work without /chrome authorize on
    "closeOwnTabsOnExit": true  // close the tabs this session opened when the session ends; false keeps them open
  },

  // Input and timing
  "input": {
    "dragSteps": 10,            // mouse moves between press and release
    "scrollSteps": 5            // wheel events per visible-page scroll
  },
  "timing": { "navigateTimeoutMs": 15000 },  // wait for the load event; the navigate call gets this plus 2s

  // Model-visible output
  "output": {
    "maxElements": 80,          // snapshot element cap
    "refsChars": 8000,          // character budget for the element list in see mode=refs/full; the rest is dropped with a hint
    "textChars": 18000,         // body text cap in see mode=text; longer output is paged with nextOffset
    "evalChars": 4000           // cap for values chrome_act eval and chrome_cdp return; long JSON is pruned, not chopped
  },

  // Screenshots
  "screenshot": {
    "dir": "/home/me/.pi/agent/pi-browser-use-lite/screenshots",  // defaults to <agent-dir>/pi-browser-use-lite/screenshots; created on first use
    "format": "png",            // png | jpeg
    "keepNewest": 20            // older screenshots in that directory are deleted
  },

  // Tool switches and names. Keep at least one enabled; a name must match ^[a-z][a-z0-9_]{0,31}$, differ from the other four, and not repeat a host tool name
  "tools": {
    "chrome_act": { "enabled": true, "name": "chrome_act" },
    "chrome_see": { "enabled": true, "name": "chrome_see" },
    "chrome_tab": { "enabled": true, "name": "chrome_tab" },
    "chrome_vision": { "enabled": true, "name": "chrome_vision" },
    "chrome_cdp": { "enabled": true, "name": "chrome_cdp" }
  },

  // Override the built-in prompts per tool. "" clears description or promptSnippet; [] adds no rules.
  // Rules are sentences: the tool name prefix is added for you, so a rename keeps them correct
  // Model-visible copy, per tool. Omit a field to keep the built-in text; "" clears a text and [] clears the rules. The values below are the built-ins, so keeping them changes nothing.
  "guidance": {
    "chrome_act": {
      "description": "Interact with the user's browser.",
      "promptSnippet": "",
      "promptGuidelines": [
        "Confirm before destructive actions.",
        "Use refs from the latest snapshot.",
        "Filter eval results. Output over output.evalChars is truncated."
      ]
    },
    "chrome_see": {
      "description": "Read a page snapshot or browser logs.",
      "promptSnippet": "",
      "promptGuidelines": [
        "To click by label, find the control with query. Use the matching ref.",
        "Use changes to compare with the last snapshot."
      ]
    },
    "chrome_tab": {
      "description": "Manage this session's tabs.",
      "promptSnippet": "",
      "promptGuidelines": [
        "Switch or close only tabs the user named.",
        "Reuse the ID from list or an opened line."
      ]
    },
    "chrome_vision": {
      "description": "Save a screenshot and return its path.",
      "promptSnippet": "",
      "promptGuidelines": ["Read the returned image path."]
    },
    "chrome_cdp": {
      "description": "Send a CDP command. Long output is truncated.",
      "promptSnippet": "",
      "promptGuidelines": ["Prefer high-level tools."]
    }
  }
}
```

Every key is optional. `src/config/schema.ts` holds the ranges and the defaults.

**Changing the bridge port.** Both sides must use the same port.

1. Set `bridge.port` in this file, then run `/reload` or restart pi.
2. Open `chrome://extensions`, click the service worker link on pi-browser-use-lite and run `chrome.storage.local.set({ "bridge.port": 18000 })` in that console.
3. Reload the extension.

The extension writes the default port to `bridge.port` on first install, so the key is already there. When the stored value is missing or not a port number, the extension falls back to `17318`. Change only one side and the extension polls an address nothing listens on, so every tool fails with `extension_missing`.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Module boundaries, dependency direction, invariants and test points |
| [GLOSSARY](docs/GLOSSARY.md) | One name per concept |
| [Modules](docs/modules/) | What code cannot tell |
| [Spec](docs/specs/0001-tool-surface.md) | Tools, params, error classes, result envelope |
| [Research](docs/research/) | Tool-surface cost measurements |
| [Decisions](docs/decisions/) | Why the shape is what it is |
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

Close every other browser that has this extension. Two copies poll the same bridge, and the commands go to whichever copy asks first.

The extension reloads itself when the bridge reports a different version. After editing extension code without a version bump, reload it by hand on the extensions page.

## Credits

| Project | Borrowed |
|---|---|
| [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome) | The base of this package: pi-chrome v0.15.57, trimmed. The local bridge, the Chrome extension, the `/chrome` authorize flow and the CDP input layer come from it |
| [dondai44423/bladebro](https://github.com/dondai44423/bladebro) | The 5-tool decision and the tool-surface size guard. The chain differs: it starts its own Chromium, this package uses your browser |

Both projects are open source. This package builds on them; thanks to the authors.

## License

MIT, see [LICENSE](LICENSE).
