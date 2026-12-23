# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。0.x 期间破坏性变更走 minor 号，条目里标 **BREAKING**。

## 0.16.1 — 2026-12-24

- 改：`web_search` 先裁剪 query 并拒绝空搜索；返回结果按公开 URL 规则过滤，去掉 fragment 去重后再限制条数；标题与摘要折叠空白并去掉控制字符；结果头改用配置后的工具名。
- 修：SSRF 拒绝 URL 内嵌凭据且报错不泄露凭据；补拦 IPv4-translated、IPv4-compatible 与 NAT64 等形式，并把 198.18.0.0/15 纳入保留网段。
- 修：跨 origin 重定向不再转发请求体；301/302/303 转 GET 时删除 `content-*` 头；跨 origin 还会摘掉 `cookie` 与 `proxy-authorization`。
- 修：HTML 提取器对纯文本、Markdown、CSV、JSON 原样返回；截断不再拆开 UTF-16 代理对；提取器链在每档前后检查取消。
- 开发：真链路冒烟移到 `test/integration/`（`pnpm test:integration`），真实 pi 会话测试放在 `test/e2e/`（`pnpm test:e2e`），两者仍不进默认测试与 CI。

## 0.16.0 — 2026-12-11

- 改：默认不再自报 User-Agent；`userAgent` 为空串时不发送自定义头，由运行时补默认值，配置后才发送。

## 0.15.4 — 2026-12-11

- 修：取消单次 GitHub 抓取不影响其他请求。在 Pi 运行期间登录 `gh` 后可恢复抓取。
- 修：GitHub 目录不存在时回落到普通抓取。落盘正文保留截断前的全文。
- 修：搜索结果数的配置不再接受小数。
- 修：配置和全文落盘目录跟随 Pi，支持 `PI_CODING_AGENT_DIR` 中的 `~/`。

## 0.15.3 — 2026-12-10

- 修：搜索和抓取拒绝未声明的参数，不再静默忽略拼错的字段。
- 改：提示词写明搜索结果数的默认值与范围，以及抓取限制和截断行为。

## 0.15.2 — 2026-12-10

- 无运行时变更：入口拆到 `extension/`，`tools/` 增加统一入口；模块页、决策和 README 一并改写。升级不改变工具行为。

## 0.15.1 — 2026-12-04

- 修：`fetch` 的 `raw` 参数不再被标成必填，schema 的 `required` 只剩 `["url"]`。
- 修：GitHub 子目录链接按 `<path>/` 的目录边界过滤整仓递归列表，`src` 不再命中 `srcs`，标题补上子目录。
- 修：GitHub compare 链接两侧按 `/` 分段编码，含 `..` 段的地址判为不匹配，回落到普通抓取。
- 修：`gh` 探测不再把超时、取消、非 `ENOENT`/`EACCES` 的失败当成「未安装」并写进缓存。只有确定结论才缓存。
- 改：取消时改为抛 `AbortError`，不再返回 `skipped`。
- 修：超大错误响应不再被判成 `response_too_large`。4xx/5xx 的正文最多读 64 KiB 后截断，直接报 `http_status` 与状态码。
- 修：SSRF 检查补上 IPv6 组播 `ff00::/8` 与 IPv4-translated `::ffff:0:0/96`，两类都按不可访问处理。

## 0.15.0 — 2026-11-30

**BREAKING**：删掉配置项 `proxy` 和整套自建代理链路。出站请求改走宿主的全局 `fetch`，代理跟随 pi 的 `settings.httpProxy` 或 `HTTP(S)_PROXY`（DEC-0015）。老配置里残留 `proxy` 键会让加载失败并报 `proxy: moved to pi settings (httpProxy)`，删掉这个键即可。

