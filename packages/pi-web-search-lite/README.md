# pi-web-search-lite

Two tools for pi: `web_search` finds pages, `web_fetch` extracts their text.

English | [简体中文](README.zh-CN.md)

<!-- generated:docs -->
[Install](#install) · [Quick start](#quick-start) · [Behavior and security](#behavior-and-security) · [Usage](#usage) · [Configuration](#configuration) · [Troubleshooting](#troubleshooting) · [Docs](#docs) · [Development](#development)

Source: [src/index.ts](src/index.ts) · [Tests](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-web-search-lite check`
<!-- /generated:docs -->

![A pi session: web_search returns 5 results via exa, then web_fetch extracts the first page](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-web-search-lite/assets/cover.png)

## Install

```bash
pi install npm:pi-web-search-lite
```

Requires Node `>= 22.19` and one search provider key, either in the config file or in the matching environment variable. Without a key, `web_search` fails and `web_fetch` still works.

`gh` is optional: install GitHub CLI and run `gh auth login`. Without a working `gh`, GitHub pages fall back to the extractor chain.

Upgrade with `pi update --extensions`, remove with `pi remove <source>`, and check the install with `pi list`.

## Quick start

Put one provider key in `<agent-dir>/pi-web-search-lite/config.json`:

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

`web_search` returns one block per hit, with a header naming the configured tool and provider:

```text
web_search: 2 results (provider: exa, max_results: 2)

1. earendil-works/pi
   http://github.com/earendil-works/pi
   AI agent toolkit: unified LLM API, agent loop, TUI, coding agent CLI

2. Pi Coding Agent
   https://pi.dev/
   A minimal agent harness.
```

Ask it to read one of them and the body comes back under a header naming the source and extractor:

```text
# Example Domain
Source: https://example.com/
Extracted by: extractor firecrawl
```

Outbound requests follow pi's proxy setting (`httpProxy` or `HTTP(S)_PROXY`).

## Behavior and security

- **Search is explicit.** `web_search` uses the selected provider only: one of tavily, brave, exa, firecrawl, perplexity, parallel, keenable, deepseek. There is no automatic fallback; a missing key or provider error fails. The query is trimmed and an empty query is rejected. Returned citations are filtered with the same public-URL rule as `web_fetch`, deduplicated by URL without fragment, and only then limited to `max_results`. Titles and snippets collapse whitespace and control characters.
- **Fetch validates URLs before every request.** Only http(s) URLs are allowed. Embedded URL credentials, `localhost` / `.localhost` / `.local`, and private, loopback, link-local, CGNAT, multicast or reserved literal IPs are rejected, including IPv4-mapped, IPv4-translated and NAT64 forms. This is a static literal check with no DNS lookup; public hostnames that resolve to private addresses are outside this boundary. Every redirect hop is checked again.
- **Redirects stay conservative.** Cross-origin redirects drop authentication header families (`authorization`, `cookie`, `proxy-authorization`, and names ending in `token`, `api-key`, `api_key` or `apikey`); a 301/302/303 method change to GET also drops `content-*` headers. A cross-origin redirect that would still forward a request body fails. Success bodies are capped at 10 MiB; 4xx/5xx responses return the status with at most 64 KiB of diagnostic body.
- **Raw mode skips processing.** With `fetch.allowRaw: true`, `raw: true` returns the raw response body and skips handlers and the extractor chain; only the `context.*` caps apply.
- **Dedicated pages go to a handler first.** GitHub repo, file, directory, issue, pull, release, commit, compare and Actions run pages use `gh` when installed and logged in; other GitHub pages use the extractor chain. Reddit only swaps the host to a redlib instance, then the extractor chain fetches the text; disable it if you do not want URLs sent to that third party. A skipped handler prints its reason as a note and falls through.
- **The extractor chain tries each entry in order.** The default chain is `html` then `jina`, and neither needs a key. `html` passes plain text, Markdown, CSV and JSON through without HTML parsing; other pages lose boilerplate and become compact Markdown that keeps headings, lists and code indentation, with one line per table row and `|` between cells. Link targets are dropped. A missing key, an error or a body under `minChars` falls through to the next entry; the first usable body wins, and a total failure lists each reason. Cancellation aborts the chain immediately. `jina` sends the target URL to `r.jina.ai`; remove it from `fetch.extractors` if that is not acceptable.
- **Results are finalized for the model.** Oversize content is truncated at the `context.*` caps without splitting a surrogate pair. With `context.spillToFile`, the full text goes to `<agent-dir>/pi-web-search-lite/spill/<session id>/` and the path comes back for `read`; startup prunes spill directories untouched for 7 days. If writing spills fails, the result is still returned with a note.

## Usage

The model calls both tools directly; there is no command.

### Tools

`web_search({ query, max_results? })`

| Parameter     | Type    | Required | Description                                                                                               |
| ------------- | ------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `query`       | string  | yes      | Search text; trimmed, must not be empty.                                                                  |
| `max_results` | integer | no       | Result count, clamped to `1..search.maxResultsLimit`. Defaults to `search.defaultMaxResults`, which is 5. |

`web_fetch({ url, match?, raw? })`

| Parameter | Type     | Required | Description                                                                                                                                             |
| --------- | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`     | string   | yes      | http(s) URL without embedded credentials; private and loopback addresses are rejected.                                                                  |
| `match`   | string[] | no       | 1–8 nonblank strings of up to 256 UTF-16 units each. Case and line wrapping are ignored. Cannot be combined with `raw: true`.                           |
| `raw`     | boolean  | no       | Present only when `fetch.allowRaw: true`. `true` returns the raw response body, skipping handlers and the extractor chain; only `context.*` caps apply. |

`web_search` returns one block per hit with index, title, URL and optional snippet. On overflow, whole links take priority, skipping those that do not fit. Titles and snippets share the remaining space. A search with no usable hits prints `No results returned.`

`web_fetch` returns the title, `Source:`, optional `Rewritten from:`, `Extracted by:` with the handler or extractor that won, any skip note, then the body. A truncated body is marked; with `spillToFile` the full-text path comes with it.

For a known term, try `web_fetch({ url, match: ["requirements", "npm CLI"] })`. Up to four occurrences per term are selected, favoring headings, first and last mentions. Tight budgets favor covering different terms before expanding context. Partial misses are reported by 1-based term number. If nothing matches, you get the headings, or a short page start if there are none. When the full page is saved to a file, those headings carry its line numbers. Excerpts are not exhaustive. Selection is local: readers never receive the terms and a miss does not trigger fallback.

Otherwise, fetch the page normally. For very long Markdown documents, a saved copy and enough room for the heading list let the tool show the opening and a line-numbered outline. Use `read` with `offset` and `limit` on that file instead of fetching again. Line numbers start at 1 in the saved copy.

Failures throw. The message names the field, the HTTP status, the timeout source or the underlying network cause.

## Configuration

One JSON file: `<agent-dir>/pi-web-search-lite/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. Run `/reload` or restart pi after editing. Without the file, every value is the default.

A wrong type, a wrong enum value or an unknown key fails startup and names the field. An out-of-range number clamps to the allowed range. Keep at least one tool enabled. The `//` comments only explain, so a real file must be strict JSON.

Tool names: `tools.*.name` must match `^[A-Za-z][A-Za-z0-9_-]*$`, must differ between the two tools, and must not take a name the host already uses (`bash`, `edit`, `find`, `grep`, `ls`, `powershell`, `read`, `write`, `tool_search`).

A config that still carries a `proxy` key fails with a message pointing at pi's `httpProxy`; delete the key.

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

Every key is optional. `src/config/schema.ts` and `src/config/validate.ts` hold the ranges and field semantics.

## Troubleshooting

- **Search fails with a missing key:** set the matching environment variable or `apiKeys.<provider>`. Environment variables win over the file, and there is no fallback to another provider.
- **Fetch falls back or shows skipped notes:** the note names the handler or extractor reason. For GitHub, check `gh --version` and `gh auth login`; otherwise the extractor chain handles the page. Reddit pages use the configured redlib instance and may return a challenge page as HTTP 200.
- **Proxy or network errors:** outbound requests use pi's proxy setting. Remove any leftover `proxy` key from this extension's config. A broken proxy reports its network cause directly.
- **Config fails to load:** the message lists each bad field; correct the type/name or remove unknown keys. Numbers outside the allowed range are clamped instead of failing.
- **Output is truncated:** read the returned `.../spill/<session>/<file>.md` path when `spillToFile` is on. If writing fails, the result still returns the truncated body plus a note.
- **Empty search or no results:** an empty query throws; a provider response with no usable or public URLs prints `No results returned.`

Development and test commands, preconditions and manual live suites are documented in the [repository README](../../README.md).

## Docs

| Document                             | Content                                                                 |
| ------------------------------------ | ----------------------------------------------------------------------- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Module boundaries, dependency direction, security limits and test seams |
| [CHANGELOG.md](CHANGELOG.md)         | Release notes                                                           |

## Development

Test commands and prerequisites are maintained in the [repository README](../../README.md#development).

## Credits

| Project                                                                                                            | Borrowed                                            |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| [nicobailon/pi-web-access](https://github.com/nicobailon/pi-web-access)                                            | The extractor chain and the dedicated page handlers |
| [juicesharp/rpiv-mono · rpiv-web-tools](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-web-tools) | The thin provider layer and the prompt surface      |

Both projects are open source. This extension builds on them; thanks to the authors.

## License

MIT, see [LICENSE](LICENSE).
