# 架构 · pi-ask-question-lite

本文件写模块边界、依赖方向、不变量与测试 seam。模块用法与取舍见 `docs/modules/`，字段与默认值以代码和测试为准。

## 1. 命名与拆分规则

- 一个模块一个目录，对外只经 `index.ts`。`src/index.ts` 是入口，不算模块。
- 模块名小写、职责名词：`config`、`schema`、`state`、`view`、`preview`、`component`、`extension`。
- 模块内一个文件一件事；`types.ts` 只放该模块对外的契约。
- 测试在 `test/<模块>/` 镜像；入口与组合模块由 `test/index.test.ts` 覆盖。
- 仓库级规则见 [DEC-0002](../../../docs/decisions/0002-package-conventions.md)。

## 2. 模块

| 模块 | 职责 | 内部文件 |
|---|---|---|
| `src/index.ts` | 入口（`package.json` 的 `pi.extensions`）。只默认导出 `piAsk`，转调 `createExtension`，并再导出 `MARKDOWN_CACHE_LIMIT` 供测试 | — |
| [`config`](modules/config.md) | 读 `pi-ask-question-lite/config.json`、默认值、校验（含按键格式、保留键与两两冲突）、`maxHeightRatio` 夹取 | `types.ts` `defaults.ts` `load.ts` `build.ts` `keys.ts` `reader.ts` |
| [`schema`](modules/schema.md) | 把工具入参解析成 `Question[]`，硬错误带字段路径 | `index.ts` |
| [`state`](modules/state.md) | 问答状态机：焦点、勾选、`note` / `custom` 草稿、折叠标志、推进、三个出口（`submit` / 提前提交 / `abort`） | `types.ts` `session.ts` `navigation.ts` `selection.ts` `notes.ts` `submit.ts` |
| [`view`](modules/view.md) | 行渲染与文本：Tab 栏、选项、Custom / Confirm 行、就地编辑区、preview、键提示、折叠行、宽度截断与高度预算、聊天记录的调用行与结果摘要、给模型的英文摘要 | `display.ts` `panel.ts` `result.ts` `summary.ts` |
| [`preview`](modules/preview.md) | 工具调用与结果文本、Markdown 缓存、`Text` 组件复用 | `index.ts` `markdown.ts` `text.ts` |
| [`component`](modules/component.md) | 交互组件：渲染、按键分发、note 输入与 custom 编辑器 | `index.ts` `input.ts` |
| [`extension`](modules/extension.md) | 工具注册、参数 schema、`renderCall` / `renderResult`、`execute` 与 `herdr:blocked` 配对 | `index.ts` |

## 3. 依赖方向

| 从 | 可以引用的本地模块 |
|---|---|
| `config/` | 无 |
| `schema/` | 无 |
| `state/` | `schema/`（仅 `import type`） |
| `view/` | `schema/`、`state/`（仅 `import type`） |
| `preview/` | 无 |
| `component/` | `config/`、`preview/`、`schema/`（仅 `import type`）、`state/`、`view/` |
| `extension/` | `component/`、`config/`、`preview/`、`schema/`、`state/`、`view/` |
| `src/index.ts` | `extension/`、`preview/` |

宿主包与 `node:` 的单一出口见本包 `scripts/import-graph.mjs` 的 `singleImport`：`@earendil-works/pi-coding-agent` 的取值只在 `preview/`，类型在 `component/`、`extension/` 与入口；`@earendil-works/pi-tui` 的取值在 `component/`、`extension/` 与 `preview/`；`typebox` 只在 `extension/`；`node:` 只在 `config/`。本地 `type` 边由 `typeOnlyIn` 钉住：`state/` 拿 `schema/`、`view/` 拿 `schema/` 与 `state/`、`component/` 拿 `schema/` 都必须是 `import type`。

`edges` 与上表由仓库根 `scripts/check-imports.mjs` 校验（`pnpm check:imports`）。改图时两边一起改。

渲染与按键能力集中在 `component/` 与 `preview/`，`extension/` 只做注册与执行；其余模块只收发普通值，测试不用 mock 宿主。

## 4. 不变量

