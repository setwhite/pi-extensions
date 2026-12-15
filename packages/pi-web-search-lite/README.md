# pi-web-search-lite

Two tools for pi: `web_search` finds pages, `web_fetch` extracts their text.

English | [简体中文](README.zh-CN.md)

![A pi session: web_search returns 5 results via exa, then web_fetch extracts the first page](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-web-search-lite/assets/cover.png)

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Why](#why)
- [Features](#features)
- [Usage](#usage)
- [Configuration](#configuration)
- [Docs](#docs)
- [Credits](#credits)
- [License](#license)

## Install

```bash
pi install npm:pi-web-search-lite
```

Requires Node `>= 22.19` and one search provider key, in the config file or in the matching environment variable. Without a key, `web_search` fails and `web_fetch` still works.

`gh` is optional: install GitHub CLI and run `gh auth login`. Without a working `gh`, GitHub pages fall back to the extractor chain.

Upgrade with `pi update --extensions`, remove with `pi remove <source>`.

Check the install with `pi list`:

```text
User packages:
  npm:pi-web-search-lite
    <agent-dir>/npm/node_modules/pi-web-search-lite
```

## Quick start

Set one provider key in `<agent-dir>/pi-web-search-lite/config.json`:

```json
{
	"provider": "exa",
	"apiKeys": { "exa": "your-key" }
}
```

Ask for a search:

```text
Search for "earendil works pi" with max_results 2.
```

The model gets one block per hit, with a header naming the provider:

```text
web_search: 2 results (provider: exa, max_results: 2)

1. earendil-works/pi
   http://github.com/earendil-works/pi
   AI agent toolkit: unified LLM API, agent loop, TUI, coding agent CLI

2. Pi Coding Agent
   https://pi.dev/
   A minimal agent harness.
```

Ask it to read one of them and the body comes back under a three-line header naming the extractor that won:

```text
# Example Domain
Source: https://example.com/
Extracted by: extractor firecrawl
```

Outbound requests follow pi's proxy setting (`httpProxy` or `HTTP(S)_PROXY`).

## Why

- A model without web access falls back to memory for versions, prices and changelogs.
- One search vendor in the tool layer locks the session to that vendor's key, quota and outages.
- Raw HTML wastes context, and a page over the cap needs a path back to the full text, not a truncation note.

## Features

`web_search` picks the configured provider; `web_fetch` runs a fixed chain:

```mermaid
flowchart TD
  S["web_search(query, max_results)"] --> SP["configured provider only,<br/>no fallback"]
  SP --> SR["one block per hit:<br/>index, title, URL, snippet"]
  F["web_fetch(url, raw?)"] --> SS["reject private and loopback URLs;<br/>re-check every redirect hop"]
  SS --> R{"raw: true and<br/>fetch.allowRaw: true?"}
  R -->|yes| RF["return the raw body;<br/>skip handlers and extractor chain"]
  R -->|no| H{"dedicated page handler?"}
  H -->|GitHub page| GH["gh when installed and logged in;<br/>a skip falls through"]
  H -->|Reddit| RD["swap host to redlib instance,<br/>then extractor chain"]
  H -->|none| EX["extractors in fetch.extractors order<br/>(default html, then jina)"]
  GH --> EX
  RD --> EX
  EX -->|missing key, error, or body under minChars| EX
  EX --> T["truncate to context caps;<br/>spillToFile writes the full text and returns its path"]
  RF --> T
```

1. **`web_search` uses one provider.** One of eight: tavily, brave, exa, firecrawl, perplexity, parallel, keenable, deepseek. There is no fallback to another provider; a missing key or a provider error fails. Hits come back as one block per hit with index, title, URL and snippet.
2. **`web_fetch` checks the URL first.** Private and loopback addresses are rejected, and every redirect hop is re-checked. The check reads the URL literal only and does no DNS lookup.
3. **Raw mode skips the pipeline.** With `fetch.allowRaw: true`, `raw: true` returns the raw response body and skips handlers and the extractor chain; only the `context.*` caps apply.
4. **Dedicated pages go to a handler first.** GitHub repo, file, directory, issue, pull, release, commit, compare and Actions run pages use `gh` when it is installed and logged in; other GitHub pages use the extractor chain. Reddit only swaps the host to a redlib instance, then the extractor chain still fetches the text. A skipped handler prints its reason as a note and falls through.
5. **The extractor chain tries each entry in order.** The default chain is `html` then `jina`, and neither entry needs a key. A missing key, an error or a body under `minChars` falls through to the next entry; the first usable body wins, and a total failure lists each reason.
6. **The result is finalized for the model.** Oversize content is truncated at the `context.*` caps. With `context.spillToFile`, the full text goes to `<agent-dir>/pi-web-search-lite/spill/<session id>/` and the path comes back for `read`; startup prunes spill directories untouched for 7 days.

## Usage

The model calls both tools directly. No command is involved.

### Tools

`web_search({ query, max_results? })`

| Parameter     | Type    | Required | Description                                                                                               |
| ------------- | ------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `query`       | string  | yes      | The search query.                                                                                         |
| `max_results` | integer | no       | Result count, clamped to `1..search.maxResultsLimit`. Defaults to `search.defaultMaxResults`, which is 5. |

`web_fetch({ url, raw? })`

| Parameter | Type    | Required | Description                                                                                                                                                           |
| --------- | ------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`     | string  | yes      | http(s) URL. Private and loopback addresses are rejected.                                                                                                             |
| `raw`     | boolean | no       | Present only when `fetch.allowRaw: true`. `true` returns the raw response body, skipping the GitHub handler and the extractor chain; only the `context.*` caps apply. |

`web_search` returns one block per hit: index, title, URL and snippet. A search with no hits prints `No results returned.`

`web_fetch` returns the title, `Source:`, `Extracted by:` with the handler or extractor that won, any skip note, then the body. A truncated body is marked, and with `spillToFile` the path of the full text comes with it.

Failures throw. The message names the field, the HTTP status or the timeout source.

## Configuration

One JSON file: `<agent-dir>/pi-web-search-lite/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. Run `/reload` or restart pi after editing the config. Without the file, every value is the default.

A wrong type, a wrong enum value or an unknown key fails startup and names the field. An out-of-range number clamps to the allowed range. Keep at least one tool enabled. The `//` comments only explain, so a real file must be strict JSON.

Tool names: `tools.*.name` must match `^[A-Za-z][A-Za-z0-9_-]*$`, must differ between the two tools, and must not take a name the host already uses (`bash`, `edit`, `find`, `grep`, `ls`, `powershell`, `read`, `write`, `tool_search`).

A config that still carries a `proxy` key fails with a message that points at pi's `httpProxy`; delete the key.

With `activation: "deferred"`, the host's `tool_search` discovers both tools. If the host provides no `tool_search`, the tools are activated directly at session start instead.

Keys can also come from environment variables (`TAVILY_API_KEY` / `BRAVE_API_KEY` / `EXA_API_KEY` / `FIRECRAWL_API_KEY` / `PERPLEXITY_API_KEY` / `PARALLEL_API_KEY` / `KEENABLE_API_KEY` / `DEEPSEEK_API_KEY` / `JINA_API_KEY`). Environment variables win over the file, and `WEB_SEARCH_PROVIDER` overrides `provider`.

**Full example**: all options with comments. Key values and the guidance fields are examples. All other values are the defaults.

```jsonc
{
	// Search provider: tavily | brave | exa | firecrawl | perplexity | parallel | keenable | deepseek. Override with the WEB_SEARCH_PROVIDER env var
	"provider": "tavily",
	// API keys: fill in the ones you need, or use environment variables (they win over the file)
	// Env vars: TAVILY_API_KEY / BRAVE_API_KEY / EXA_API_KEY / FIRECRAWL_API_KEY / PERPLEXITY_API_KEY / PARALLEL_API_KEY / KEENABLE_API_KEY / DEEPSEEK_API_KEY / JINA_API_KEY
	"apiKeys": {
		"tavily": "tvly-your-key",
		"brave": "your-key",
		"exa": "your-key",
		"firecrawl": "fc-your-key",
		"perplexity": "pplx-your-key",
		"parallel": "your-key",
		"keenable": "keen_your-key",
		"deepseek": "sk-your-key",
		"jina": "jina-your-key"
	},

	// Per-request timeout in milliseconds
	"timeoutMs": 30000,
	// Outbound User-Agent: empty = no custom value, the runtime's default applies; set one to override
	"userAgent": "",

	// Tool switches and renaming. A name must start with a letter, hold only letters, digits, "_" or "-", differ from the other tool, and not repeat a host tool name
	"tools": {
		"web_search": { "enabled": true, "name": "web_search" },
		"web_fetch": { "enabled": true, "name": "web_fetch" }
	},
	// Global for both tools. eager: always in context. deferred: found on demand via the host's tool_search, which saves context
	"activation": "eager",

	// Override the built-in prompts. Omit to keep the built-in single-line English text. Fields per tool (web_search / web_fetch):
	//   description        tool description, part of the tool-search corpus. English recommended. "" = clear it
	//   promptSnippet      the one-line entry in the tool list. Not sent by default. "" = omit it from the list
	//   promptGuidelines   rules appended to the system prompt guidelines, array of strings. [] = add none
	"guidance": {
		"web_search": {
			"description": "Search the web; returns titles, URLs and snippets.",
			"promptSnippet": "Search the web",
			"promptGuidelines": ["web_search: cite sources as [Title](URL) links."]
		},
		"web_fetch": {
			"description": "Extract content of URL.",
			"promptSnippet": "Extract URL text",
			"promptGuidelines": [
				"web_fetch: Open a source URL from web_search when snippets are not enough."
			]
		}
	},
	// Final limit before the model. Content beyond either cap is truncated. null = host defaults. Values above the host caps have no effect
	"context": {
		"maxInlineChars": null, // byte cap (lower bound 1000. Smaller values are raised to 1000)
		"maxInlineLines": null, // line cap (lower bound 50)
		"spillToFile": true // on truncation, write the full text to <agent-dir>/pi-web-search-lite/spill/<session>/web-{search,fetch}-<timestamp>.md and return the path for read. false = the full text is dropped and no older spill directory is pruned. With true, session directories untouched for 7 days are removed at startup
	},
	// Search results: how many by default, and the ceiling for max_results
	"search": { "defaultMaxResults": 5, "maxResultsLimit": 10 },
	// Fetching: extractors form a chain. They are tried in order and the first usable body wins. A missing key, an error or a body under minChars falls through
	// Recommended order html → your provider → jina: html and jina need no key. tavily / exa / firecrawl / parallel / keenable / deepseek are both search providers and extractors
	"fetch": {
		"extractors": ["html", "jina"],
		"minChars": 200,
		"allowRaw": false, // enables the raw argument (raw response, skipping the handler and the extractor chain)
		"maxCharsPerPage": 150000 // per-page body cap (GitHub handler excluded)
	},
	// Dedicated pages go to the matching handler first. github uses the gh output as is. reddit only swaps the host and hands off to the extractor chain. A skip (failure or disabled) falls through to the next step and the reason is printed as a note in the result
	"handlers": {
		"github": {
			"enabled": true, // false = never touch gh. GitHub URLs take the extractor chain
			"command": "gh", // executed via execFile, no shell: an executable only (PATH name or absolute path), no arguments. .cmd/.bat fails on Windows
			"timeoutMs": 30000, // per gh subprocess. The availability probe (gh --version and gh auth status) is cached per command inside the process, so /reload after a change
			"maxChars": 150000 // cap after the gh output is rendered to markdown
		},
		"reddit": {
			"enabled": true, // false = no host substitution. reddit URLs take the extractor chain as-is. Turn it off if you do not want links handed to a third-party instance
			"baseUrl": "https://redlib.nadeko.net" // reddit only swaps the host (the path is copied) for a redlib instance. The extractor chain still fetches the text. Point it at your own instance. Subpaths are fine
		}
	}
}
```

Every key is optional. `src/config/schema.ts` and `src/config/validate.ts` hold the ranges and the field semantics.

## Docs

| Document                             | Content                                                   |
| ------------------------------------ | --------------------------------------------------------- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, dependency direction, invariants and test points |
| [GLOSSARY](docs/GLOSSARY.md)         | One name per concept                                      |
| [Modules](docs/modules/)             | What code cannot tell                                     |
| [Decisions](docs/decisions/)         | Choices and what the extension does not do                |
| [CHANGELOG.md](CHANGELOG.md)         | Release notes                                             |

## Credits

| Project                                                                                                            | Borrowed                                            |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| [nicobailon/pi-web-access](https://github.com/nicobailon/pi-web-access)                                            | The extractor chain and the dedicated page handlers |
| [juicesharp/rpiv-mono · rpiv-web-tools](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-web-tools) | The thin provider layer and the prompt surface      |

Both projects are open source. This extension builds on them; thanks to the authors.

## License

MIT, see [LICENSE](LICENSE).
