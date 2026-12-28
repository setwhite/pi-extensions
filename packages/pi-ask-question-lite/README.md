# pi-ask-question-lite

The model asks 1–4 questions in one dialog; you answer with keys, and Esc aborts the turn.

English | [简体中文](README.zh-CN.md)

<!-- generated:docs -->
[Install](#install) · [Quick start](#quick-start) · [Usage](#usage) · [Configuration](#configuration) · [Safety and limits](#safety-and-limits) · [Troubleshooting](#troubleshooting) · [Docs](#docs) · [Development](#development)

Source: [src/index.ts](src/index.ts) · [Tests](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-ask-question-lite check`
<!-- /generated:docs -->

![pi-ask-question-lite: one ask call asking question 1 of 2, three options plus Custom, a preview on the right and the key hints on the bottom row](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-ask-question-lite/assets/cover.png)

## Install

```bash
pi install npm:pi-ask-question-lite                    # npm
pi install ./packages/pi-ask-question-lite             # local checkout
pi -e ./packages/pi-ask-question-lite/src/index.ts     # this process only
```

Requires Node `>= 22.19` and an interactive TUI. Upgrade with `pi update --extensions`, remove with `pi remove <source>`, and check the install with `pi list`.

## Quick start

Ask the model for a decision:

```text
Ask me which test runner to use, and which CI provider.
```

The dialog takes the editor slot, never the chat:

```text
Test runner | CI provider
Which test runner should the new package use?

› 1. vitest      Runs the existing suites unchanged
  2. node:test   No dependency, slower to set up
  3. + Custom…

↑↓ move · Tab switch · Enter pick · e note · Ctrl+] fold · Esc abort
```

Answer with `Enter` or `1`, then the second question. The chat gets one line per answer:

```text
Ask Test runner · CI provider
✓ Test runner: vitest
✓ CI provider: GitHub Actions
```

Press `Esc` instead and the turn ends at once: the model gets no answers and no second reply.

## Usage

### Tool

`ask`

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `questions` | array | yes | 1 to `limits.maxQuestions` questions (default 4). |
| `questions[].tabLabel` | string | no | Tab label. Defaults to `Q1`, `Q2`… |
| `questions[].question` | string | yes | The question text. Non-empty after trimming. |
| `questions[].multiSelect` | boolean | no | Default `false`. |
| `questions[].options` | array | yes | 1 to `limits.maxOptions` options (default 6). |
| `questions[].options[].label` | string | yes | Non-empty after trimming; unique within a question. |
| `questions[].options[].reason` | string | no | Why pick this. Omit when the label says it. |
| `questions[].options[].preview` | string | no | Markdown shown beside or below the options. |

A wrong type, an unknown key, an empty label or duplicate labels after trimming rejects the whole call. Options past 9 still render, but only 1–9 get digit shortcuts.

The request asks the provider to constrain arguments with a strict JSON schema when supported; other models fall back to plain tool calls.

Options with Markdown previews show beside the options on wide terminals (`ui.preview.minSideBySideWidth`) and stack below on narrow ones. `Ctrl+]` folds the panel to one line and keeps focus, answers and drafts. `Ctrl+Enter` submits answered questions and marks the rest as skipped.

### Shortcuts

| Key | Action |
| --- | --- |
| `↑` / `↓` | Move between options, `+ Custom…` and (multi select) `→ Confirm` |
| `Tab` / `Shift+Tab` / `←` / `→` | Switch question. An answered question opens on its answer, or on Confirm for multi-select |
| `1`–`9` | Pick that option (toggle in multi select) |
| `Enter` | Single select: pick and advance. Multi select: toggle the option, or finish on `→ Confirm` |
| `e` | Note on the focused option (`keys.annotate`) |
| `Ctrl+Enter` | Submit early (`keys.submitEarly`) |
| `Ctrl+]` | Collapse / expand the panel (`keys.collapse`) |
| `Esc` | Abort the turn, or leave the current editor |

## Configuration

One global read-only file: `<agent-dir>/pi-ask-question-lite/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. A missing file means all defaults. Run `/reload` or restart pi after editing.

```jsonc
{
  "tools": { "ask": { "name": "ask" } },             // tool name
  "limits": {
    "maxQuestions": 4,                               // max questions per call (integer >= 1)
    "maxOptions": 6                                  // max options per question (integer >= 2)
  },
  "ui": {
    "maxHeightRatio": 0.45,                          // dialog height share, clamped to 0.2–0.8
    "bell": true,                                    // ring once when the dialog appears
    "showHints": true,                               // draw the bottom key hint line
    "preview": { "minSideBySideWidth": 100 }         // below this width the preview stacks (integer >= 20)
  },
  "keys": {
    "annotate": "e",                                 // note editor on the focused option
    "submitEarly": "ctrl+enter",                     // submit answered, skip the rest
    "collapse": "ctrl+]"                             // collapse to one line; "off" disables
  },
  "guidance": {                                      // what the model sees; `tool-name` becomes the tool name
    "description": "Show a question form in the interactive terminal.",
    "promptSnippet": "",                             // tool-list line; empty = omitted
    "promptGuidelines": [
      "tool-name: Check code, docs, or tools first. Ask only when intent or trade-offs are unclear.",
      "tool-name: Ask independent questions together. Defer follow-ups.",
      "tool-name: Put the recommended option first.",
      "tool-name: Use `preview` when options differ in behavior."
    ]
  }
}
```

`tools.ask.name` must match `^[A-Za-z][A-Za-z0-9_]*$`. The limit keys take integers only. `ui.maxHeightRatio` clamps to 0.2–0.8 instead of failing. Empty `guidance.promptSnippet` registers no tool-list line; `tool-name` in `guidance.description` and each guideline is replaced with the tool name.

Only `keys.collapse` accepts `off`. A key is modifiers in `ctrl+shift+alt+super` order followed by one letter, digit, symbol or special key name. These keys are reserved: arrows, `Tab`, `Shift+Tab`, `Enter`, `Esc`, `Space`, `1`–`9`, and the legacy aliases `ctrl+m`, `ctrl+j`, `ctrl+i`, `ctrl+[` and `ctrl+h`. No two keys may repeat.

An error names the absolute path and one `path: reason` line per fault. These throw: invalid JSON, unknown keys, wrong types, an integer below its minimum, a tool name that fails the pattern, a malformed key, a key the dialog already uses, and a repeated key.

## Safety and limits

- The tool works only in the interactive TUI. In other modes it is withdrawn at session start and the model asks in plain text; there is no RPC, file or other fallback channel.
- `Esc` aborts the whole turn and discards partial answers. Only `Ctrl+Enter` and the multi-select `→ Confirm` row can submit a partial set.
- The extension reads its config file and never writes it. It does not persist answers; answers are returned only in the tool result.

## Troubleshooting

- **A config error appears at startup:** fix the listed `path: reason` entries or delete the file to use defaults, then reload the session.
- **The model asks in plain text instead of a dialog:** the session is not a TUI. Switch to an interactive pi session.
- **`Ctrl+Enter` acts like `Enter`:** your terminal does not report the Kitty key sequence. Change `keys.submitEarly` to a key the terminal supports.
- **A custom key is rejected:** check modifier order, reserved keys and duplicates with the three configurable keys.
- **The dialog shows no preview:** the focused option has no `preview`, or the terminal is too narrow, in which case the preview stacks below when present.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, invariants and maintenance constraints |
| [CHANGELOG](CHANGELOG.md) | Release notes |

## Development

Test commands and prerequisites are maintained in the [repository README](../../README.md#development).

## License

MIT, see [LICENSE](LICENSE).