- 工具入参只在 `schema/` 解析一次。`Question[]` 之后的层不再校验，坏数据到不了界面。
- `ASK_PARAMETERS` 声明 `constrainedSampling: { type: "json_schema", strict: "prefer" }`：支持严格采样的模型按 schema 生成参数，形状错误长不出来。别再往这份 schema 里加 `Type.Union`（`anyOf` 带对象或数组变体）或 `maxItems`：前者被严格子集直接拒绝，后者 Anthropic 的严格模式不收；`minItems` 只在 0 或 1 时放行。两者都会让整条工具静默退回非严格。
- `Answer` 只由 `state/` 的出口函数造。`view/` 只读，不拼字段。
- 宽度与高度一律当参数传进 `view/`。它不读 `process.stdout`，也不 import 宿主。
- 组件只有一个出口：`done(outcome)` 只调一次。Esc 与宿主 `signal` 都走这个出口（`cancel()` 幂等），进 `done` 之后的输入全部忽略。
- 回放的旧记录可能没有 `questions`：`renderResult` 只信 `details`，参数缺失时退化成最小渲染，不抛。
- `herdr:blocked` 的 `true` 与 `false` 只在 `extension/index.ts` 的一次 `try/finally` 里成对出现。
- 预览的 Markdown 渲染结果按 `(text, width)` 缓存在组件里，上限 `MARKDOWN_CACHE_LIMIT`（见 [DEC-0013](decisions/0013-preview-render-cache.md)）。键必须同时带文本与列宽：只按文本缓存会让旧列宽的行画进新列，破坏 [DEC-0004](decisions/0004-side-by-side-trim.md) 与 [DEC-0007](decisions/0007-preview-column-top-aligned.md) 的两栏约束。
- 可打印判定按整段文本走：输入法一次提交的多字符整段放行，出现任何 C0 / DEL / C1 控制字符就整段拒绝。规则与 pi-tui 的 `Input` 一致。

## 5. 测试 seam

每个模块只经一个公开边界测。

| 模块 | 测试文件 | 边界 |
|---|---|---|
| `config/` | `test/config/config.test.ts` | `loadConfig({ configPath, env })` |
| `schema/` | `test/schema/schema.test.ts` | `parseAskInput(input, limits)` |
| `state/` | `test/state/state.test.ts` | `createSession(questions)` 与 `reduce(session, action)` |
| `view/` | `test/view/view.test.ts` | `renderPanel(session, layout, style)` 与 `summarize(outcome)` |
| 入口 | `test/index.test.ts` | 注册的 `ToolDefinition` 与 `ctx.ui.custom` 拉起的组件；喂按键，看 `done` 的结果与事件。缓存用例用 `MARKDOWN_CACHE_LIMIT` 与 `Markdown.prototype.render` 的调用计数当探针 |
| 文档 | `test/docs.test.ts` | README 配置块与 `DEFAULTS` 一致 |
| 发布 | `test/package.test.ts` | `files` 与实际文件一致 |

`test/index.test.ts` 用 fake api + fake ctx，不启真终端；不 mock 模块内部。`component/`、`extension/`、`preview/` 不另建测试目录，行为由入口 seam 覆盖。

## 6. 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `README.md` / `README.zh-CN.md` | 是什么、安装、配置、用法、限制 | 模块签名、决策理由 |
| `docs/specs/` | 契约、格式、验收表、不做的 | 字段默认值细节 |
| `docs/ARCHITECTURE.md` | 模块、依赖方向、不变量、seam、本表 | 字段表、决策理由、模块用法 |
| `docs/modules/<module>.md` | 结构、用法、模块级不变量与取舍 | 依赖方向、字段表 |
| `docs/decisions/` | 背景、决定了什么、为什么、代价 | 字段表、契约细节 |
| `docs/GLOSSARY.md` | 术语的唯一命名来源 | 实现细节 |
| `docs/audit/` | 独立验收结论与质量建议 | 契约细节 |
| `docs/todos/` | 任务拆解与进度 | 契约细节 |

内容归属冲突时以本表裁决。跨文档只允许指针，不允许复述。

## 7. 约束

- 只做 TUI 问答，不做网页或纯文本降级（[DEC-0003](decisions/0003-tui-only.md)）。
- Esc 中止整轮工具调用并让模型知道，不静默返回空答案（[DEC-0001](decisions/0001-esc-aborts-turn.md)）。
- 宿主包、`typebox`、`node:` 的出现位置由 `scripts/import-graph.mjs` 的 `singleImport` 钉住。
- 交付前跑 `pnpm --filter pi-ask-question-lite check`。
