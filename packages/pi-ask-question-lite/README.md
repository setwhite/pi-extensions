# pi-ask-question-lite

The model asks 1–4 questions in one dialog; you answer with keys, and Esc aborts the turn.

English | [简体中文](README.zh-CN.md)

![pi-ask-question-lite: one ask call asking question 1 of 2, three options plus Custom, a preview on the right and the key hints on the bottom row](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-ask-question-lite/assets/cover.png)

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Why](#why)
- [Features](#features)
- [Usage](#usage)
- [Configuration](#configuration)
- [Docs](#docs)
- [License](#license)

## Install

```bash
pi install npm:pi-ask-question-lite                    # npm
pi install ./packages/pi-ask-question-lite             # local checkout
pi -e ./packages/pi-ask-question-lite/src/index.ts     # this process only
```

Requires Node `>= 22.19` and an interactive TUI. Outside the TUI, `ask` throws and tells the model not to retry.

Upgrade with `pi update --extensions`, remove with `pi remove <source>`.

Check the install with `pi list`:

```text
User packages:
  npm:pi-ask-question-lite
    <agent-dir>/npm/node_modules/pi-ask-question-lite
```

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

Answer the first question with `Enter` or `1`, then the second. The chat gets one line per answer:

```text
Ask Test runner · CI provider
✓ Test runner: vitest
✓ CI provider: GitHub Actions
```

Press `Esc` instead and the turn ends at once: the model gets no answers and no second reply.

## Why

- A question buried in prose gets answered by accident, and the answer is hard to parse back.
- Free-form typing is slow when the model offers three options and one is clearly better.
- A dialog that cannot be aborted leaves the model waiting on an answer you do not want to give.

## Features

One `ask` call runs in this order:

```mermaid
flowchart TD
  A["ask(questions)"] --> B["validate 1 to limits.maxQuestions questions,<br/>1 to limits.maxOptions options each"]
  B --> C["dialog takes the editor slot,<br/>height capped by ui.maxHeightRatio"]
  C --> D["answer in place:<br/>1–9 pick or toggle, Enter advance,<br/>e note, + Custom… free text"]
  D -->|Ctrl+]| E["fold to one line;<br/>keep focus, answers and drafts"]
  E --> D
  D --> F{"exit"}
  F -->|Ctrl+Enter| G["submit answered questions,<br/>rest marked skipped"]
  F -->|Esc| H["abort the turn:<br/>no answers, no second reply"]
  G --> I["chat: one line per answer;<br/>Ctrl+O expands the full result"]
```

1. **The call opens one dialog.** The model sends up to `limits.maxQuestions` questions (default 4), each with 1 to `limits.maxOptions` options (default 6). The dialog takes the editor slot, never the chat lines, and its height is capped by `ui.maxHeightRatio`.
2. **Answer in place.** Single select and multi select share the dialog. Digits `1`–`9` pick an option or toggle it in multi select, `Enter` picks and advances (or toggles; finish on Confirm), and `Tab` or arrows switch questions. Every question carries a `+ Custom…` row for free text, and `e` opens a note on the focused option.
3. **Options can carry Markdown previews.** Wide terminals show the preview beside the options (cutoff `ui.preview.minSideBySideWidth`), narrow ones stack it below.
4. **Folding keeps state.** `Ctrl+]` folds the panel to one line and keeps focus, answers and drafts; press again to expand. `Ctrl+Enter` submits the answered questions and marks the rest as skipped.
5. **Two exits.** `Esc` aborts the turn: the model gets no answers and no second reply. Otherwise the chat gets one line per answer, the call itself stays one line, and `Ctrl+O` expands the full result.
6. **Outside the TUI the tool refuses.** `ask` throws and tells the model not to retry.

## Usage

The model calls the tool and you answer in the dialog.

### Tools

`ask`

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `questions` | array | yes | 1 to `limits.maxQuestions` questions (default 4). |
| `questions[].tabLabel` | string | no | Tab label. Defaults to `Q1`, `Q2`… |
| `questions[].question` | string | yes | The question text. Non-empty after trimming. |
| `questions[].multiSelect` | boolean | no | Default `false`. |
| `questions[].options` | array | yes | 1 to `limits.maxOptions` options (default 6). |
| `questions[].options[].label` | string | yes | Non-empty after trimming. |
| `questions[].options[].reason` | string | no | Why pick this. Omit when the label says it. |
| `questions[].options[].preview` | string | no | Markdown. |

A wrong type or an unknown key at any level rejects the whole call. Options past 9 still render, but only 1–9 get digit shortcuts.

When the model supports strict tool schemas, the provider constrains arguments to this schema while generating, so a malformed call never arrives. Other models fall back to plain tool calls.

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

`tools.ask.name` must match `^[A-Za-z][A-Za-z0-9_]*$`. The limit keys take integers only. `ui.maxHeightRatio` clamps to 0.2–0.8 instead of failing.

`guidance.promptSnippet` empty registers no tool-list line. `tool-name` in `guidance.description` and in each guideline becomes the tool name.

Only `keys.collapse` accepts `off`. A key is a list of modifiers in `ctrl+shift+alt+super` order, then one letter, digit, symbol or special key name. These keys are reserved: arrows, `Tab`, `Shift+Tab`, `Enter`, `Esc`, `Space`, `1`–`9`, and the legacy aliases `ctrl+m`, `ctrl+j`, `ctrl+i`, `ctrl+[` and `ctrl+h`. No two keys may repeat.

An error names the absolute path and one `path: reason` line per fault. These cases throw: invalid JSON, an unknown key, a wrong type, an integer below its minimum, a tool name that fails the pattern, a malformed key, a key the dialog already uses, and a key that repeats another.

`keys.submitEarly` defaults to `ctrl+enter`, which only Kitty-protocol terminals report. Older terminals send a plain `\r`, so the key behaves like `Enter`. Change it when that matters.

## Docs

| Document | Content |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, dependency rules, invariants and test points |
| [GLOSSARY](docs/GLOSSARY.md) | What each term means |
| [Modules](docs/modules/) | What code cannot tell |
| [Decisions](docs/decisions/README.md) | One file per decision |
| [Spec](docs/specs/0001-pi-ask-question-lite.md) | Contract, acceptance criteria, non-goals |
| [Research](docs/research/) | Host measurements behind Esc abort and key detection |
| [Audit](docs/audit/) | Acceptance runs, one file each |
| [Todos](docs/todos/) | Implementation checklists |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## License

MIT, see [LICENSE](LICENSE).
