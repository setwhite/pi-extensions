# pi-browser-use-lite

English | [简体中文](README.zh-CN.md)

Use one `browser` call to open a tab, interact and read the result in your Chromium browser.

Requires Node `>= 22.19` and a Chromium browser.

## Setup

1. Run `pi install npm:pi-browser-use-lite`, then restart Pi.
2. Run `/chrome status`. In `chrome://extensions`, enable **Developer mode** and **Load unpacked** from the printed directory. After upgrading, reload the matching companion.
3. Check for `connected: yes`, then run `/chrome authorize on` for this session. Revoke with `/chrome authorize off`.

Pi uses its own window by default. `/chrome attach` lets you select and confirm an existing window. This grants access to **all HTTP(S) tabs in that window, including future tabs**, not just the active page. Only attach a window you trust Pi to control.

## One call, several steps

```js
browser({ steps: [
  { open: "https://example.org" },
  { text: "Example Domain" }
] })
```

- `open` creates a tab. `go` navigates the current target. Neither returns page content automatically.
- Append `{read:""}` for controls, `{read:"Price"}` for matching controls and lines, or `{text:""}` for body text.
- Submit with `{type:"pi",at:"Search",key:"Enter"}`. For asynchronous results, add `{wait:"Results"}` before reading.
- Use a unique label, `@ref` or `css:selector` to click. Ambiguous labels return candidates. A failure stops the batch without undoing completed steps. Check progress before retrying.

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

## Credits

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome): base bridge, extension, authorize flow and CDP input layer.
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro): five-tool shape and tool-surface budget.

## License

MIT, see [LICENSE](LICENSE).
