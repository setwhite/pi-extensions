# pi-web-search-lite

[English](README.md) | 简体中文

![pi 会话：web_search 用 exa 搜到 5 条结果，web_fetch 紧接着抓到第一页正文](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-web-search-lite/assets/cover.png)

本扩展提供两个工具：`web_search` 搜网页，`web_fetch` 抓正文。出站请求跟随 pi 的代理设置（`httpProxy` 或 `HTTP(S)_PROXY`）。

## 功能

- 八个搜索源里选一个：tavily、brave、exa、firecrawl、perplexity、parallel、keenable、deepseek。不会自动切换到另一个。
- 按 `fetch.extractors` 的顺序抓取，默认链是 `html` → `jina`，两者都不需要 key。缺 key、报错或正文短于 `minChars` 时改用下一个。
- GitHub 的仓库、文件、目录、issue、pull、release、commit、compare、Actions run 页面在 `gh` 已安装并登录时交给它处理。其余 GitHub 页面用提取器链。`gh` 未安装或未登录时，抓取改用提取器链，结果里写明原因。
- Reddit 只把域名换成 redlib 实例，正文仍由提取器链抓取。
- 拒绝内网与回环地址，每一跳重定向都复查。判定只看 URL 字面量，不解析 DNS。
- 超过上限就截断。`context.spillToFile` 为 true 时，全文写入 `<agent-dir>/pi-web-search-lite/spill/<会话 id>/`，路径写回结果，供 `read` 继续读取；7 天没动过的会话目录在启动时删掉。`spillToFile` 为 false 时不写入文件，也不清理旧目录。
- 工具名、各工具开关和全局 `activation` 都可配置。`activation: "deferred"` 把两个工具交给宿主 `tool_search` 按需发现，减少常驻上下文。
- `guidance` 可逐字段覆盖内置英文提示词。

## 安装

```bash
pi install npm:pi-web-search-lite
```

需要 Node `>= 22.19`。先选一个搜索源，在配置文件或对应环境变量里填好它的 API key，再调用工具。

`gh` 可选：安装 GitHub CLI，再运行 `gh auth login`。`gh` 不可用时，GitHub 页面改用提取器链。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

## 使用

模型直接调用这两个工具，不经过命令。

### 工具

`web_search({ query, max_results? })`

| 参数          | 类型    | 必填 | 说明                                                                                    |
| ------------- | ------- | ---- | --------------------------------------------------------------------------------------- |
| `query`       | string  | 是   | 搜索词。                                                                                |
| `max_results` | integer | 否   | 结果条数，限制在 `1..search.maxResultsLimit`。缺省取 `search.defaultMaxResults`，即 5。 |

`web_fetch({ url, raw? })`

| 参数  | 类型    | 必填 | 说明                                                                                                                |
| ----- | ------- | ---- | ------------------------------------------------------------------------------------------------------------------- |
| `url` | string  | 是   | http(s) 地址。内网与回环地址会被拒绝。                                                                              |
| `raw` | boolean | 否   | 只在 `fetch.allowRaw: true` 时存在。传 true 返回原始响应体，跳过 GitHub handler 与提取器链，只过 `context.*` 截断。 |

`web_search` 每条结果给一段：序号、标题、URL、摘要。零命中时打印 `No results returned.`

`web_fetch` 先给标题、`Source:`、`Extracted by:`（实际处理该页的 handler 或提取器）、可能出现的跳过说明，再给正文。正文被截断时结果里标明，并且 `spillToFile` 为 true 时一并给出全文路径。

失败一律抛错。消息指到字段、HTTP 状态或超时来源。

## 配置

配置只有一个 JSON 文件：`<agent-dir>/pi-web-search-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。修改配置后执行 `/reload` 或重启 pi 生效。文件不存在时全部取默认值。

类型错、枚举值错或未知键都会让启动失败，消息指出字段。数值越界限制在允许区间。至少保留一个工具启用。示例里的 `//` 只用于讲解，实际文件必须是严格 JSON。

工具名：`tools.*.name` 必须匹配 `^[A-Za-z][A-Za-z0-9_-]*$`，两个工具的 name 不能相同，也不能占用宿主已有的工具名（`bash`、`edit`、`find`、`grep`、`ls`、`powershell`、`read`、`write`、`tool_search`）。

配置里还留着 `proxy` 键会启动失败，消息指向 pi 的 `httpProxy`；删掉这个键即可。

`activation` 为 `deferred` 时，两个工具由宿主 `tool_search` 按需发现。宿主没有 `tool_search` 时，改为在会话开始时直接激活。

**最小配置**：选一个搜索源，填这个搜索源的 key。默认搜索源是 tavily。

```json
{
	"provider": "exa",
	"apiKeys": { "exa": "你的key" }
}
```

key 也可以放在环境变量里（`TAVILY_API_KEY` / `BRAVE_API_KEY` / `EXA_API_KEY` / `FIRECRAWL_API_KEY` / `PERPLEXITY_API_KEY` / `PARALLEL_API_KEY` / `KEENABLE_API_KEY` / `DEEPSEEK_API_KEY` / `JINA_API_KEY`）。环境变量优先于文件，`WEB_SEARCH_PROVIDER` 可临时覆盖 `provider`。

**完整示例**：下面列出全部配置项，每个键都有注释。除 key、`userAgent` 与 guidance 是示例值外，其余取值就是默认值。

