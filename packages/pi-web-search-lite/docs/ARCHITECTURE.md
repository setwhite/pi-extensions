# 架构 · pi-web-search-lite

本文件写模块边界、依赖方向、不变量与测试 seam。模块内部签名、字段、异常以代码与测试为准，模块页只写代码读不出的内容，见 `docs/modules/`。

## 1. 命名与拆分规则

- 一个模块一个目录，对外只经 `index.ts`。`src/index.ts` 是入口，不算模块。
- 模块名小写、职责名词；集合型模块用复数（`providers`、`extractors`、`handlers`）。
- 模块内一个文件一件事，多文件模块在目录内平铺（如 `src/providers/tavily.ts`）。
- 模块文档放 `docs/modules/<module>.md`，与模块同名；子模块页用 kebab-case。
- 测试放 `test/<module>/`，跨模块回归放 `test/regression/`。
- 仓库级规则见 [DEC-0002](../../../docs/decisions/0002-package-conventions.md)。

## 2. 模块

| 模块                                  | 职责                                                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`                        | 只默认导出 `piWebSearchLite`，转调 `createExtension`。不读配置、不注册工具                                                                                                            |
| [`extension`](modules/extension.md)   | 入口装配：读配置，按 `tools.*` / `activation` / `guidance.*` 注册两个工具；`deferred` 时在 `session_start` 激活内置 `tool_search`；启动时清理旧 spill。只有扩展入口，不导出可复用 API |
| [`config`](modules/config.md)         | 加载、校验、clamp 配置文件，校验 provider 取值，合并 key 来源（env 优先）。不碰网络                                                                                                   |
| [`http`](modules/http.md)             | 扩展自身出站 HTTP 的唯一出口：超时、UA、`AbortSignal`、错误归一化。代理由宿主的全局 fetch 负责，本模块不碰。不认 provider 语义                                                        |
| [`ssrf`](modules/ssrf.md)             | 抓取前的静态 URL 判定：协议、主机名、字面量 IP，不做端口白名单。不解析 DNS、不发请求                                                                                                  |
| [`providers`](modules/providers.md)   | 把一次查询翻译成某搜索 API 的请求与统一结果形状。不认识提取器与工具层                                                                                                                 |
| [`handlers`](modules/handlers.md)     | 识别专用页面 URL。github 产出已清洗正文，自带 `gh` 子进程；reddit 只换域名后交给链。不命中返回 `null`，跳过返回 `skipped`                                                             |
| [`extractors`](modules/extractors.md) | 按配置顺序尝试多个正文提取器，失败时汇总原因。不关心 URL 是普通页还是专用页                                                                                                           |
| [`tools`](modules/tools.md)           | 编排以上模块，产出模型可读的 `content` 与渲染用 `details`。`render.ts` 负责 TUI 调用行与结果行，`result.ts` 是宿主能力的唯一 import 点                                                |

## 3. 依赖方向

下图路径都相对 `src/`。

```
index.ts
  └─→ extension/index.ts
        ├─→ config/index.ts（不依赖任何业务模块）
        └─→ tools/search.ts ─→ providers/ ─┐
            tools/fetch.ts ──→ extractors/ ─┴─→ http/index.ts ─→ ssrf/index.ts
                             ├─→ handlers/（gh 子进程，不走 http/）
                             └─→ ssrf/index.ts（入口 URL 校验）
