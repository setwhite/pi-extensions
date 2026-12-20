# pi-demand-compact

Pi extension that pages oversized tool calls and cold session history to local files for on-demand reading.

English | [简体中文](README.zh-CN.md)

**Contents**

- [Install](#install)
- [Quick start](#quick-start)
- [Why](#why)
- [Features](#features)
- [Usage](#usage)
- [Configuration](#configuration)
- [Docs](#docs)
- [Development](#development)
- [License](#license)

## Install

```bash
pi install npm:pi-demand-compact                  # npm
pi install ./packages/pi-demand-compact           # local checkout
pi -e ./packages/pi-demand-compact/src/index.ts   # this process only
```

Requires Node `>= 22.19` and pi. Upgrade with `pi update --extensions`, remove with `pi remove <source>`.

Check the install with `pi list`:

```text
User packages:
  npm:pi-demand-compact
    <agent-dir>/npm/node_modules/pi-demand-compact
```

## Quick start

Start pi normally and keep working; the extension stays silent until context approaches the watermark (default `131072` tokens).

Prewarm reports progress in chat. The extension checks the watermark at each `turn_end`, without waiting for the agent to stop:

```text
Compact · Preparing 2 pages, 3 tools…
Compact · 2 pages ready
```

Run `/compact` at any time to archive cold history into local pages immediately.

## Why

- Long coding sessions bloat quickly with large file reads, test logs, and big write payloads.
- Lossy summaries discard exact commands, line numbers, and decisions that you need again later.
- Re-sending a huge context window on every turn wastes prompt cache headroom and degrades focus.

## Features

Each `turn_end` runs one check; below the prewarm lead the extension adds no tools and does not change the system prompt or tool permissions.

```mermaid
flowchart TD
  A["turn_end check"] --> B{"context usage"}
  B -->|below prewarm lead| A
  B -->|within leadTokens of watermark| P["background prewarm:<br/>new cold page pointers, working memory,<br/>cold tool hints"]
  B -->|at watermark| E["wait for prewarm,<br/>fill missing cold pages once"]
  E --> F["write clean cold pages and tool files;<br/>keep the hot zone at a safe cut point"]
  F --> G["commit working memory + directory<br/>before the next turn"]
  P -.-> E
```

1. **Below the watermark, stay quiet.** No custom tools, no system-prompt changes and no tool-permission changes; each `turn_end` only checks usage.
2. **Prewarm in the background near the line.** Within `prewarm.leadTokens` of the watermark, the extension reuses the live message prefix cache to prepare hints for new cold pages and their large tool inputs and outputs, plus working memory. Nothing is written yet, and hot-zone messages stay untouched. The appended request asks only for a summary, not more work, and does not change tool permissions; reused system messages may carry tool definitions.
3. **At the watermark, page only.** Wait for the in-flight prewarm and fill missing cold pages once, check the safe cut point and original coverage, then write clean cold pages: `thinking` stripped, big tool inputs and outputs extracted into their own files, pages split preferentially at user-turn boundaries, plus working memory and a directory summary.
4. **Never shrink or rewrite the hot zone.** Keep the default 16K hot zone at the original safe cut point, including when the latest segment is larger than that; do not truncate messages. If the compacted history would still reach the watermark, skip without shrinking the hot zone or appending `context_edit`.
5. **Store tool files by content.** `<session8>/<owner16>/tools/<toolName>/<hash8>.md` deduplicates identical payloads and survives `/tree` branch switches.
6. **Keep live files protected.** With retention cleanup on, every page, directory index and tool file referenced across branches and `details.toolFiles` is kept. Historical `context_edit` entries remain protected as host data; new ones are not produced.

`/compact` takes the same paging path on demand. `Esc` while waiting stops the turn without committing a partial artifact.

## Usage

The extension registers no custom tools and changes no system prompt or tool permissions.

| Action | Behavior |
| --- | --- |
| End of each turn | At the watermark, wait for prewarm, fill any missing cold pages, keep the hot zone and page cold history before the next turn. Skip when the result would still reach the watermark. |
| `/compact` | Takes over manual compaction, waits for or fills missing cold pages, and writes the working-memory summary plus directory using the same paging path. |
| `Esc` while running or waiting for prewarm | Stop the agent without committing a pending compaction. If usage is still at or above the watermark, the extension suggests `/compact`. |

### Resuming after compaction

Start with the working state and newer messages. During prewarm, the extension asks the model to record why an approach was chosen, which files changed, what was verified, and where to resume. For example: “Added a failing empty-path test in config.test.ts. Next, fix parseDir in src/config.ts and rerun the config test.”

Look up only missing evidence. Check current code in the source; for history, search the relevant page and read the matching lines. Working memory defaults to 1,024 tokens and takes no separate model request.

If progress is missing, the extension can include the path of the last successful `edit` or `write` in the newly archived messages. Refreshing hints without new pages leaves working memory unchanged.

To investigate repeated reads, set `"log": { "level": "debug" }`. Successful prewarms report input, output and cache usage. Runs with archive reads end with a line such as `archive reads: 4, distinct files: 2, returned ~8600 tokens`. This counts successful `read` calls, including nested calls, not shell commands. Returned text size is an estimate, not billed usage.

### Local files

Files are stored under `<agent-dir>/pi-demand-compact/` (or `pages.dir` when configured):

- `<session8>/<leaf8>/p001-t1-12-<hash8>.md` — immutable cold dialogue pages, one page number sequence per session.
- `<session8>/<leaf8>/index-001.md` — overflow directory segments when the in-context directory exceeds `index.budgetTokens`.
- `<session8>/<owner16>/tools/<toolName>/<hash8>.md` — content-addressed original inputs and outputs of oversized tool calls.

## Configuration

One global file: `<agent-dir>/pi-demand-compact/config.json` (`<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`). Reloaded on every `session_start`; if absent, reads the old `pi-download-more-ram/config.json` before falling back to defaults.

```json
{
  "watermark": { "tokens": 131072, "reserveTokens": 16384 },
  "hotZone": { "tokens": 16384 },
  "tools": {
    "enabled": true,
    "maxOutputTokens": 4096,
    "maxInputTokens": 4096,
    "excludeTools": []
  },
  "pages": { "minTokens": 4096, "maxTokens": 16384, "retentionDays": 0 },
  "ui": { "notices": true }
}
```

`hotZone.tokens` keeps the default 16384-token hot zone; `tools.enabled`, `maxInputTokens`, `maxOutputTokens` and `excludeTools` control extraction of oversized tool inputs and outputs from cold pages into standalone files.

Strict JSON: unknown keys, wrong types, or out-of-range values fail fast at load with every error listed. See [defaults.ts](src/config/defaults.ts) for every default value and [docs/modules/config.md](docs/modules/config.md) for validation rules.

Override the guidance for page and tool hints or for working memory in the same config file:

```json
{
  "prompt": {
    "prewarm": "Focus on failed tests and their causes.",
    "memory": "Keep unresolved questions and verified fixes."
  }
}
```

Both fields take plain text, not templates. The extension adds the lists, output format and length limits. Set `index.memoryTokens` to `0` to disable working memory.

## Docs

| Document | Content |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Module boundaries, dependency direction, and invariants |
| [GLOSSARY](docs/GLOSSARY.md) | Canonical domain terms |
| [Modules](docs/modules/) | Module notes that code alone cannot tell |
| [Decisions](docs/decisions/) | Architecture decision records |
| [Spec 0001](docs/specs/0001-demand-paging-compaction.md) | Initial demand-paging compaction contract |
| [Research](docs/research/) | Runtime measurements and prior art |

## Development

```bash
pnpm --filter pi-demand-compact check     # lint + import graph + tsc + unit tests
pnpm --filter pi-demand-compact test:e2e  # real-host e2e tests
```

## License

MIT License, Copyright (c) 2026 setwhite. See [LICENSE](LICENSE).