- 不再有代理回退、连续失败冷却与结果头提示（DEC-0013 作废）。代理坏掉时错误直接出现在工具结果里，`UND_ERR_PRX_CONN` 这类 code 会带出来。
- 删掉 `undici` 依赖：扩展的 module import 从约 200 ms 降到约 105 ms。
- gh 子进程改为继承宿主环境变量，不再由扩展注入 `HTTP(S)_PROXY`，也去掉直连复核。带代理时 gh 的「token 无效」误报不再被拆穿，但结论不缓存，网络恢复后自动重探。
- `http:` 目标经代理时也走 CONNECT 隧道（pi 的 dispatcher 设了 `proxyTunnel: true`），与旧版的 absolute-form 不同。
- 仓库：删掉 `test/undici-surface.test.ts` 与每日依赖审计工作流。

## 0.14.2 — 2026-11-25

- 无运行时变更：README 封面图挪到标题下面，语言切换挪到封面之后。
- 语言切换不再用加粗表示当前页：当前语言写成纯文本排第一，另一个才是链接，如 `English | [简体中文](README.zh-CN.md)`。

## 0.14.1 — 2026-11-25

- 无运行时变更：这一版与 0.14.0 的内容相同，随本轮其余四个包一起重发。

## 0.14.0 — 2026-11-21

- 截断后的全文改落到 `<agent dir>/pi-web-search-lite/spill/<会话 id>/<工具>-<时间戳>.md`，与 `config.json` 同层，跟着 `PI_CODING_AGENT_DIR` 走。每个会话一个子目录，启动时删掉 7 天没动过的会话目录。旧版本写在系统临时目录；那些 `%TEMP%/pi-web-search-lite-*` 目录不由扩展清理，留给你自己删（DEC-0014）。
- 写盘失败不再让整次抓取失败：正文照常返回，末尾一行写明没写成。
- 单次响应体超过 10 MiB 直接报 `response_too_large`，不再整页读进内存。
- 调用方取消时提取器链立刻停止，不再把「你自己取消」伪装成「所有提取器失败」。
- 本地 HTML 提取先剥注释、内联 svg 与 nav/footer/aside，减少导航与版权噪音。剥完没正文时退回未剥版本。
- SSRF 拦截新增 100.64.0.0/10（CGNAT）与 224.0.0.0/4 起的组播/保留地址；含多个 `::` 的非法 IPv6 不再被误解析。
- 同一代理串在进程内复用 `ProxyAgent`，不再每次工具调用新建连接池。

## 0.13.1 — 2026-11-13

- reddit 默认 redlib 实例改成 `https://redlib.nadeko.net`。旧的 catsarch 实例不可用。想换实例或关掉改写仍走 `handlers.reddit`。

## 0.13.0 — 2026-11-10

- GitHub 页面多认三类：`commit/<sha>`、`compare/a...b`、`actions/runs/<id>`。commit 与 compare 只给摘要（作者、时间、增删行数、提交与文件清单），不给 patch：完整 diff 在本地 `git clone` 更合适。actions run 先取任务表，再补一次只看失败步骤的日志，没有失败步骤就只留任务表。
- GitHub 页面类型没路由时不再静默。此前直接走提取器链，看不出为什么没走 gh。现在结果头写一行原因，`details.handlerSkips` 里也有。形状不认时不探测 gh。
- 文件页取到二进制时改成 skipped 顺延。此前把 gh 的 stdout 当文本拼进正文，图片变成一段乱码。

## 0.12.0 — 2026-11-09

- **BREAKING**：`promptSnippet` 默认不再发送。工具列表里的一行不再出现。此前默认发 `Search the web` 与 `Extract URL text`。这一行与 `promptGuidelines` 重复。另三个扩展本就不发。需要时用 `guidance.<tool>.promptSnippet` 覆盖。

## 0.11.1 — 2026-11-03

- 发布：`CHANGELOG.md` 进 `files`。此前 tarball 里没有它，pi 更新扩展后看不到变更。本版起补上。首次更新到本版时，"Extension Updates" 下只有这一条。

## 0.11.0 — 2026-11-01

