# pi-todo-lite

The model keeps one ordered task table in a corner overlay, outside the chat lines.

English | [简体中文](README.zh-CN.md)

<!-- generated:docs -->
[Install](#install) · [Quick start](#quick-start) · [Usage](#usage) · [Configuration](#configuration) · [State, context and safety](#state-context-and-safety) · [Troubleshooting](#troubleshooting) · [Docs](#docs) · [Development](#development)

Source: [src/index.ts](src/index.ts) · [Tests](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-todo-lite check`
<!-- /generated:docs -->

> Author's note: a strong model spends extra tool-call turns on this extension. Skip it if cost matters.

![pi-todo-lite: the Todo table in a corner overlay, next to a running tool call](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-todo-lite/assets/cover.png)

## Install

```bash
pi install npm:pi-todo-lite                  # npm
pi install ./packages/pi-todo-lite           # local checkout
pi -e ./packages/pi-todo-lite/src/index.ts   # this process only
```

Requires Node `>= 22.19`. The package has no runtime dependencies. Upgrade with `pi update --extensions`, remove with `pi remove <source>`, and check the install with `pi list`.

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

## Usage

### Tool

`todo`

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | array | yes | The whole table, at most `plan.maxTasks` tasks (default 20). `[]` clears the table. |
| `tasks[].content` | string | yes | Task text, one line, trimmed and non-empty. |
| `tasks[].status` | string | yes | `pending`, `in_progress` or `completed`. |

`content` rejects control characters, line separators and invisible (zero-width) characters, and may be at most `plan.maxSubjectChars` characters (default 120, counted as code points). `plan.requireSingleInProgress: true` allows only one `in_progress` task per call.

The whole call fails and the old table stays untouched on a wrong type, unknown key, table over the limit, bad task, or non-object item. The same validation applies to `/todos import`. Resubmitting a non-empty identical table is a no-op.

### Commands

| Command | Action |
| --- | --- |
| `/todos` | Show the table as a notification. |
| `/todos clear` | Clear the table. |
| `/todos export` | Write the table to `commands.export.dir` as a Markdown checklist. |
| `/todos import <file>` | Replace an empty table with a Markdown checklist. |

`/todos export` writes `- [ ]` for pending, `- [-]` for in progress and `- [x]` for completed. It names the file from `commands.export.fileNamePattern`; `{timestamp}` becomes `YYYYMMDD-HHmm`. If the name is taken, it retries `stem-2.md`, `stem-3.md`… up to 100 names, then reports an error. It never overwrites an existing file. A pattern that produces an empty name, `.`, `..` or a path separator fails the export.

`/todos import <file>` reads `- [ ]`, `- [-]` and `- [x]` lines: `x` / `X` becomes `completed`, `-` becomes `in_progress`, any other mark becomes `pending`. Other lines are ignored. The table must be empty; run `/todos clear` first. A file with no checklist items warns and leaves the table untouched.

`/todos` completes its arguments. Start typing `clear`, `export` or `import` and press Tab to take the entry. After `/todos import `, the list shows files and directories in the session directory; directories end with `/` and paths with spaces get quotes.

Another extension may register `/todos` too, for example `@ssk_dev/rpiv-todo-lean`. Remove one of them. The tool name is configurable; the command name is not.

### Shortcuts

| Key | Action |
| --- | --- |
| `alt+t` | `overlay` mode: fold the overlay to one line, press again to expand. `status` mode: open or close the table. |
| `q` / `Esc` | Close the popped-up table (`status` mode). |

`alt+t` is the default of `ui.shortcut.toggle`. Set it to `off` to register no key.

## Configuration

One global read-only file: `<agent-dir>/pi-todo/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. The directory is `pi-todo`, not the package name. A missing file means all defaults. Run `/reload` or restart pi after editing.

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
- `model`: nothing clears automatically. The default guidelines tell the model to send `tasks: []` when the plan is done.
- `keep`: nothing clears automatically and the clear hint is removed. The table stays until `/todos clear` or the next call replaces it.

`tools.todo.name` must match `^[A-Za-z][A-Za-z0-9_]*$`. The command name stays `/todos`.

`plan.maxTasks`, `plan.maxSubjectChars` and `ui.widget.maxLines` clamp to their bounds. `ui.overlay.width` takes a positive integer or a percentage from `1%` to `100%`; a larger percentage throws. `ui.shortcut.toggle` takes a key name such as `alt+t`, or `off`.

An error names the absolute path and one `path: reason` line per fault. These throw: invalid JSON, unknown keys, wrong types, wrong enums, non-integer numbers, non-positive `minTerminalWidth`, negative margins, and invalid width or shortcut. A removed key such as `ui.widget.placement` throws with the replacement name.

## State, context and safety

- The table is stored as this extension's own session snapshot entries, written before memory changes and replayed from the last valid snapshot after compaction, tree switches and `--continue`. Clearing writes an empty snapshot; it never only hides the UI.
- When the model-visible history lacks the current table, the extension adds a hidden, data-only reminder with the current list. It stays where the table was last saved, so later turns keep their prompt cache. It is skipped if the model has already seen the current table, or if a finished table was just cleared.
- The extension reads its config file and never writes it. Apart from explicit `/todos import` and `/todos export` paths, it does not read or write project files. It has no network access.
- The overlay mounts only while tasks exist, it is expanded, and a UI is available; narrow terminals fall back to one footer line. `status` mode keeps one footer line and opens the full table on `alt+t`. It never takes keyboard focus or replaces the host footer.

## Troubleshooting

- **Config error at startup:** fix the reported `path: reason` entries, or delete the file to use defaults. Removed keys such as `ui.widget.placement` name their replacement.
- **`/todos` conflicts with another extension:** uninstall one of the extensions registering `/todos`; the command name cannot be configured.
- **`/todos import` refuses the file:** clear the current table first, and ensure the file contains at least one checklist item. Invalid tasks fail the whole import.
- **`/todos export` fails:** check that the directory is writable and the file name pattern produces a valid name; existing files are never overwritten and 100 name retries are attempted.
- **Nothing appears in headless mode:** without a UI the table still updates and persists to the session, but only the TUI can render the overlay or footer line.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, invariants and maintenance constraints |
| [CHANGELOG](CHANGELOG.md) | Release notes |

## Development

Test commands and prerequisites are maintained in the [repository README](../../README.md#development).

## License

MIT, see [LICENSE](LICENSE).