tools/{search,fetch}.ts ─→ tools/result.ts（宿主截断工具） / tools/render.ts（pi-tui）
```

主图未画的补充边：

- 值边：扩展入口从 Pi 取 agent 目录。`src/tools/{search,fetch}.ts → src/tools/render.ts`。这条边把 `renderCall` / `renderResult` 挂到工具定义上。
- 运行时依赖：`src/http/index.ts` 调宿主的 `globalThis.fetch`，不是 import 边。代理与 dispatcher 由 pi 装好的那份 fetch 负责（[DEC-0015](decisions/0015-proxy-follows-pi.md)）。
- type-only 边：`src/index.ts ⇢ 宿主 ExtensionAPI`；`src/extension/index.ts ⇢ 宿主 ExtensionAPI`；`src/tools/render.ts ⇢ src/tools/{search,fetch}.ts`，复用 `SearchDetails` / `SearchParams`、`FetchDetails` / `FetchParams`。

规则：

- 只能沿图中箭头依赖，禁止反向 import。`src/index.ts` 只依赖 `extension/`。`config/` 不 import 业务模块。`ssrf/` 不依赖仓库内其它模块。`http/` 只依赖 `ssrf/`。
- `providers/` / `extractors/` / `handlers/` 三者互不依赖。需要组合时由 `tools/` 编排。
- 宿主包 `@earendil-works/pi-coding-agent` 在生产代码里只出现三处：`src/index.ts` 只取类型，`src/extension/index.ts` 取 agent 目录，`src/tools/result.ts` 取结果截断函数。`@earendil-works/pi-tui` 只在 `src/tools/render.ts`。
- 上述边与模块出口由仓库根 `scripts/check-imports.mjs` 执行（`pnpm check:imports`）。改图时同步改本包 `scripts/import-graph.mjs` 的 `edges` / `singleImport`。

## 4. 不变量

- 出站请求只经 `http/`。下层不直接调 `fetch`，也不各自装超时与 UA。
- 抓取前必须过 `ssrf/` 的静态判定。`handlers/` 改写 URL 后要重跑 `assertPublicUrl` 才能进链。
- 模型可见文本只由 `tools/` 组装。下层只产出结构化错误与原因片段：handler 的 skip reason、extractor 的链失败汇总、provider 的缺 key 文案。
- 所有结果都经 `finalizeContent`（宿主截断 + spill）。错误一律 `throw`，不在 `content` 里伪装成功（[DEC-0008](decisions/0008-throw-errors-english-prompts.md)）。spill 写盘失败例外：正文照常返回，用一行写清没写成（[DEC-0014](decisions/0014-spill-in-agent-dir.md)）。
- `raw` 分支在 handler 之前，不调用 `runPageHandlers`。`fetch.allowRaw` 为假时，即使绕过 schema 传 `raw: true` 也抛错。
- `details` 只给 TUI 与测试，不进模型上下文。
- 工具描述与界面文案用英文，注释与文档用中文。

## 5. 测试 seam

- 测试统一放包根 `test/`。单文件模块的测试放根（如 `test/http.test.ts`），多文件模块建子目录（如 `test/providers/tavily.test.ts`），跨模块回归放 `test/regression/`，共享夹具用 `fixtures.ts` / `stub.ts`。
- 只经模块的公开边界测；不 mock 模块内部协作者。断言运行时文案时，必须与源码英文一致。
- 需要 key 与外网的真链路冒烟放 `test/e2e/`，只由 `pnpm test:e2e` 拉起，永不进 CI（[DEC-0012](decisions/0012-e2e-manual-only.md)）。
- `extension/` 不单独立测试目录；注册与 deferred 激活由 `test/index.test.ts` 覆盖。
- 发布物由 `test/package.test.ts` 与发布流水线的 tarball 断言守。

## 6. 文档职责

| 文件                                                  | 只写                                               | 不写                                                 |
| ----------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| 根 `README.md`（英文）/ `README.zh-CN.md`（中文镜像） | 是什么、功能、安装、配置、用法、参考项目、文档指针 | 选型理由、模块签名、开发命令                         |
| `CHANGELOG.md`                                        | 各发布版本的用户可见变更                           | 契约与理由                                           |
| `docs/decisions/`（一条一文件）                       | 背景、决定了什么、为什么、不做什么                 | 字段表、契约细节                                     |
| `docs/ARCHITECTURE.md`                                | 模块划分、依赖方向、不变量、seam、本表             | 模块内部签名与字段                                   |
| `docs/modules/<模块>.md`                              | 代码读不出的原因、顺序、副作用、不变量与取舍       | 其它模块的内容；代码或测试已表达的 API、契约、默认值 |
| `docs/GLOSSARY.md`                                    | 本扩展特有术语的唯一命名来源                       | 实现细节                                             |

内容归属冲突时以本表裁决。跨文档只允许指针，不允许复述内容。

## 7. 约束

- 发布产物只有 `src/` 与根 `CHANGELOG.md`（`files` 列这两项）。`CHANGELOG.md` 进包，pi 才能读它显示更新日志。
- 根 README 的封面图放 `assets/`，不进发布产物，README 里用 GitHub raw 绝对地址引用。
- 手动验收用隔离 agent 目录：`PI_CODING_AGENT_DIR=<临时目录> pi --extension ./src/index.ts -p "<prompt>"`。临时目录只放真实 `auth.json` 与最小 `settings.json`。
- 四条闸是 `pnpm lint`、`pnpm check:imports`、`pnpm typecheck`、`pnpm test`，提交前钩子与 CI 跑同一批。交付前跑这四条，发版前另跑 `pnpm test:e2e`。
- 新增能力不得改动依赖方向。必须改动时，先更新本文件与 `scripts/import-graph.mjs`。
