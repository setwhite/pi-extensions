# pi-todo-lite

The model keeps one ordered task table in a corner overlay, outside the chat lines.

English | [简体中文](README.zh-CN.md)

> Author's note: a strong model spends extra tool-call turns on this extension. Skip it if cost matters.

![pi-todo-lite: the Todo table in a corner overlay, next to a running tool call](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-todo-lite/assets/cover.png)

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
pi install npm:pi-todo-lite                  # npm
pi install ./packages/pi-todo-lite           # local checkout
pi -e ./packages/pi-todo-lite/src/index.ts   # this process only
```

Requires Node `>= 22.19`. The package has no runtime dependencies. Upgrade with `pi update --extensions`, remove with `pi remove <source>`.

Check the install with `pi list`:

```text
User packages:
  npm:pi-todo-lite
    <agent-dir>/npm/node_modules/pi-todo-lite
```

## Quick start

Ask for a plan in any session:

```text
Record three tasks with todo: write the README, run the tests, tag the release. Mark the second in progress.
```

The table appears in the top-right corner after the call, and the chat keeps its lines:

```text
Todo 0/3 · 1 doing
[ ] Write the README
[-] Run the tests
[ ] Tag the release
```

Press `alt+t` to fold it to one line, `alt+t` again to expand. The table replays after compaction, a branch switch or `--continue`.

## Why

- A plan written into the chat scrolls away, so the model loses it after a few tool calls.
- A plan kept in a file costs a write and a read per change.
- The table has to survive compaction, a branch switch and `--continue` without the model re-sending it.

## Features

One `todo(tasks)` call runs this path:

```mermaid
flowchart TD
  A["todo(tasks)"] --> B{"valid whole table?"}
  B -->|no| B1["reject the whole call,<br/>keep the old table"]
  B -->|yes| C["append snapshot, then replace the table"]
  C --> D{"ui.mode"}
  D -->|overlay (default)| E["corner overlay, never takes focus"]
  D -->|status| F["one footer line"]
  E --> G["alt+t folds to one line;<br/>narrow terminal leaves one footer line"]
  F --> H["alt+t opens the full table"]
  C --> I["lifecycle.onFinish;<br/>replay after compact, tree switch, --continue"]
```

1. **The model submits the whole table.** There is one tool, `todo(tasks)`. A bad type, an unknown key, a bad task or a limit overflow fails the whole call and leaves the old table untouched; `tasks: []` clears it.
2. **A valid call replaces the table.** The snapshot is appended first; only then does the in-memory table change. On restore, the last valid snapshot wins.
3. **The table renders by `ui.mode`.** `overlay` (the default) puts it in a corner overlay that never takes keyboard focus; `status` writes one footer line and shows the full table only on `alt+t`. Unfinished tasks claim the available lines first, completed ones fill what is left, and the display keeps table order; lines past `ui.widget.maxLines` collapse into `+N more`.
4. **The overlay yields on narrow terminals.** Below `ui.overlay.minTerminalWidth` only one footer line remains. `alt+t` folds the overlay to one line (header plus the first in-progress task) and expands it again without touching the data.
5. **A finished table follows `lifecycle.onFinish`.** `clear` (the default) clears it when you send the next message after every task is done; `model` leaves clearing to the model; `keep` keeps the table until a command or the next call. The table replays after compaction, a branch switch or `--continue`.
6. **Four commands work on the same table.** `/todos` shows it, `/todos clear` empties it, `/todos export` writes a Markdown checklist without overwriting an existing file, and `/todos import <file>` replaces an empty table from a checklist.

## Usage

### Tools

`todo`

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | array | yes | The whole table, at most `plan.maxTasks` tasks (default 20). `[]` clears the table. |
| `tasks[].content` | string | yes | Task text, one line, trimmed and non-empty. |
| `tasks[].status` | string | yes | `pending`, `in_progress` or `completed`. |

`content` rejects control characters, line separators and invisible (zero-width) characters, and may be at most `plan.maxSubjectChars` characters (default 120, counted as code points). `plan.requireSingleInProgress: true` allows only one `in_progress` task per call.

A wrong type, an unknown key, a table over the limit, a bad task or an item that is not an object fails the whole call. The table stays as it was.

### Commands

| Command | Action |
| --- | --- |
| `/todos` | Show the table as a notification. |
| `/todos clear` | Clear the table. |
| `/todos export` | Write the table to `commands.export.dir` as a Markdown checklist. |
| `/todos import <file>` | Replace the table with a Markdown checklist. Needs an empty table. |

`/todos export` names the file from `commands.export.fileNamePattern`; `{timestamp}` becomes `YYYYMMDD-HHmm`. If the name is taken, it retries `stem-2.md`, `stem-3.md`… up to 100 names, then reports an error. It never overwrites an existing file. A pattern that produces an empty name, `.`, `..` or a path separator fails the export.

`/todos import <file>` reads `- [ ]` and `- [x]` lines: `x` becomes `completed`, any other mark becomes `pending`. Other lines are ignored. The table must be empty; run `/todos clear` first.

`/todos` completes its arguments. Start typing `clear`, `export` or `import` and the list pops up. Press Tab to take the entry. After `/todos import `, the list shows the files and directories in the session directory. A directory ends with `/`. A path with spaces gets quotes.

Another extension may register `/todos` too, for example `@ssk_dev/rpiv-todo-lean`. Remove one of them. The tool name is configurable; the command name is not.

### Shortcuts

| Key | Action |
| --- | --- |
| `alt+t` | `overlay` mode: fold the overlay to one line, press again to expand. `status` mode: open or close the table. |
| `q` / `Esc` | Close the popped-up table (`status` mode). |

`alt+t` is the default of `ui.shortcut.toggle`. Set it to `off` to register no key.

## Configuration

One global file: `<agent-dir>/pi-todo/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. The directory is `pi-todo`, not the package name. The extension only reads the file, never writes it. A missing file means all defaults.

