# pi-web-search-lite

两个工具：`web_search` 找页面，`web_fetch` 取页面正文。

[English](README.md) | 简体中文

![一次 pi 会话：web_search 经 exa 返回 5 条结果，随后 web_fetch 提取第一条页面](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-web-search-lite/assets/cover.png)

## 目录

- [安装](#安装)
- [快速开始](#快速开始)
- [为什么](#为什么)
- [功能](#功能)
- [使用](#使用)
- [配置](#配置)
- [文档](#文档)
- [致谢](#致谢)
- [许可证](#许可证)

## 安装

```bash
pi install npm:pi-web-search-lite
```

需要 Node `>= 22.19`，外加一个搜索源的 key，写在配置文件或对应的环境变量里。没有 key 时 `web_search` 失败，`web_fetch` 照常可用。

`gh` 可选：装上 GitHub CLI 再跑 `gh auth login`。`gh` 不可用时 GitHub 页面退回提取器链。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

用 `pi list` 确认装上：

```text
User packages:
  npm:pi-web-search-lite
    <agent-dir>/npm/node_modules/pi-web-search-lite
```

## 快速开始

在 `<agent-dir>/pi-web-search-lite/config.json` 里填一个搜索源的 key：

```json
{
	"provider": "exa",
	"apiKeys": { "exa": "your-key" }
}
```

让模型搜一下：

```text
Search for "earendil works pi" with max_results 2.
```

每条命中一个块，表头写明搜索源：

```text
web_search: 2 results (provider: exa, max_results: 2)

1. earendil-works/pi
   http://github.com/earendil-works/pi
   AI agent toolkit: unified LLM API, agent loop, TUI, coding agent CLI

2. Pi Coding Agent
   https://pi.dev/
   A minimal agent harness.
```

再让它读其中一条，正文上面是两行表头，写明谁抓的：

```text
# Example Domain
Source: https://example.com/
Extracted by: extractor firecrawl
```

出网请求跟随 pi 的代理设置（`httpProxy` 或 `HTTP(S)_PROXY`）。

## 为什么

- 没有联网的模型只能凭记忆答版本号、价格和变更日志。
- 把某一家搜索厂商写死在工具层，key、配额和故障就绑死了整个会话。
- 原始 HTML 白占上下文；超长页面还需要一条回去读全文的路径，而不是一句「已截断」。

## 功能

`web_search` 只用配置好的搜索源；`web_fetch` 按固定链路执行：

```mermaid
flowchart TD
  S["web_search(query, max_results)"] --> SP["只用配置的搜索源，<br/>不自动换源"]
  SP --> SR["每条结果一块：<br/>序号、标题、URL、摘要"]
  F["web_fetch(url, raw?)"] --> SS["拒绝私有与回环地址；<br/>每次重定向重新检查"]
  SS --> R{"raw: true 且<br/>fetch.allowRaw: true?"}
  R -->|是| RF["返回原始响应体；<br/>跳过 handler 与提取器链"]
  R -->|否| H{"命中专用页面 handler?"}
  H -->|GitHub 页面| GH["gh 可用且已登录时走 gh；<br/>跳过则顺延"]
  H -->|Reddit| RD["主机名换成 redlib 实例，<br/>正文仍走提取器链"]
  H -->|都不命中| EX["按 fetch.extractors 顺序逐个试<br/>（默认 html 后 jina）"]
  GH --> EX
  RD --> EX
  EX -->|缺 key、报错或正文短于 minChars| EX
  EX --> T["按 context 上限截断；<br/>spillToFile 写全文并返回路径"]
  RF --> T
```

1. **`web_search` 只用选定的搜索源。** 八个选一：tavily、brave、exa、firecrawl、perplexity、parallel、keenable、deepseek。不自动换源：缺 key 或搜索源报错就直接失败。每条命中一个块，带序号、标题、URL 与摘要。
2. **`web_fetch` 先检查 URL。** 私有地址与回环地址一律拒绝，每次重定向都重新检查。检查只看 URL 字面，不做 DNS 解析。
3. **raw 模式跳过后续链路。** 开着 `fetch.allowRaw: true` 时，`raw: true` 直接返回原始响应体，跳过 handler 与提取器链，只受 `context.*` 上限约束。
4. **专用页面先交给 handler。** GitHub 的仓库、文件、目录、issue、pull、release、commit、compare 与 Actions run 页面在 `gh` 可用且已登录时走 `gh`，其他 GitHub 页面走提取器链。Reddit 只把主机名换成 redlib 实例，正文仍交给提取器链。handler 跳过时打出原因并顺延。
5. **提取器链按顺序逐个试。** 默认链是 `html` 后 `jina`，两档都不需要 key。缺 key、报错或正文短于 `minChars` 就落到下一档；第一个可用的正文获胜，全部失败时汇总每一档的原因。
6. **结果收尾后交给模型。** 超过 `context.*` 上限的内容截断；开着 `context.spillToFile` 时全文落到 `<agent-dir>/pi-web-search-lite/spill/<session id>/`，并把路径交回给 `read`；启动时清理 7 天未动过的 spill 目录。

## 使用

两个工具都由模型直接调用，没有命令。

### 工具

`web_search({ query, max_results? })`

| 参数          | 类型    | 必填 | 说明                                                                                     |
| ------------- | ------- | ---- | ---------------------------------------------------------------------------------------- |
| `query`       | string  | 是   | 搜索词。                                                                                 |
| `max_results` | integer | 否   | 结果条数，夹在 `1..search.maxResultsLimit` 之间。默认 `search.defaultMaxResults`，即 5。 |

`web_fetch({ url, raw? })`

| 参数  | 类型    | 必填 | 说明                                                                                                                   |
| ----- | ------- | ---- | ---------------------------------------------------------------------------------------------------------------------- |
| `url` | string  | 是   | http(s) 地址。私有地址与回环地址被拒。                                                                                 |
| `raw` | boolean | 否   | 仅在 `fetch.allowRaw: true` 时出现。`true` 直接返回响应原文，跳过 GitHub 处理器与提取器链，只过 `context.*` 两道上限。 |

`web_search` 每条命中一个块：序号、标题、URL 与摘要。没有命中时打印 `No results returned.`。

`web_fetch` 依次给出标题、`Source:`、`Extracted by:`（写明胜出的处理器或提取器）、跳过说明，然后是正文。截断会标明；开着 `spillToFile` 时附上全文路径。

失败即抛错，消息里带字段名、HTTP 状态或超时来源。

## 配置

一个 JSON 文件：`<agent-dir>/pi-web-search-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。改完跑 `/reload` 或重启 pi。文件不存在时全部用默认值。

类型不符、枚举值不对或未知键会让启动失败并指出字段。数字越界只夹到允许范围。至少保留一个工具启用。`//` 注释只做解释，真实文件必须是严格 JSON。

工具名：`tools.*.name` 必须匹配 `^[A-Za-z][A-Za-z0-9_-]*$`，两个工具不能同名，也不能占用宿主已有的名字（`bash`、`edit`、`find`、`grep`、`ls`、`powershell`、`read`、`write`、`tool_search`）。

配置里还留着 `proxy` 键会启动失败，报错指向 pi 的 `httpProxy`；把这个键删掉。

`activation: "deferred"` 时由宿主的 `tool_search` 发现这两个工具。宿主没有 `tool_search` 时，改为在会话开始时直接激活。

key 也可以走环境变量（`TAVILY_API_KEY` / `BRAVE_API_KEY` / `EXA_API_KEY` / `FIRECRAWL_API_KEY` / `PERPLEXITY_API_KEY` / `PARALLEL_API_KEY` / `KEENABLE_API_KEY` / `DEEPSEEK_API_KEY` / `JINA_API_KEY`）。环境变量优先于文件，`WEB_SEARCH_PROVIDER` 覆盖 `provider`。

**完整示例**：所有选项带注释。key 值与 guidance 各字段是举例，其余都是默认值。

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

每个键都可选。取值范围与字段语义在 `src/config/schema.ts` 与 `src/config/validate.ts`。

## 文档

| 文档                                 | 内容                           |
| ------------------------------------ | ------------------------------ |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、依赖方向、不变量与测试点 |
| [GLOSSARY](docs/GLOSSARY.md)         | 一个概念一个名字               |
| [Modules](docs/modules/)             | 代码读不出的内容               |
| [Decisions](docs/decisions/)         | 取值理由与不做的事             |
| [CHANGELOG.md](CHANGELOG.md)         | 发布记录                       |

## 致谢

| 项目                                                                                                               | 借用内容                   |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| [nicobailon/pi-web-access](https://github.com/nicobailon/pi-web-access)                                            | 提取器链与专用页面处理器   |
| [juicesharp/rpiv-mono · rpiv-web-tools](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-web-tools) | 薄 provider 层与提示词接口 |

两个项目都是开源的。本扩展建在它们之上，感谢作者。

## 许可证

MIT，见 [LICENSE](LICENSE)。
