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
Compact · Offloaded 3 tools · freed 72K
```

Run `/compact` at any time to archive cold history into local pages immediately.

## Why

- Long coding sessions bloat quickly with large file reads, test logs, and big write payloads.
- Lossy summaries discard exact commands, line numbers, and decisions that you need again later.
- Re-sending a huge context window on every turn wastes prompt cache headroom and degrades focus.

## Features

- Adds zero tools and zero system-prompt text, intervening only once context reaches the watermark.
- Applies two-tier degradation at the watermark: first offloads cold oversized tool inputs and outputs via `context_edit` when it frees at least half the window, preserving verbatim dialogue.
- Falls back to demand-paging compaction when dialogue itself is heavy, writing clean cold pages (thinking stripped, big tools extracted) split preferentially at user-turn boundaries.
- Stores offloaded tool files by content hash under `<session8>/<owner16>/tools/<toolName>/<hash8>.md` so identical payloads deduplicate and survive `/tree` branch switches.
- Prewarms page pointers, working memory, and tool hints in the background by reusing the live message prefix cache.
- Protects every live page and tool file across branches and `context_edit` entries when retention cleanup is enabled.

## Usage

The extension registers no custom tools and changes no prompt below the watermark.

| Action | Behavior |
| --- | --- |
| End of each turn | At the watermark, offload cold tool data if it meets `tools.minSavingsTokens` and `tools.targetTokens`. Otherwise wait for prewarm, fill any gaps and compact before the next turn. |
| `/compact` | Takes over manual compaction, waits for or fills missing cold pages, and writes the working-memory summary plus directory. |
| `Esc` while running or waiting for prewarm | Stop the agent without committing a pending compaction. If usage is still at or above the watermark, the extension suggests `/compact`. |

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
  "hotZone": { "tokens": 16384, "maxToolResultTokens": 4096 },
  "tools": {
    "maxOutputTokens": 4096,
    "maxInputTokens": 4096,
    "minSavingsTokens": 65536,
    "targetTokens": 65536
  },
  "pages": { "minTokens": 4096, "maxTokens": 16384, "retentionDays": 0 },
  "ui": { "notices": true }
}
```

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
