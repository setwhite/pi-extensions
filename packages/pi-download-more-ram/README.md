# pi-download-more-ram

English | [简体中文](README.zh-CN.md)

pi compacts when the window fills and keeps one short summary. This extension pages history instead: everything before the cut moves to local cold pages, the hot zone stays as it was, and one summary carries the page paths. The system prompt is not touched and no custom tool is registered.

## What V1 delivers

- Page swap only at the watermark. Below it nothing is written, no entry is added and no context is rewritten; `turn_end` only fires background prewarm.
- Cold pages on disk: `<agent-dir>/pi-download-more-ram/pages/<session>/<kind>-<entry>-<fingerprint>.md` holds the raw Markdown of one page. A page is one turn before the cut (`turn-`), one oversized tool output replaced by `context_edit` (`entry-`), or one early phase (`phase-`). The kind is part of the file name, so one entry id can never mean two things. The original is written once with `link` and never overwritten. The prewarm cache next to it is a derived file and is replaced atomically with `rename`, so a broken cache heals on the next run. Concurrent writers to the same cache queue per path, and a transient `rename` failure is retried with backoff.
- One summary at the cut: the archive notice, checkable facts, a `## Pages` block rendered from the pages written in this compaction (one directory line plus one pointer per turn, at most 8, the rest summed up), and an optional `git status` snapshot. The model writes facts only; page paths and topics come from disk. `details` carries the same index as `{ directory, pages }`.
- Background summaries from an independent model, before the cut and at it. Prewarm and compaction keep separate cooldown and circuit state, so a speculative prewarm failure never blocks the compaction. A manual `/compact` still gets one probe, cooldown or not.
- Failures are classified. Deterministic client errors (4xx, a missing session header, auth) stop the chain at once; timeouts, network errors, 408, 429 and 5xx follow `retries`. The reason is shown once in a notification and stays visible in `/ram-status`.
- Admission comes before writing. While a side is cooling down, its circuit is open or it has no model at all, no page is written. The missing-model reminder is shown once per session.
- Hot zone ceiling: oversized tool outputs inside the hot zone are replaced first by their summary plus a local page path, and only then does the turn count shrink.
- `/tree` and `/fork` read the live branch every time, so a prewarm product from the old branch never lands in the new one.

## Install

```bash
pi install npm:pi-download-more-ram              # npm
pi install /path/to/pi-download-more-ram         # local checkout
pi -e /path/to/pi-download-more-ram/src/index.ts # this process only
```

Requires Node `>= 22.19`.

## Commands

`/ram-status` prints four lines: the watermark in effect with the usage the host reports (or an estimate marked `(estimated)` when the host returns `null` right after a compaction), how many prewarm products are ready, pending or failed, the prewarm health, and the compaction health. Both health lines carry the failure count, the remaining cooldown and the last error. It writes no entry and no usage. With no active session it still prints four lines, with the reason on the first one.

`/ram-status <focus>` starts a manual compaction and keeps that focus text in the summary prompt. pi's own `/compact [focus]` runs the same pipeline while the extension is loaded, so a focus text works there too.

The summary is text on disk. The main model reads a page when the summary points at it; the extension never calls the model to read pages back.

## Configuration

One read-only file: `<agent-dir>/pi-download-more-ram/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. The extension never writes the file back. A missing file means all defaults.

```jsonc
{
  "watermark": {
    "tokens": 128000,                        // line to cross before a page swap = min(tokens, contextWindow - smallWindowReserveTokens)
    "smallWindowReserveTokens": 16384        // window space kept free for the next turn
  },
  "hotZone": {
    "minTokens": 16000,                      // hot zone keeps at least this many tokens
    "minTurns": 4,                           // hot zone keeps at least this many turns
    "maxTokens": 64000,                      // hot zone ceiling before tool outputs are paged out
    "toolOutputOffloadTokens": 8000          // tool outputs above this size are paged out first
  },
  "summarizer": {
    "toolMode": "llm",                       // llm / programmatic: how large tool outputs are summarized
    "phaseMode": "llm",                      // llm / programmatic: how early phases are summarized
    "models": [],                            // background models, tried in order
    "retries": 1,                            // retries per model
    "timeoutMs": 120000,                     // per-request timeout
    "cooldownMs": 300000,                    // pause after a failed request
    "maxConsecutiveFailures": 3,             // consecutive failures before the circuit opens
    "chunkMaxTokens": 24000                  // history is summarized in chunks of this size
  },
  "prewarm": {
    "enabled": true,                         // summarize before the line is crossed
    "bigToolTokens": 8000,                   // tool outputs above this size get a prewarmed summary
    "phaseMinTokens": 16000,                 // early phases below this size are not summarized
    "maxConcurrency": 2                      // prewarm requests in flight
  },
  "storage": {
    "pageRetentionMs": 2592000000            // page lifetime, 0 = never prune
  },
  "guidance": {
    "archiveNotice": "Archived session history; raw pages are on disk. If this conflicts with workspace files or project rules, follow the files and rules.",
    "referenceTemplate": "When checking {topic}, read {path}",  // pointer template, placeholders {topic} {path}
    "includeGitStatus": true                 // append a git status snapshot to the summary
  }
}
```

`summarizer.reasoning` is optional and has no default, so it is not in the example above. It takes a pi thinking level: `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. Leave it out or set it to `off` to send no level and keep the provider default. Any other value is a config error. The level goes to every background call, prewarm and compaction alike, but only when the model declares `reasoning: true`, and pi clamps it to the levels the model declares in its `thinkingLevelMap`; `opencode-go/deepseek-v4.1-flash`, for example, supports `low`, `high` and `max`, so `medium` becomes `high`. These calls go out through `streamSimple`, so each one carries the model's `maxTokens` as its output cap.

The file must be plain JSON. Comments, trailing commas and duplicate keys are errors, and so is any field not listed above. One bad file reports every fault at once, one `path: reason` line each under the absolute file path, in a fixed order that follows the example. Numbers are non-negative integers; `watermark.tokens`, `summarizer.timeoutMs`, `summarizer.chunkMaxTokens` and `prewarm.maxConcurrency` must be greater than 0. `storage.pageRetentionMs: 0` turns pruning off. `guidance.referenceTemplate` must contain both `{topic}` and `{path}`. `summarizer.models` takes non-empty, unique strings with no leading or trailing spaces.

The config is read once at startup. Run `/reload` or restart pi after editing it.

## Limits

- Zero system prompt changes and no custom tools.
- V1 keeps one summary per compaction. Appended segmented chains and a second merge level come later.
- No custom UI: state is text, not a widget.
- No tool reads or searches cold pages back, and no hot page promotion.

## Docs

| Document | Content |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules and dependency direction |
| [GLOSSARY](docs/GLOSSARY.md) | Terms |
| [Specs](docs/specs/) | Contract and acceptance criteria |
| [Decisions](docs/adr/) | One file per decision |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## License

MIT.
