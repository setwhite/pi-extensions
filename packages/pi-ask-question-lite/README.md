# pi-ask-question-lite

English | [简体中文](README.zh-CN.md)

![pi-ask-question-lite: one ask call asking question 1 of 2, three options plus Custom, a preview on the right and the key hints on the bottom row](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-ask-question-lite/assets/cover.png)

By default the model asks 1–4 questions with 2–6 options each, and you answer with one keystroke. Esc aborts the whole turn: the model gets no answers and no second reply. The package has no runtime dependencies.

## Features

- Single select: `Enter` picks the focused option; a digit picks that option. Both move to the next unanswered question.
- Multi select: `Enter` toggles the focused option; a digit toggles that option. Walk down to `→ Confirm` and press `Enter` to finish the question.
- Every question has a `+ Custom…` row for free text. `Shift+Enter` adds a newline, `Enter` confirms.
- The focused row is marked with `›`. The hint line lists only the keys the current mode can use, and `ui.showHints: false` hides it.
- `e` opens a note on the focused option. Single select keeps one note for the selected option; multi select keeps one note per option and drops it when you uncheck that option.
- `Ctrl+Enter` submits the answered questions and marks the rest as skipped.
- `Esc` aborts. The turn ends at once and the model gets no answers.
- The tab bar labels each question with its `title` (or `Q1`, `Q2`…) and highlights the active one. The full `question` always renders below, wrapped to width.
- `Ctrl+]` collapses the panel to one line with progress; press it again to expand. Focus, answers and drafts stay. Change it with `keys.collapse`, or set `off` to disable.
- An option can carry a `preview` in Markdown. Wide terminals show it beside the options, narrow ones stack it below.
- In the chat, the call line is `Ask <title1 · title2>`. Each question gets one `✓ <title>: <answer>` line, with a note written as `<label> (note: …)`; skipped questions are dim `skipped`. `Ctrl+O` expands a result into full questions with per-option lines.
- The dialog takes the editor slot, never the chat. Height is capped by `ui.maxHeightRatio`.

## Install

```bash
pi install npm:pi-ask-question-lite              # npm
pi install /path/to/pi-ask-question-lite         # local checkout
pi -e /path/to/pi-ask-question-lite/src/index.ts # this process only
```

Requires Node `>= 22.19` and an interactive TUI. Outside the TUI, `ask` throws and tells the model not to retry.

Upgrade with `pi update --extensions`, remove with `pi remove <source>`.

## Usage

The model calls the tool and you answer in the dialog.

### Tools

`ask`

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `questions` | array | yes | 1 to `limits.maxQuestions` questions (default 4). |
| `questions[].title` | string | no | Short label for the question tab. Defaults to `Q1`, `Q2`… |
| `questions[].question` | string | yes | The question text. Non-empty after trimming. |
| `questions[].multiple` | boolean | no | Allow more than one selection. Default `false`. |
| `questions[].options` | array | yes | 2 to `limits.maxOptions` options (default 6). |
| `questions[].options[].label` | string | yes | Option label. Non-empty after trimming. |
| `questions[].options[].detail` | string | no | One line of context under the label. |
| `questions[].options[].preview` | string | no | Markdown shown beside the option. |

A wrong type or an unknown key at any level rejects the whole call. Options past 9 still render, but only 1–9 get digit shortcuts.

### Shortcuts

| Key | Action |
| --- | --- |
| `↑` / `↓` | Move between options, `+ Custom…` and (multi select) `→ Confirm` |
| `Tab` / `Shift+Tab` / `←` / `→` | Switch question |
| `1`–`9` | Pick that option (toggle in multi select) |
| `Enter` | Single select: pick and advance. Multi select: toggle the option, or finish on `→ Confirm` |
| `e` | Note on the focused option (`keys.annotate`) |
| `Ctrl+Enter` | Submit early (`keys.submitEarly`) |
| `Ctrl+]` | Collapse / expand the panel (`keys.collapse`) |
| `Esc` | Abort the turn, or leave the current editor |

## Configuration

One global file: `<agent-dir>/pi-ask-question-lite/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. The extension only reads the file, never writes it. A missing file means all defaults.

Run `/reload` or restart pi after editing the config.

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
    "description": "Ask structured questions when user intent or trade-offs are unclear.",
    "promptSnippet": "",                             // tool-list line; empty = omitted
    "promptGuidelines": [
      "tool-name: Check code, docs, or tools first; only ask when user intent or trade-offs are unclear.",
      "tool-name: Ask only independent questions together; defer follow-ups that depend on earlier answers.",
      "tool-name: Put the recommended option first, keep `label` short, and explain trade-offs in `detail`.",
      "tool-name: Put concrete examples, code, or layouts in `preview` when options differ in behavior.",
      "tool-name: Set `multiple: true` only when choices are not mutually exclusive."
    ]
  }
}
```

`tools.ask.name` must match `^[A-Za-z][A-Za-z0-9_]*$`. The limit keys take integers only. `ui.maxHeightRatio` clamps to 0.2–0.8 instead of failing.

`guidance.promptSnippet` empty registers no tool-list line. `tool-name` in `guidance.description` and in each guideline becomes the tool name.

Only `keys.collapse` accepts `off`. A key is modifiers in `ctrl+shift+alt+super` order, then one letter, digit, symbol or special key name. Keys the dialog already uses are reserved: arrows, `Tab`, `Shift+Tab`, `Enter`, `Esc`, `Space`, `1`–`9`, plus the legacy aliases `ctrl+m`, `ctrl+j`, `ctrl+i`, `ctrl+[` and `ctrl+h`. No two keys may repeat.

An error names the absolute path and one `path: reason` line per fault. These cases throw: invalid JSON, an unknown key, a wrong type, an integer below its minimum, a tool name that fails the pattern, a malformed key, a key the dialog already uses, and a key that repeats another.

`keys.submitEarly` defaults to `ctrl+enter`, which only Kitty-protocol terminals report. Older terminals send a plain `\r`, so the key behaves like `Enter`. Change it when that matters.

## Docs

| Document | Content |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, dependency rules, test seams |
| [GLOSSARY](docs/GLOSSARY.md) | What each term means |
| [Decisions](docs/decisions/README.md) | One file per decision |
| [Spec](docs/specs/0001-pi-ask-question-lite.md) | Contract, acceptance criteria, non-goals |
| [Research](docs/research/) | Host measurements behind Esc abort and key detection |
| [Audit](docs/audit/) | Acceptance runs, one file each |
| [Todos](docs/todos/) | Implementation checklists |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## License

MIT, see [LICENSE](LICENSE).
