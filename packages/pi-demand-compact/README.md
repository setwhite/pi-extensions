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

Use Pi normally. When Pi compacts, the extension writes older messages from the current branch to one plaintext archive file and returns deterministic readback containing the archive path and user requests retained from the archived part. Recent messages stay unchanged. The extension never calls a model.

## Usage

| Operation | Behavior |
| --- | --- |
| Automatic compaction | Pi decides when to compact. The extension returns deterministic readback instead of calling a model. |
| `/compact` | Uses the same deterministic path when `compaction.takeoverCompact` is true (default). Custom instructions do not trigger a model call. |
| After compaction | Use ordinary `read` or `grep` on the archive path shown in the readback when older decisions, tool results, or evidence are needed. |

The readback contains the compaction gap marker, the archive path, and user messages retained from the archived part within the configured token budgets. The archive is a full snapshot at each compaction time and does not change later; older archive files stay until retention cleanup.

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
- `archive.retentionDays`: on session start, remove archive files older than this many days, except the current session directory; `0` disables cleanup (default 30).
- `archive.stripThinking`: omit thinking blocks from archived text when true.
- `retain.userTokens` / `retain.userTotalTokens`: per-message and total estimated token budgets for user requests kept in the readback; `0` disables retention.
- `compaction.takeoverAuto` / `compaction.takeoverCompact`: set false to leave automatic or `/compact` compaction to Pi native behavior (which calls the model). Defaults are true.
- `ui.notices`: show error notifications (invalid config or write failure).

Unknown keys and invalid values fail validation with all fault paths reported.

## Safety and privacy

- Archives are plaintext and unencrypted. They contain message text and tool output, including possible secrets or private paths. Protect the archive directory.
- Only the current branch is archived; sibling branches write separate files under their own session/leaf directories.
- Original message records are archived as-is; non-message records are skipped; thinking is omitted by default. The archive does not change after compaction.
- The extension registers no tools, changes no system prompt or tool permissions, and makes no model requests of its own.

## Troubleshooting

- **Config error on session start**: fix the reported JSON paths; the extension notifies once on session start and cancels compaction rather than falling back to a model.
- **Compaction still called the model**: only when `takeoverAuto` or `takeoverCompact` was explicitly disabled.
- **Need older evidence**: search the archive path shown in the readback with `grep` and read matching line ranges with `read`.
- **Write failure**: check archive directory permissions and disk space; compaction is cancelled.

## Docs

| Document | Content |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, flow, and invariants |
| [CHANGELOG](CHANGELOG.md) | Release notes |

## Development

Run `pnpm -C packages/pi-demand-compact check` from the repository root.

## License

MIT, see [LICENSE](LICENSE).
