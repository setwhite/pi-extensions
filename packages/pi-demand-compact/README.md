# pi-demand-compact

Pi extension that pages oversized tool calls and cold session history to local files for on-demand reading.

English | [简体中文](README.zh-CN.md)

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

Run `/compact` at any time to page cold history immediately.

## Usage

| Action | Behavior |
| --- | --- |
| End of each turn | At `watermark.tokens - hotZone.tokens`, start one background compaction request while the user keeps chatting. At the watermark, wait and replace history with the cold-page directory plus the hot zone. |
| `/compact` | Reuse a result, wait for the in-flight request, or start one now; still available after auto compaction is closed. |
| `Esc` while waiting | Aborts the request, closes auto compaction for the session and writes nothing; the notice is always shown. |

At the trigger point, all messages before it become cold pages; messages added afterwards form the hot zone and stay verbatim. If one turn crosses both lines, the extension tries to keep the last complete turn; if that turn exceeds `hotZone.tokens`, it joins the cold pages and the hot zone is empty. The result keeps only the directory plus the hot zone; pages and tool files are read on demand.

Each request has a 30-second timeout (`prewarm.waitMs`). Failures and timeouts retry 3 times with 1, 2 and 4 second exponential backoff; missing list IDs in model output add a correction to the next retry. If the request is still running at the watermark, wait until it finishes. Exhausted retries, timeouts or `Esc` while waiting close auto compaction for this session; a new session or restart restores it, and manual `/compact` always works. There is no local directory fallback. Overflow, retry and custom-instruction compactions are always left to Pi native compaction; the extension never appends `context_edit` entries.

After compaction, start from the working state and newer messages. Check current source for code; only when evidence is missing, search the relevant page and read matching lines. Working memory defaults to 1,024 tokens, takes no separate request, and falls back to page excerpts or the last successful `edit`/`write` path when the model omits progress.

### Local files

Files live under `<agent-dir>/pi-demand-compact/` (or `pages.dir` when set):

- `<session8>/<leaf8>/p001-t1-12-<hash8>.md` — immutable cold dialogue pages.
- `<session8>/<leaf8>/index-001.md` — overflow directory segments.
- `<session8>/<owner16>/tools/<toolName>/<hash8>.md` — content-addressed oversized tool inputs and outputs.

## Configuration

One global file: `<agent-dir>/pi-demand-compact/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. The file is reloaded on every `session_start`. If absent, the old `pi-download-more-ram/config.json` is read as a fallback.

```json
{
  "watermark": { "tokens": 131072, "reserveTokens": 16384, "enabled": true },
  "hotZone": { "tokens": 16384 },
  "tools": { "enabled": true, "maxOutputTokens": 4096, "maxInputTokens": 4096, "excludeTools": [] },
  "pages": { "minTokens": 4096, "maxTokens": 16384, "maxBytes": 49152, "maxLines": 1900, "splitByUserTurn": true, "stripThinking": true, "dir": "", "retentionDays": 0 },
  "index": { "memoryTokens": 1024, "carryConstraints": true, "budgetTokens": 8192, "maxAnchorChars": 40, "maxPointerChars": 60 },
  "prewarm": { "leadTokens": 32768, "waitMs": 30000 },
  "compaction": { "takeoverAuto": true, "takeoverManual": true },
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

Validation is strict JSON: unknown keys, wrong types or out-of-range values fail at load with every bad field listed. `pages.dir` empty means the agent directory; `~` expands home, relative paths resolve against the process cwd, and `~user` is rejected. `pages.retentionDays: 0` keeps files forever; positive values clean expired unreferenced files. `index.memoryTokens: 0` disables working memory. Remove `compaction.maxSkips` from old configs; `prewarm.leadTokens`, `prewarm.retries` and `prewarm.backoffMs` are accepted but ignored.

## Safety and privacy

- Archives are plain text with no encryption or redaction. Pages contain conversation text and may contain API keys, private paths or tool output; tool files keep the full oversized payload. Protect the archive directory and do not commit or sync it.
- `pages.stripThinking: true` removes thinking blocks from pages only. Disable it to keep them. Content and tool payloads remain.
- Retention cleanup only removes expired files with no reference from current-session branches, pending drafts, `details.toolFiles` or historical host `context_edit` entries. Referenced files can stay forever.
- The extension registers no tools and changes no system prompt or tool permissions. Prewarm reuses the current conversation prefix and sends it to the configured model provider; reused system messages may contain existing tool definitions. The trailing request only asks for a summary and no tool permissions are added.
- Generated paths sanitize session, branch, owner and tool-name segments before use.

## Troubleshooting

- **Config fails at session start**: the error lists every invalid field path. Fix the file; the next `session_start` reloads it.
- **Inspect prewarm and archive reads**: set `"log": { "level": "debug" }`. Debug output reports hint hits, memory fields, prewarm token and cache usage, and per-run counts of archive `read` calls, distinct files and estimated returned tokens. It does not log response text or paths.
- **Compaction does not happen**: the trigger threshold is `min(watermark.tokens, contextWindow - reserveTokens) - hotZone.tokens`. Check `watermark.enabled`. Auto compaction closed for this session, missing safe cut points, incomplete cold coverage or missing branch sources skip archiving and leave recovery to Pi. Enable debug logging to check for missing sources.
- **Failure and close**: progress notices show `Preparing…`, `Waiting for compaction… · Esc to cancel` and retry attempts. Failure, timeout or Esc close warnings always show even with `ui.notices: false`. A new session or restart restores auto compaction.
- **Write failure**: an error notice reports the failed page. Already written immutable files remain, the result is discarded and there is no local rebuild. A path conflict on differing content aborts that commit.

## Docs

Maintainer design notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Development

Test commands and prerequisites are maintained in the [repository root README](../../README.md#development).

## License

MIT License, Copyright (c) 2026 setwhite. See [LICENSE](LICENSE).
