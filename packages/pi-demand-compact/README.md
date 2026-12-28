# pi-demand-compact

Pi extension that archives older branch messages as one plaintext file and leaves a deterministic readback with the archive path and retained user requests.

English | [简体中文](README.zh-CN.md)

<!-- generated:docs -->
[Install](#install) · [Quick start](#quick-start) · [Usage](#usage) · [Configuration](#configuration) · [Safety and privacy](#safety-and-privacy) · [Troubleshooting](#troubleshooting) · [Docs](#docs) · [Development](#development)

Source: [src/index.ts](src/index.ts) · [Tests](test/) · `pnpm -C packages/pi-demand-compact check`
<!-- /generated:docs -->

## Install

```bash
pi install npm:pi-demand-compact
```

Requires Node `>= 22.19` and pi 1.12+. Load a local checkout with `pi -e ./packages/pi-demand-compact/src/index.ts`.

## Quick start

Use Pi normally. When Pi compacts, the extension writes older messages from the current branch to one plaintext archive file and returns deterministic readback containing the archive path, changed files and user requests retained from the archived part. Recent messages stay unchanged. The extension never calls a model.

## Usage

| Operation | Behavior |
| --- | --- |
| Automatic compaction | Pi decides when to compact. The extension returns deterministic readback instead of calling a model. |
| `/compact` | Uses the same deterministic path when `compaction.takeoverCompact` is true (default). Custom instructions do not trigger a model call. |
| After compaction | Use ordinary `read` or `grep` on the archive path shown in the readback when older decisions, tool results, or evidence are needed. |

The readback contains the archive path, the files changed by successful `write` and `edit` calls on this branch, and archived user messages within the token budgets. Each message shows its line in the archive, such as `[L42]`, so `read` can jump there. Files changed by shell commands are not listed. The archive is a full snapshot at each compaction time and does not change later; older archive files stay until retention cleanup.

## Configuration

Config file: `<agent-dir>/pi-demand-compact/config.json` (default `<agent-dir>` is `~/.pi/agent`, or `PI_CODING_AGENT_DIR`). Reloaded on `session_start`; missing file uses defaults.

```json
{
  "watermark": {
    "enabled": true,
    "threshold": 131072,
    "reserveTokens": 16384,
    "models": {}
  },
  "archive": { "dir": "", "stripThinking": true, "retentionDays": 30 },
  "retain": { "userTokens": 1024, "userTotalTokens": 4096 },
  "compaction": { "takeoverAuto": true, "takeoverCompact": true },
  "ui": { "notices": true }
}
```

- `watermark.threshold`: positive integer token count or percentage string such as `"60%"` of the context window. Effective trigger is `min(raw threshold, contextWindow - reserveTokens)` (default 131072 tokens / 16384 reserve).
- `watermark.models`: optional per-model overrides keyed by `provider/modelId`, each with optional `threshold` and/or `reserveTokens`.
- `watermark.enabled`: set false to disable this extra trigger; Pi native thresholds may still trigger compaction and takeover still applies. The watermark is checked after a settled run, not inside one continuous tool loop.
- `archive.dir`: empty means `<agent-dir>/pi-demand-compact/`; relative paths resolve from process cwd; `~` expands home.
- `archive.retentionDays`: on session start, remove only recognized `archive.md` snapshots older than this many days, except the current session directory. Cleanup does not recursively delete configuration or unrelated files; `0` disables cleanup (default 30).
- `archive.stripThinking`: omit thinking blocks from archived text when true.
- `retain.userTokens` / `retain.userTotalTokens`: per-message and total estimated token budgets for user requests kept in the readback; A message over its budget is cut without displacing earlier requests. `0` disables retention.
- `compaction.takeoverAuto` / `compaction.takeoverCompact`: set false to leave automatic or `/compact` compaction to Pi native behavior (which calls the model). Defaults are true.
- `ui.notices`: show error notifications (invalid config or write failure).

Unknown keys and invalid values fail validation with all fault paths reported.

## Safety and privacy

- Archives are plaintext and unencrypted. They contain message text and tool output, including possible secrets or private paths. Protect the archive directory.
- Only the current branch is archived. Each compaction creates a separate snapshot, even when revisiting the same branch node.
- New archives and readbacks apply the latest `context_edit` for each message on the current branch at compaction time. Later edits take effect at the next compaction, not retroactively. The transcript and older snapshots may still contain the original text.
- Archives include `!` commands and output, but skip `!!` commands, system messages and prior compaction entries. Thinking is omitted by default.
- The extension registers no tools, changes no system prompt or tool permissions, and makes no model requests of its own.

## Troubleshooting

- **Config error on session start**: fix the reported JSON paths; the extension notifies once on session start and cancels compaction rather than falling back to a model.
- **Compaction still called the model**: only when `takeoverAuto` or `takeoverCompact` was explicitly disabled.
- **Need older evidence**: search the archive path shown in the readback with `grep` and read matching line ranges with `read`.
- **Write failure**: check archive directory permissions and disk space; compaction is cancelled. The watermark trigger can try again after the next non-aborted run if usage still meets the threshold.

## Docs

| Document | Content |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, flow, and invariants |
| [CHANGELOG](CHANGELOG.md) | Release notes |

## Development

Run `pnpm -C packages/pi-demand-compact check` from the repository root.

## License

MIT, see [LICENSE](LICENSE).