Run `/reload` or restart pi after editing the config.

```jsonc
{
  "tools": { "todo": { "name": "todo" } },           // tool name
  "plan": {
    "maxTasks": 20,                                  // max tasks per table, clamped to 1–200. More tasks fail the call
    "maxSubjectChars": 120,                          // max characters per task, clamped to 20–400
    "requireSingleInProgress": false                 // true = only one in_progress task
  },
  "ui": {
    "mode": "overlay",                               // overlay (corner table) / status (one footer line)
    "widget": {
      "enabled": true,                               // draw the table at all
      "maxLines": 9,                                 // max lines, clamped to 3–10
      "showCompleted": true,                         // list completed tasks individually
      "header": "Todo {done}/{total} · {doing} doing", // header template: {done} {total} {doing}
      "glyphs": { "pending": "[ ]", "inProgress": "[-]", "completed": "[x]" }, // per-status glyphs
      "completedStyle": "strikethrough"              // strikethrough / dim / plain
    },
    "overlay": {
      "anchor": "top-right",                         // top-left … bottom-right (nine anchors)
      "width": 36,                                   // columns, or a percentage like "40%" (at most "100%")
      "minTerminalWidth": 100,                       // narrower than this: hide, keep one footer line
      "margin": { "top": 1, "right": 2, "bottom": 3, "left": 1 } // insets from the terminal edge
    },
    "shortcut": { "toggle": "alt+t" }                // fold key like alt+t or ctrl+shift+p. off = don't register
  },
  "lifecycle": { "onFinish": "clear" },              // model / keep / clear
  "commands": {
    "todos": { "enabled": true },                    // /todos
    "export": {
      "enabled": true,                               // /todos export
      "dir": "",                                     // output dir, empty = project root
      "fileNamePattern": "todo-{timestamp}.md"       // file name template. Retries with -2, -3…; never overwrites
    },
    "import": { "enabled": true }                    // /todos import <file>
  },
  "guidance": {                                      // what the model sees. Per-key override, empty values included
    "description": "Replace the session's todo list.", // tool description. Empty = empty description
    "promptSnippet": "",                             // the tool-list line. Empty = omitted (same as missing)
    "promptGuidelines": [                            // guidelines. Empty array = omitted
      "tool-name: Use for work with 3+ steps.",
      "tool-name: When all tasks are done, send `tasks: []`."
    ]
  }
}
```

`lifecycle.onFinish` decides what happens to a finished table:

- `clear` (default): the table stays after the last task completes and clears when you send the next message.
- `model`: nothing clears automatically. The default guidelines tell the model to send `tasks: []` when the plan is done, so it can clear the table itself.
- `keep`: nothing clears automatically and the clear hint is removed. The table stays until `/todos clear` or the next call replaces it.

`tools.todo.name` must match `^[A-Za-z][A-Za-z0-9_]*$`. The command name stays `/todos`.

`plan.maxTasks`, `plan.maxSubjectChars` and `ui.widget.maxLines` clamp to their bounds. `ui.overlay.width` takes a positive integer or a percentage from `1%` to `100%`; a larger percentage throws. `ui.shortcut.toggle` takes a key name such as `alt+t`, or `off`.

An error names the absolute path and one `path: reason` line per fault. These cases throw: invalid JSON, an unknown key, a wrong type, a wrong enum, a non-integer number, a non-positive `minTerminalWidth`, a negative margin, and an invalid width or shortcut. A removed key such as `ui.widget.placement` throws with the replacement name.

## Docs

| Document | Content |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, dependency direction, invariants and test points |
| [GLOSSARY](docs/GLOSSARY.md) | Terms |
| [Modules](docs/modules/) | What code cannot tell |
| [Specs](docs/specs/) | Contract, acceptance criteria and the zero-height UI spec |
| [Decisions](docs/decisions/) | One file per decision |
| [Research](docs/research/) | Host overlay measurements |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## License

MIT, see [LICENSE](LICENSE).
