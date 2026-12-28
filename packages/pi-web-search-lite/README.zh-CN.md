# pi-web-search-lite

两个工具：`web_search` 找页面，`web_fetch` 取页面正文。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装](#安装) · [快速开始](#快速开始) · [行为与安全边界](#行为与安全边界) · [使用](#使用) · [配置](#配置) · [排错](#排错) · [文档](#文档) · [开发](#开发)

源码: [src/index.ts](src/index.ts) · [测试](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-web-search-lite check`
<!-- /generated:docs -->

![一次 pi 会话：web_search 经 exa 返回 5 条结果，随后 web_fetch 提取第一条页面](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-web-search-lite/assets/cover.png)

## 安装

```bash
pi install npm:pi-web-search-lite
```

需要 Node `>= 22.19`，以及一个搜索源的 key，写在配置文件或对应的环境变量里。没有 key 时 `web_search` 失败，`web_fetch` 照常可用。

`gh` 可选：装上 GitHub CLI 再跑 `gh auth login`。`gh` 不可用时 GitHub 页面退回提取器链。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`，用 `pi list` 确认安装结果。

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

`web_search` 每条命中返回一个块，表头写明配置后的工具名与搜索源：

```text
web_search: 2 results (provider: exa, max_results: 2)

1. earendil-works/pi
   http://github.com/earendil-works/pi
   AI agent toolkit: unified LLM API, agent loop, TUI, coding agent CLI

2. Pi Coding Agent
   https://pi.dev/
   A minimal agent harness.
```

再让它读其中一条，正文上方表头写明来源与提取器：

```text
# Example Domain
Source: https://example.com/
Extracted by: extractor firecrawl
```

出网请求跟随 pi 的代理设置（`httpProxy` 或 `HTTP(S)_PROXY`）。

## 行为与安全边界

- **搜索源显式选择。** `web_search` 只用选定的搜索源：tavily、brave、exa、firecrawl、perplexity、parallel、keenable、deepseek 八选一。不自动换源；缺 key 或搜索源报错即失败。query 先裁剪，空 query 直接拒绝。返回的引用与 `web_fetch` 用同一套公开 URL 规则过滤，按去掉 fragment 的 URL 去重，最后才受 `max_results` 限制。标题与摘要折叠空白并去掉控制字符。
- **抓取前逐次检查 URL。** 只允许 http(s)。拒绝 URL 内嵌凭据、`localhost` / `.localhost` / `.local`，以及私有、回环、link-local、CGNAT、组播或保留地址的字面量 IP（含 IPv4-mapped、IPv4-translated 与 NAT64 形式）。这是静态字面量检查，不做 DNS 解析；解析到私网的公网域名不在本边界内。每次重定向都重新校验。
- **重定向保持保守。** 跨 origin 重定向摘掉认证头族（`authorization`、`cookie`、`proxy-authorization`，以及以 `token`、`api-key`、`api_key`、`apikey` 结尾的头名）；301/302/303 改成 GET 时同时删除 `content-*` 请求头。跨 origin 仍要转发请求体时直接失败。成功响应体上限 10 MiB；4xx/5xx 返回状态码并最多附带 64 KiB 诊断正文。
- **raw 模式跳过后续处理。** 开着 `fetch.allowRaw: true` 时，`raw: true` 直接返回原始响应体，跳过 handler 与提取器链，只受 `context.*` 上限约束。
- **专用页面先交给 handler。** GitHub 的仓库、文件、目录、issue、pull、release、commit、compare 与 Actions run 页面在 `gh` 可用且已登录时走 `gh`；其他 GitHub 页面走提取器链。Reddit 只把主机名换成 redlib 实例，正文仍交给提取器链；不想把 URL 交给该第三方时关掉。handler 跳过时打出原因并顺延。
- **提取器链按顺序逐个试。** 默认链是 `html` 后 `jina`，两档都不需要 key。`html` 对纯文本、Markdown、CSV、JSON 原样返回，不做 HTML 解析；其余页面去掉样板噪声，转成紧凑的 Markdown：保留标题、列表和代码缩进，数据表每行一行、单元格用 `|` 分隔。不保留链接地址。缺 key、报错或正文短于 `minChars` 就落到下一档；第一个可用的正文获胜，全部失败时逐条列出原因。调用方取消立即中止整条链。`jina` 会把目标 URL 发给 `r.jina.ai`；不接受就把它移出 `fetch.extractors`。
- **结果收尾后交给模型。** 超过 `context.*` 上限的内容截断，且不拆开 UTF-16 代理对。开着 `context.spillToFile` 时全文落到 `<agent-dir>/pi-web-search-lite/spill/<session id>/`，并把路径交回给 `read`；启动时清理 7 天未动过的 spill 目录。写盘失败时正文照常返回并附一行说明。

## 使用

两个工具都由模型直接调用，没有命令。

### 工具

`web_search({ query, max_results? })`

| 参数          | 类型    | 必填 | 说明                                                                                     |
| ------------- | ------- | ---- | ---------------------------------------------------------------------------------------- |
| `query`       | string  | 是   | 搜索词；先裁剪，不能为空。                                                               |
| `max_results` | integer | 否   | 结果条数，夹在 `1..search.maxResultsLimit` 之间。默认 `search.defaultMaxResults`，即 5。 |

`web_fetch({ url, match?, raw? })`

| 参数    | 类型     | 必填 | 说明                                                                                                                         |
| ------- | -------- | ---- | ---------------------------------------------------------------------------------------------------------------------------- |
| `url`   | string   | 是   | http(s) 地址，不能内嵌凭据；私有地址与回环地址被拒。                                                                         |
| `match` | string[] | 否   | 在提取全文中定位，不分大小写，词间空白不论空格还是换行。1–8 个非空词，每个最多 256 个 UTF-16 单元。不可与 `raw: true` 同用。 |
| `raw`   | boolean  | 否   | 仅在 `fetch.allowRaw: true` 时出现。`true` 返回原始响应体，跳过 handler 与提取器链，只受 `context.*` 上限约束。              |

`web_search` 每条命中一个块，带序号、标题、URL 与可选摘要。超限时优先保留完整链接，放不下的链接跳过，再分配标题与摘要的空间。没有可用命中时打印 `No results returned.`

`web_fetch` 依次给出标题、`Source:`、可选的 `Rewritten from:`、`Extracted by:`（写明胜出的 handler 或提取器）、跳过说明，然后是正文。截断会标明；开着 `spillToFile` 时附上全文路径。

已知关键词时，用 `web_fetch({ url, match: ["requirements", "npm CLI"] })`。每词最多选 4 处，优先考虑标题、首次和末次命中。预算紧时先给不同词留位置，再扩展上下文。部分词未命中时返回其序号，从 1 开始。全部未命中时给出标题目录，没有目录就给开头一小段；全文已保存到文件时，目录带该文件的行号。片段并非全文。筛选只在本地进行，不外发匹配词，不因未命中换源。

不知道关键词时，直接抓取。很长的 Markdown 文档如果已保存全文、标题目录也放得下，结果会给出开头和目录。用 `read` 的 `offset` 和 `limit` 读取所需段落。行号从 1 开始，指向本次保存的文件，不必重新抓取。

失败即抛错。消息里带字段名、HTTP 状态、超时来源或底层网络原因。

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

## 排错

- **搜索报缺 key：** 设置对应环境变量或 `apiKeys.<provider>`。环境变量优先于文件，不会自动换到别的搜索源。
- **抓取走回落或出现跳过说明：** 说明里写明 handler 或提取器原因。GitHub 检查 `gh --version` 与 `gh auth login`，否则交给提取器链。Reddit 页面走配置的 redlib 实例，挑战页可能以 HTTP 200 返回。
- **代理或网络错误：** 出网请求跟随 pi 的代理设置。删掉本扩展配置里残留的 `proxy` 键。代理故障会直接带出网络原因。
- **配置加载失败：** 消息列出每个非法字段；修正类型、名称或删除未知键。数值越界只会夹到范围，不会报错。
- **输出被截断：** 开着 `spillToFile` 时直接读返回的 `.../spill/<session>/<file>.md` 路径。写盘失败时正文仍会返回，并附一行说明。
- **空搜索或没有结果：** 空 query 会抛错；搜索源没有可用或公开 URL 时打印 `No results returned.`

开发与测试命令、前置条件以及手动真链路测试见[仓库根 README](../../README.zh-CN.md#开发)。

## 文档

| 文档                                 | 内容                                   |
| ------------------------------------ | -------------------------------------- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块边界、依赖方向、安全限制与测试边界 |
| [CHANGELOG.md](CHANGELOG.md)         | 发布记录                               |

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.zh-CN.md#开发)维护。

## 致谢

| 项目                                                                                                               | 借用内容                   |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| [nicobailon/pi-web-access](https://github.com/nicobailon/pi-web-access)                                            | 提取器链与专用页面处理器   |
| [juicesharp/rpiv-mono · rpiv-web-tools](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-web-tools) | 薄 provider 层与提示词接口 |

两个项目都是开源的。本扩展建在它们之上，感谢作者。

## 许可证

MIT，见 [LICENSE](LICENSE)。