```jsonc
{
	// 搜索源：tavily | brave | exa | firecrawl | perplexity | parallel | keenable | deepseek。可用 WEB_SEARCH_PROVIDER 环境变量覆盖
	"provider": "tavily",
	// API key：需要哪个源就填哪个键。也可以改用环境变量，环境变量优先
	// 环境变量名：TAVILY_API_KEY / BRAVE_API_KEY / EXA_API_KEY / FIRECRAWL_API_KEY / PERPLEXITY_API_KEY / PARALLEL_API_KEY / KEENABLE_API_KEY / DEEPSEEK_API_KEY / JINA_API_KEY
	"apiKeys": {
		"tavily": "tvly-你的key",
		"brave": "你的key",
		"exa": "你的key",
		"firecrawl": "fc-你的key",
		"perplexity": "pplx-你的key",
		"parallel": "你的key",
		"keenable": "keen_你的key",
		"deepseek": "sk-你的key",
		"jina": "jina-你的key"
	},

	// 单次请求的超时（毫秒）
	"timeoutMs": 30000,
	// 出站 User-Agent。不写则自动用「包名/版本」
	"userAgent": "my-agent/1.0",

	// 工具开关与改名。名字须字母开头，只含字母、数字、下划线或连字符，两个工具不能同名，也不能沿用宿主的工具名
	"tools": {
		"web_search": { "enabled": true, "name": "web_search" },
		"web_fetch": { "enabled": true, "name": "web_fetch" }
	},
	// 两个工具共用。eager：常驻上下文。deferred：由宿主 tool_search 按需发现，更省上下文
	"activation": "eager",

	// 覆盖内置提示词。不配就用内置的英文单行。每个工具（web_search / web_fetch）可覆盖三个字段：
	//   description        工具描述。会进入工具检索的语料，建议英文。"" = 清空
	//   promptSnippet      工具列表里的一行短语。默认不发。"" = 不在工具列表里显示
	//   promptGuidelines   系统提示 Guidelines 区的规则，字符串数组。[] = 不追加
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
				"web_fetch: use to get full text of a URL, e.g. docs or URLs found by web_search."
			]
		}
	},
	// 进入模型前的最后一步。内容超过任一上限就截断。null = 用宿主默认上限。写大于宿主上限的值不生效
	"context": {
		"maxInlineChars": null, // 按字节截断（下限 1000。写小了会被抬到 1000）
		"maxInlineLines": null, // 按行截断（下限 50）
		"spillToFile": true // 截断时把完整文本写到 <agent-dir>/pi-web-search-lite/spill/<会话>/web-{search,fetch}-<时间戳>.md，路径写回结果供 read 继续读取。false = 全文丢弃，也不清理旧目录。true 时，7 天没动过的会话目录在启动时删掉
	},
	// 搜索条数：max_results 缺省取多少、最多允许多少
	"search": { "defaultMaxResults": 5, "maxResultsLimit": 10 },
	// 抓取：extractors 是提取器链。按顺序逐个尝试，采用第一个可用的结果。缺 key、报错、正文太短都改用下一个
	// 推荐顺序 html → 你的 provider → jina：html 与 jina 不需要 key。tavily / exa / firecrawl / parallel / keenable / deepseek 六家既是搜索源也是提取器
	"fetch": {
		"extractors": ["html", "jina"],
		"minChars": 200,
		"allowRaw": false, // 打开后 web_fetch 才会多出 raw 参数（返回原始响应，跳过 handler 与提取器链）
		"maxCharsPerPage": 150000 // 单页正文上限（不含 GitHub handler）
	},
	// 专用页面优先交给对应 handler。github 直接使用 gh 的输出。reddit 只换域名，再交给提取器链。跳过（失败或关掉）时改用下一步，原因作为注记打印在结果里
	"handlers": {
		"github": {
			"enabled": true, // false = 完全不碰 gh。GitHub URL 走提取器链
			"command": "gh", // execFile 直连、不经 shell：只能写可执行文件（PATH 名或绝对路径），不能带参数。Windows 上 .cmd/.bat 会失败
			"timeoutMs": 30000, // 每个 gh 子进程的超时。可用性探测（gh --version 与 gh auth status）按 command 在进程内缓存，改完要 /reload
			"maxChars": 150000 // gh 输出渲染成 markdown 后的截断上限
		},
		"reddit": {
			"enabled": true, // false = 不换域名。reddit URL 原样走提取器链。不想把链接交给第三方实例就关掉
			"baseUrl": "https://redlib.nadeko.net" // reddit 只换域名（path 照抄）交给 redlib 实例，正文仍由提取器链抓。可填自建实例，带子路径也行
		}
	}
}
```

每个键都可省略。取值范围与字段语义见 `src/config/schema.ts` 与 `src/config/validate.ts`。

## 文档

| 文档                                 | 内容                           |
| ------------------------------------ | ------------------------------ |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、依赖方向、不变量与测试点 |
| [GLOSSARY](docs/GLOSSARY.md)         | 一个概念只用一个词             |
| [Modules](docs/modules/)             | 代码读不出的内容               |
| [Decisions](docs/decisions/)         | 选型与「不做什么」             |
| [CHANGELOG.md](CHANGELOG.md)         | 发布记录                       |

## 致谢

| 项目                                                                                                               | 借鉴内容                          |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| [nicobailon/pi-web-access](https://github.com/nicobailon/pi-web-access)                                            | 提取器链、专用页面 handler 的思路 |
| [juicesharp/rpiv-mono · rpiv-web-tools](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-web-tools) | provider 适配层、提示词配置       |

两个项目都是开源的。本扩展基于它们，谢谢作者。

## 许可证

MIT，见 [LICENSE](LICENSE)。
