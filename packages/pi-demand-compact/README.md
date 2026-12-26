# pi-demand-compact

Pi extension that pages oversized tool calls and cold session history to local files for on-demand reading.

English | [简体中文](README.zh-CN.md)

<!-- generated:docs -->
[Install](#install) · [Quick start](#quick-start) · [Usage](#usage) · [Configuration](#configuration) · [Safety and privacy](#safety-and-privacy) · [Troubleshooting](#troubleshooting) · [Docs](#docs) · [Development](#development)

Source: [src/index.ts](src/index.ts) · [Tests](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-demand-compact check`
<!-- /generated:docs -->

## Install

```bash
pi install npm:pi-demand-compact                  # npm
pi install ./packages/pi-demand-compact           # local checkout
pi -e ./packages/pi-demand-compact/src/index.ts   # this process only
```

Requires Node `>= 22.19` and pi. Confirm with `pi list`; upgrade with `pi update --extensions`, remove with `pi remove <source>`.

## Quick start

Start pi normally. The extension stays silent until context approaches the watermark (default `131072` tokens). Near the line, background prewarm reports progress in chat:

```text
Compact · Preparing 2 pages, 3 tools…
Compact · 2 pages ready
```

After prewarm completes, use `/compact` to commit early.

## Usage

| Action | Behavior |
| --- | --- |
| End of each turn | At `watermark.tokens - hotZone.tokens`, start one background compaction request while the user keeps chatting. At the watermark, wait and replace history with the cold-page directory plus the hot zone. |
| `/compact` | Reuse this cycle’s result or wait for its pending request. Cancel if unavailable rather than implicitly asking Pi to send a second request. |
| `Esc` while waiting or before commit finishes | Aborts the request, closes auto compaction for the session and writes nothing; the notice is always shown. |

At the trigger point, all messages before it become cold pages; messages added afterwards form the hot zone and stay verbatim. If one turn crosses both lines, the extension tries to keep the last complete turn; if that turn exceeds `hotZone.tokens`, it joins the cold pages and the hot zone is empty. The result keeps only the directory plus the hot zone; pages and tool files are read on demand.

Prewarm sends a model request before compaction is committed. It keeps the session cache key but opts out of conversation continuation. Codex prewarm uses SSE to leave the main WebSocket free. Providers can still evict cached prefixes.

Only the first turn ending at or above the trigger can request a summary, once per cycle, even when crossing both thresholds together. Failures, timeouts, incomplete replies and cancellation never retry. Context edits invalidate the result without granting another request. Set `compaction.takeoverAuto: false` to disable automatic prewarm and commit.

After compaction, start from the working state and newer messages. Check current source for code; only when evidence is missing, search the relevant page and read matching lines. Working memory keeps user requests from the compressed batch verbatim, newest first, identified by message index, each up to 1,024 tokens (`index.recentUserTokens`) and all of them together up to 4,096 tokens (`index.recentUserTotalTokens`); longer requests or older ones over the total are cut with local page paths and part numbers and the truncation note counts against the budget. The model writes the rest freely within `index.memoryTokens`, with its truncation marker also counted. Below the prewarm threshold, up to 256 estimated tokens of prior user blocks can carry over within the same total budget. Carryover stops at the first edited or oversized block, newest first. Older requests stay in cold pages. No separate request is made.

Cold pages retain the call ID on tool calls and results, including file pointers. `isError` records the tool's error flag, not whether a side effect occurred. Verify the relevant turn before retrying.

### Local files

Files live under `<agent-dir>/pi-demand-compact/` (or `pages.dir` when set):

- `<session8>/<leaf8>/p001-t1-12-<hash8>.md` — immutable cold dialogue pages.
- `<session8>/<leaf8>/index-001.md` — overflow directory segments.
- `<session8>/<owner16>/tools/<toolName>/<hash8>.md` — content-addressed oversized tool inputs and outputs.

## Configuration

One global file: `<agent-dir>/pi-demand-compact/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. The file is reloaded on every `session_start`. If absent, defaults apply.

```json
{
  "watermark": { "tokens": 131072, "reserveTokens": 16384, "enabled": true },
  "hotZone": { "tokens": 16384 },
  "tools": { "enabled": true, "maxOutputTokens": 4096, "maxInputTokens": 4096, "excludeTools": [] },
  "pages": { "minTokens": 4096, "maxTokens": 16384, "maxBytes": 49152, "maxLines": 1900, "splitByUserTurn": true, "stripThinking": true, "dir": "", "retentionDays": 0 },
  "index": { "recentUserTokens": 1024, "recentUserTotalTokens": 4096, "memoryTokens": 1024, "budgetTokens": 8192, "maxAnchorChars": 40, "maxPointerChars": 60 },
  "prewarm": { "waitMs": 30000 },
  "compaction": { "takeoverAuto": true, "takeoverManual": true, "reopenAutoOnManual": true },
  "ui": { "notices": true },
  "log": { "level": "warn" }
}
```

Values shown are the defaults. The guidance for page/tool hints and working memory can be overridden in the same file:

```json
{
  "prompt": {
    "prewarm": "Focus on failed tests and their causes.",
    "memory": "Keep unresolved questions and verified fixes."
  }
}
```

Both fields are plain text, not templates; the extension adds lists, output format and length limits. See [src/config/defaults.ts](src/config/defaults.ts) for every default and all prompt templates.

Validation is strict JSON: unknown keys, wrong types or out-of-range values fail at load with every bad field listed. Removed legacy keys are rejected as unknown fields and must be deleted from the config. `pages.dir` empty means the agent directory; `~` expands home, relative paths resolve against the process cwd, and `~user` is rejected. `pages.retentionDays: 0` keeps files forever; positive values clean expired unreferenced files. `index.recentUserTokens: 0` or `index.recentUserTotalTokens: 0` disables the compressed user request blocks; `compaction.reopenAutoOnManual` controls whether one successful manual `/compact` restores auto compaction; `pages.maxBytes` and `pages.maxLines` cannot exceed the host read limits; `index.memoryTokens: 0` disables model-written working memory.

## Safety and privacy

- Archives are plain text with no encryption or redaction. Pages contain conversation text and may contain API keys, private paths or tool output; tool files keep the full oversized payload. Protect the archive directory and do not commit or sync it.
- `pages.stripThinking: true` removes thinking blocks from pages only. Disable it to keep them. Content and tool payloads remain.
- Retention cleanup only removes expired files with no reference from current-session branches, pending drafts, `details.toolFiles` or historical host `context_edit` entries. Referenced files can stay forever.
- The extension registers no tools and changes no system prompt or tool permissions. Prewarm reuses the current conversation prefix and sends it to the configured model provider; reused system messages may contain existing tool definitions. The trailing request only asks for a summary and no tool permissions are added.
- Generated paths sanitize session, branch, owner and tool-name segments before use.

## Troubleshooting

- **Config fails at session start**: the error lists every invalid field path. Fix the file; the next `session_start` reloads it.
- **Inspect archive reads**: set `"log": { "level": "debug" }`. Debug output reports missing projection sources and per-run counts of archive `read` calls, distinct files and estimated returned tokens. It does not log response text or paths.
- **Compaction does not happen**: the trigger threshold is `min(watermark.tokens, contextWindow - reserveTokens) - hotZone.tokens`. The watermark measures full context including system prompt and tool definitions; if fixed context plus the estimated summary and hot zone still reaches it, compaction is skipped. If actual usage remains at or above the watermark after compaction, auto compaction closes for the session instead of committing again. Check `watermark.enabled` and that the watermark exceeds fixed overhead. Auto compaction closed for this session, missing safe cut points, incomplete cold coverage or missing branch sources skip archiving and leave recovery to Pi. Enable debug logging to check for missing sources.
- **Recovery**: `prewarm.waitMs` limits the request. Failure, timeout or Esc disables automatic compaction for this session with a warning. Use `/compact preserve current tasks and evidence` to explicitly request native compaction. Instructions, overflow recovery, host retries and paths not taken over by the extension belong to Pi and may call a model.
- **Write failure**: an error notice reports the failed page. Already written immutable files remain, the result is discarded and there is no local rebuild. A path conflict on differing content aborts that commit.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, invariants and maintenance constraints |
| [CHANGELOG](CHANGELOG.md) | Release notes |

## Development

Test commands and prerequisites are maintained in the [repository README](../../README.md#development).

## License

MIT, see [LICENSE](LICENSE).
