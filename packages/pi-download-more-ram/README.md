# pi-download-more-ram

English | [简体中文](README.zh-CN.md)

pi compacts when the window fills and keeps one short summary. This extension pages history instead: everything before the cut moves to local cold pages, the hot zone stays as it was, and one summary carries the page paths. The system prompt is not touched and no custom tool is registered.

The package is under construction. Version 0.0.0 reads and validates its config file; paging ships in a later release.

## Install

```bash
pi install npm:pi-download-more-ram              # npm
pi install /path/to/pi-download-more-ram         # local checkout
pi -e /path/to/pi-download-more-ram/src/index.ts # this process only
```

Requires Node `>= 22.19`.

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

`summarizer.reasoning` is optional and has no default, so it is not in the example above. Set it to pass a reasoning level to the background model.

The file must be plain JSON. Comments, trailing commas and duplicate keys are errors, and so is any field not listed above. One bad file reports every fault at once, one `path: reason` line each under the absolute file path, in a fixed order that follows the example. Numbers are non-negative integers; `watermark.tokens`, `summarizer.timeoutMs`, `summarizer.chunkMaxTokens` and `prewarm.maxConcurrency` must be greater than 0. `storage.pageRetentionMs: 0` turns pruning off. `guidance.referenceTemplate` must contain both `{topic}` and `{path}`. `summarizer.models` takes non-empty, unique strings.

The config is read once at startup. Run `/reload` or restart pi after editing it.

## Limits

- Zero system prompt changes and no custom tools.
- No custom UI: state is text, not a widget.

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