- **BREAKING**：源码并入 [setwhite/pi-extensions](https://github.com/setwhite/pi-extensions)，只从 npm 安装。pi 的 git 安装只认仓库根，指不到子目录。`git:` 安装留在旧仓，不再更新。
- 开发：CI、发布、提交前闸、lockfile 与行尾策略收成仓库一份。提交前闸改跑全部三个包。

## 0.10.0 — 2026-11-01

- 代理故障不再拖死全部请求。有代理时先走代理。传输层失败（连不上 / 超时）时改直连，重试一次。连续 3 次失败后，60 秒内只直连，到期自动再试。降级写进结果头一行，含重试间隔（DEC-0013）。
- **BREAKING**：`timeoutMs` 改为每次尝试各一份。此前一份预算覆盖整个请求，含全部重定向跳与读 body。现在每次传输尝试各有一份。代理连不上、改直连时，最坏延迟是两份之和（默认 60 秒）。靠 `timeoutMs` 卡总耗时的配置要按两倍留余量。
- gh 探测不再把网络故障说成「未登录」。配置了 `proxy` 时先带代理探，失败再去掉代理复核一次（复核预算 `min(timeoutMs, 5s)`）。业务命令走探测走通的那条路。带代理的结论一律不缓存，只有直连复核算数，缓存键也带上代理。此前一次代理故障会让本会话所有 GitHub 链接都不走 gh，原因还写着 `gh is not authenticated`。实测代理不通时，gh 自己就会报 `The token in keyring is invalid.`。

## 0.9.0 — 2026-10-25

- guidance 的 `description` 与 `promptSnippet` 接受空串。`""` 把内置提示词替换为空值。此前报 `expected a non-empty string` 并拒绝加载。纯空白与 `null` 仍然报错。

## 0.8.4 — 2026-10-25

- 无运行时变更（运行时与 0.8.3 相同）。模块文档收口为取舍、坑与指针，契约以代码与测试为准（DEC-0011）。任务台账迁到 `docs/todos/`。
- 文档：新增 DEC-0012（e2e 只在发版前手动跑，不进 CI）。README 中英两版按 STE10 重写。
- 开发：删掉 7 处复述请求形状的文件头注释。三个回归测试的头部注释去掉失效的任务号。

## 0.8.3 — 2026-10-22

- 升级 `undici` 8.10.2 → 8.12.3。修掉重复 `Content-Encoding` 头导致的解压失败（8.11.0）。抓取拿到的正文不再可能解成乱码。
- 开发：新增 `test/undici-surface.test.ts`，钉住四条隐式契约：`badPortsSet` 的内部路径、http 目标经代理走 absolute-form 不建隧道、响应自动解压、错误 cause 链带底层 code。undici 升级流程写进 `docs/modules/http.md` 的「依赖升级」。
- 开发：`files` 与依赖方向不再靠 review。`test/package.test.ts` 断言发布物（新增顶层模块漏写目录即红）。`pnpm check:imports` 执行 `docs/ARCHITECTURE.md` §2 的边与四处「模块出口」。发布流水线在 publish 前再对真实 tarball 断言一遍。
- 开发：新增 `pnpm test:e2e`（真链路冒烟：8 家 provider 按 key 跳过，加一个公开页抓取），不进 CI。`pnpm test` 只跑夹具。
- 开发：CI 显式 `pnpm install --frozen-lockfile`（不再依赖 action 的隐式安装）、`biome check --error-on-warnings`、`timeout-minutes: 10`，action 按 commit SHA 固定。新增每日 `pnpm audit --prod` 工作流。新增 `.githooks/pre-commit`（`git config core.hooksPath .githooks` 启用）。
- 文档：`docs/modules/config.md` 删掉默认值列。默认值唯一来源改为 `schema.ts` 常量与根 README「完整示例」。此前三处同源，无人对账。

## 0.8.2 — 2026-10-21

- 无运行时变更（运行时与 0.8.1 相同）。新增 `.gitattributes`（`* text=auto eol=lf`），把仓库与工作区的行尾固定成 LF。CI 恢复 Windows runner。此前为躲 CRLF 与 biome `lineEnding lf` 的冲突，只跑 Linux。

## 0.8.1 — 2026-10-18

- 无运行时变更（运行时与 0.8.0 相同）。CI 只跑 Linux：Windows runner 的 `core.autocrlf=true` 会让 checkout 出来是 CRLF，与 biome 的 LF 默认冲突，lint 必红。README 中英两版补「发版」一行。模块文档把代理转发形态改成实测口径：`http:` 目标走 absolute-form，只有 `https:` 目标才建 CONNECT 隧道。

## 0.8.0 — 2026-10-18

- 出站请求失败的错误文案带上底层原因（`connect ECONNREFUSED …`、`getaddrinfo ENOTFOUND …`、`bad port`）。此前模型只能看到 undici 的 `fetch failed`，无从判断该换域名还是重试。
- 跨域重定向摘掉的认证头从 `authorization` 扩到整个头名族（`x-api-key`、`x-subscription-token` 等以 `token` / `api-key` / `api_key` / `apikey` 结尾的头名）。此前 exa / parallel / keenable 的 key 会随 30x 转发到新域。
- GitHub release 链接的 tag 与 blob / tree 的 ref 走同一套校验。gh 参数用 `--` 分界，`/o/r/releases/tag/--repo` 不再被当成开关。含控制字符的 tag 落到提取器链，不再把 Node 的 `must be a string without null bytes` 透给模型。
- 开发：新增 `pnpm lint`（biome 的 lint + 格式闸）。CI 与发布流水线跑同一条命令。

## 0.7.0 — 2026-10-18

- 新增 parallel / keenable / deepseek 三家。三家既是搜索源（`provider`），也是提取器（`fetch.extractors`）。key 走 `PARALLEL_API_KEY` / `KEENABLE_API_KEY` / `DEEPSEEK_API_KEY` 或 `config.apiKeys.*`。
- README 的最小可用配置补上 `provider`。此前只演示 tavily 的 key，换源时看不出来要改哪里。

## 0.6.1 — 2026-10-18

- 无功能变更（运行时与 0.6.0 相同）。文档重构：模块文档移入 `docs/modules/`（npm 包内不再含这 7 份 README），决策拆成 `docs/decisions/`，新增本文件与 `docs/GLOSSARY.md`。

## 0.6.0 — 2026-10-11

- **BREAKING**：`web_search` 移除 per-call `provider` 参数。换源只走 `WEB_SEARCH_PROVIDER` / `config.provider`（DEC-0001）。
- `web_fetch` 折叠行标注最终提取来源，如 `✓ Fetched: 标题 (exa)`。

## 0.5.0 — 2026-10-11

- 新增 reddit handler：默认把 reddit 域名换成 redlib 实例，再交给提取器链（DEC-0009）。

## 0.4.0 — 2026-10-10

- 无功能变更：文档精简，README 加封面图。

## 0.3.0 — 2026-10-10

- 新增 firecrawl / perplexity 搜索源与 firecrawl / jina 提取器。

## 0.2.0 — 2026-10-10

- `fetch.allowRaw` 默认关闭（`raw` 参数不进 schema）。默认提取链改为 `html` → `jina`。`handlers.github.timeoutMs` 改为 30s，与 HTTP 超时一致。
- 新增英文 README。新增 npm 发布工作流（OIDC 可信发布）。

## 0.1.0 — 2026-10-09

- 首个发布：`config/`（单 JSON + 环境变量 key）、`http/`（代理 / 超时 / 重定向）、`ssrf/`、`providers/`（tavily / brave / exa）、`handlers/`（GitHub）、`extractors/`（tavily / exa / html）、`tools/` 与结果信封、入口注册、TUI 渲染、CI。
