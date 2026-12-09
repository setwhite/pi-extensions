# pi-todo-lite

English | [简体中文](README.zh-CN.md)

![pi-todo-lite: the Todo table in a corner overlay, next to a running tool call](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-todo-lite/assets/cover.png)

By default the model keeps one ordered task table in a corner overlay. The table takes no lines from the chat and replays after compaction, a branch switch or `--continue`. The package has no runtime dependencies.

## Features

- The model side has one tool, `todo(tasks)`. Each call submits the whole table and replaces the old one. `tasks: []` clears the table.
- Pending tasks take lines first. Lines past `ui.widget.maxLines` collapse into `+N more`.
- `ui.mode` picks the display. `overlay` (default) puts the table in a corner overlay that never takes keyboard focus. `status` writes one line to the footer and shows the full table only on `alt+t`.
- The overlay hides on narrow terminals and leaves one footer line instead. `ui.overlay` sets the anchor, the width, the margins and the width cutoff.
- `alt+t` folds the overlay to one line (header plus the first in-progress task) and keeps the data. In `status` mode it opens and closes the table. `ui.widget` changes the glyphs, the header and the completed style.
- The extension adds four commands: `/todos`, `/todos clear`, `/todos export`, `/todos import <file>`.

## Install

```bash
pi install npm:pi-todo-lite              # npm
pi install /path/to/pi-todo-lite         # local checkout
pi -e /path/to/pi-todo-lite/src/index.ts # this process only
```

Requires Node `>= 22.19`.

Upgrade with `pi update --extensions`, remove with `pi remove <source>`.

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
    "description": "…",                              // tool description. Empty = empty description
    "promptSnippet": "",                             // the tool-list line. Empty = omitted (same as missing)
    "promptGuidelines": ["…"]                        // guidelines. Empty array = omitted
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
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, dependency direction, invariants and seams |
| [GLOSSARY](docs/GLOSSARY.md) | Terms |
| [Modules](docs/modules/) | Usage and trade-offs per module |
| [Specs](docs/specs/) | Contract, acceptance criteria and the zero-height UI spec |
| [Decisions](docs/decisions/) | One file per decision |
| [Research](docs/research/) | Host overlay measurements |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## License

MIT, see [LICENSE](LICENSE).
