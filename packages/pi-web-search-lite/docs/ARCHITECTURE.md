# 架构 · pi-web-search-lite

本包只提供两个工具：`web_search` 与 `web_fetch`。内部契约由源码和测试承载；这里只记模块边界、依赖方向、安全边界、持久化与跨模块取舍。

## 1. 模块与依赖

| 模块           | 职责与边界                                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/index.ts` | 只默认导出转调 `createExtension` 的入口，不读配置、不注册工具。                                                                                                                |
| `extension`    | 读取配置并按 `tools.*`、`activation`、`guidance.*` 注册工具；`deferred` 时在 `session_start` 激活宿主 `tool_search`，缺失时直接激活本扩展工具并警告；启动时清理旧 spill 目录。 |
| `config`       | 加载、校验配置、合并环境变量 key，产出已 clamp 的最终配置。不碰网络。                                                                                                          |
| `http`         | 扩展出站 HTTP 的唯一出口：超时、可选 UA、`AbortSignal`、手动重定向、体积上限与错误归一化。代理交给宿主的全局 `fetch`。                                                         |
| `ssrf`         | 抓取前的静态 URL 字面量判定。不解析 DNS、不发请求，不做端口白名单。                                                                                                            |
| `providers`    | 把查询翻译成某家搜索 API 请求并映射为统一结果。不依赖工具层与提取器。                                                                                                          |
| `handlers`     | 专用页面识别与处理。GitHub 经 `gh` 产出正文，Reddit 只改写主机名；跳过时返回原因。                                                                                             |
| `extractors`   | 按配置顺序执行提取器链并汇总失败原因。不区分普通页与专用页。                                                                                                                   |
| `tools`        | 编排以上模块，组装模型可见文本与 TUI/测试用 `details`。`render.ts` 唯一依赖宿主 TUI；`result.ts` 是截断、spill 与宿主工具类型的唯一适配点。                                    |

允许的跨模块边与单点依赖由 `scripts/import-graph.mjs` 声明，`pnpm check:imports` 执行。`@earendil-works/pi-coding-agent` 只出现在 `src/index.ts`（仅类型）、`src/extension/` 与 `src/tools/result.ts`；`@earendil-works/pi-tui` 只在 `src/tools/render.ts`；`node:child_process` 只在 `src/handlers/github/`。出站请求只经 `http/`，代理由 pi 的 `settings.httpProxy` 或 `HTTP(S)_PROXY` 决定，本包不读也不写代理配置。

## 2. 安全边界

- `assertPublicUrl` 只检查 URL 字面量：只放行 http/https，拒绝 URL 内嵌凭据（报错不泄露凭据）、`localhost` / `.localhost` / `.local`、空主机名，以及私有、回环、link-local、CGNAT、组播和保留的字面量 IPv4/IPv6，并把 IPv4-mapped、IPv4-translated 与 NAT64 形式按内层 IPv4 规则判定。不做 DNS 解析与 rebinding 检测；主机名解析到私网时会放行，这是明确边界。
- 每次重定向都重新做 SSRF 校验，最多 5 跳。跨 origin 重定向摘掉认证头族（`authorization`、`cookie`、`proxy-authorization`，以及以 `token`、`api-key`、`api_key`、`apikey` 结尾的头名），302/301/303 转 GET 时删除 `content-*` 请求头；跨 origin 仍带请求体时直接报错，不把 provider 请求体转发到别处。
- 先看状态码再读响应体：2xx 按 10 MiB 上限严格读取，4xx/5xx 最多读 64 KiB 诊断正文并报状态码，避免超大错误页盖掉真实状态。读体结束或中断时必须取消并释放 reader。
- `web_search` 会拒绝裁剪后为空的 query；返回条目按同一套 `assertPublicUrl` 规则过滤掉不可用来源，去掉 URL fragment 后去重，再按 `max_results` 截断；标题与摘要折叠空白并去掉控制字符。
- handler 改写出的 URL 必须重新过 `assertPublicUrl` 才能进提取器链。`raw: true` 在 handler 之前分支；`fetch.allowRaw` 为假时即使绕过 schema 传入也会抛错。
- 模型可见错误一律抛错，不在成功 `content` 中伪装失败；错误文案、工具描述和 TUI 文案用英文单行，注释与文档用中文。`details` 只给 TUI 与测试，不进模型上下文。

## 3. 结果、上下文与持久化

- 三道上限作用对象不同：`fetch.maxCharsPerPage` 管单个提取器返回的正文（保留截断前全文供 spill），`handlers.github.maxChars` 管 `gh` 渲染后的 markdown，`context.maxInlineChars` / `context.maxInlineLines` 管最终发给模型的信封；上下文上限不会超过宿主默认值。正文截断不拆开 UTF-16 代理对。
- `web_search` 超限时先为完整链接预留空间，再分配标题与摘要。`web_fetch` 的 `match` 在提取器或 `gh` 返回的全文中查找，不触发网络请求。原文或选段超限时保存的是全文，不是片段。
- 已知关键词时优先覆盖不同词，再分配剩余空间。选段按原文顺序合并。未知关键词时，只有已成功落盘、超过两屏、至少识别出三个 Markdown 标题且目录能完整放下，才用开头与目录替换截断正文。行号计入来源头，跳过围栏内的伪标题。目录不是全文索引，不能据此断言某事不存在。 全部未命中时必须给出目录或开头：只说「没有匹配」时，模型会断言页面没有这项内容，而真正原因常是措辞或语言不同。
- `finalizeContent` 统一判断原文和展示内容是否超限。主动筛选不算截断。上游已截断、原文或展示内容超限时，若 `context.spillToFile` 为真，全文写到 `<agent-dir>/pi-web-search-lite/spill/<session id>/`，同会话同毫秒重名靠序号避让；路径同时回填给 `read`。启动时只清理超过 7 天未改动的会话目录，清理失败只警告。写盘失败不抛错，正文照常返回并附一行说明。`spillToFile` 为假时不落盘也不清理旧目录。
- 配置与 spill 都跟随 pi 解析后的 agent 目录（`PI_CODING_AGENT_DIR` 优先于 `~/.pi/agent`）；显式传入配置文件只改读取路径，不移动 spill 根。

## 4. 配置与入口约束

- 配置是 `<agent-dir>/pi-web-search-lite/config.json` 单个 JSON；缺文件用全默认值。类型、枚举、未知键或非法工具名在启动时报错并列出字段；仅数值越界 clamp。至少保留一个工具启用；工具名须匹配 `^[A-Za-z][A-Za-z0-9_-]*$`，两工具不能同名且不得占用宿主工具名。残留 `proxy` 键报迁移到 pi 设置的错误。
- 默认值只在 `src/config/schema.ts` 常量与两份 README 的完整示例中维护，`test/docs.test.ts` 对账示例与校验器结果。环境变量同名 key 优先于文件，`WEB_SEARCH_PROVIDER` 覆盖 `provider`，但只在白名单内。
- `activation: "deferred"` 依赖宿主 `tool_search` 按需发现；宿主没有该工具时在 `session_start` 直接激活自身工具，行为等价 `eager`。
- 默认不发送 `promptSnippet`；内置 `promptGuidelines` 使用配置后的工具名，工具改名后提示词仍指向真实工具。

## 5. 模块内取舍与已知坑

- 搜索只用一个显式 provider，不做自动换源或并发搜索，缺 key 直接失败。`parallel` 固定 fast 模式且只发 `search_queries`；`deepseek` 优先 `summary`，`keenable` 优先 `snippet` 且固定 `live=true` 计费。
- 默认提取器链 `html` → `jina` 都不需要 key；provider 提取器要显式加入。缺 key 记录为跳过，报错或正文短于 `minChars` 记录为失败，第一个合格正文胜出；总失败时报错列出每一档原因，调用方取消则立即上抛。`jina` 会把目标 URL 交给第三方 `r.jina.ai`，在意隐私要移除。
- `html` 提取 `text/plain`、Markdown、CSV、JSON 时保留原文（不解析标签或实体），其余 HTML 先剥注释、内联 svg 与 nav/footer/aside，剥空则退回未剥版本；正文只在 `aside` 的页面会被削掉。
- `html` 输出保留结构，因为结构就是证据：标题供目录与 `match` 定位；表格必须保留空格子并展开跨行跨列，否则模型会把 X 配到错误的列；`<pre>` 不压缩空白，否则缩进敏感的代码会读错。含标题、代码或超长单元格的表按排版表处理。行内标签不产生空格，源码折行合并成空格，字面匹配才可靠。
- GitHub handler 覆盖仓库、文件、目录、issue、pull、release、commit、compare、Actions run；commit/compare 只给摘要不给 patch，actions run 先任务表再补失败步骤日志；目录列表按 `<path>/` 边界裁剪，compare 路径段编码并拒绝 `..`，二进制文件跳过；分支名含 `/` 或 `/releases/latest` 等未识别形态顺延。`gh` 探测只缓存成功与 `ENOENT`/`EACCES` 等确定结论，未登录与网络/代理故障不缓存；取消只影响发起探测的调用，不污染共享结果。
- Reddit handler 只把白名单域名与子域替换为 `handlers.reddit.baseUrl`，保留路径与查询、丢弃锚点，正文仍走全局提取器链；媒体域不改写。redlib 挑战页可能返回 HTTP 200 且字数达标，会被当成成功，必要时关闭或换自建实例。

## 6. 测试与发布

- 默认测试只用夹具与本地 stub，不碰外网；测试按模块放在 `test/<module>/`，单文件模块放 `test/` 根，跨模块回归放 `test/regression/`，只经公开边界断言。仅断言模型可见英文文案时以源码为准。
- 真链路测试与命令、前置条件统一见仓库根 README：`test/integration/` 做 provider 与 HTTP 的真链路冒烟，`test/e2e/` 跑真实 pi 会话；两者都被默认测试排除，不进 CI，发版前手动执行供参考。
- 外层发布物只含 `src/` 与 `CHANGELOG.md`（`files` 列这两项）；`test/`、`docs/`、`scripts/`、`assets/` 不进包。README 封面用 GitHub raw 地址，避免依赖未发布的资源路径。`test/package.test.ts` 与发布流水线对真实 tarball 再断言一遍。
