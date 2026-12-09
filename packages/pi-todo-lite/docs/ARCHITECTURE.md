# 架构 · pi-todo-lite

本文件写模块边界、依赖方向、不变量与测试 seam。模块用法与取舍见 `docs/modules/`，字段与默认值以代码和测试为准。

## 1. 命名与拆分规则

- 一个模块一个目录，对外只经 `index.ts`。`src/index.ts` 是入口，不算模块。
- 模块名小写、职责名词：`config`、`plan`、`view`、`tool`、`command`、`overlay`、`extension`。
- 模块内一个文件一件事；`types.ts` 只放该模块对外的契约。
- 测试在 `test/<模块>/` 镜像；入口与组合模块由 `test/index.test.ts` 覆盖。
- 仓库级规则见 [DEC-0002](../../../docs/decisions/0002-package-conventions.md)。

## 2. 模块

| 模块 | 职责 | 内部文件 |
|---|---|---|
| `src/index.ts` | 入口（`package.json` 的 `pi.extensions`）。只默认导出 `piTodo`，转调 `createExtension`，并再导出 `compareByName` 供测试 | — |
| [`config`](modules/config.md) | 读 `config.json`、默认值、校验、三处 clamp。只碰 `node:fs` / `node:path` / `node:os` | `types.ts` `defaults.ts` `key.ts` `reader.ts` `build.ts` `load.ts` |
| [`plan`](modules/plan.md) | 计划语义：类型、校验、回放、给模型的文本。不 import 任何东西 | `types.ts` `validate.ts` `replay.ts` `format.ts` |
| [`view`](modules/view.md) | 显示与文本：浮窗的行、底栏那一行、`/todos` 文本、markdown 导出与解析。只从 `plan/` 取类型 | `table.ts` `markdown.ts` |
| [`tool`](modules/tool.md) | 工具注册、参数 schema、校验与提交 | `index.ts` `schema.ts` |
| [`command`](modules/command.md) | `/todos` 子命令、参数补全、导出与导入的文件 IO | `index.ts` `complete.ts` `file.ts` `text.ts` |
| [`overlay`](modules/overlay.md) | 浮窗、状态行、折叠与窄屏让位 | `index.ts` `widget.ts` |
| [`extension`](modules/extension.md) | 组合根：配置、任务快照、工具、命令、浮窗与宿主事件 | `index.ts` |

## 3. 依赖方向

依赖只能从上往下。反向引用不允许。

| 从 | 可以引用的本地模块 |
|---|---|
| `config/` | 无 |
| `plan/` | 无 |
| `view/` | `plan/`（只取类型） |
| `tool/` | `config/`、`plan/`、`view/` |
| `command/` | `config/`、`plan/`、`view/` |
| `overlay/` | `config/`、`plan/`、`view/` |
| `extension/` | `command/`、`config/`、`overlay/`、`plan/`、`tool/` |
| `src/index.ts` | `command/`、`extension/` |

单一出口见本包 `scripts/import-graph.mjs` 的 `singleImport`：宿主包、`typebox`、`node:` 各允许出现在哪个文件，由它钉住。`edges` 与上表由仓库根 `scripts/check-imports.mjs` 校验（`pnpm check:imports`），改图时两边一起改。

宿主包只在 `src/index.ts`、`command/`、`extension/`、`overlay/`、`tool/` 以 `import type` 出现；`pi-tui` 的取值只在 `overlay/`，`command/` 与 `extension/` 只取类型；`typebox` 只在 `tool/`；`node:` 只在 `config/` 与 `command/`。浮窗需要的宽度截断在 `overlay/` 内完成，其余模块只收发普通值，测试不用 mock 宿主。

## 4. 不变量

- `content` 由 `plan/` 在数据入口验成单行纯文本。下游渲染不再清终端控制字符，也不防一条变多行。
- 报错消息只回显形状，不回显正文。字符串超 32 个 code point 截断。容器只说类型与键名。
- 浮窗只在有内容、未折叠且有 UI 时挂载；空表与折叠都不占 `ctx.ui.custom`。
- 快照只经 `appendEntry` 落 `STATE_CUSTOM_TYPE`；恢复只信最后一条有效快照。

### 4.1 刻意的重复

`formatTasks` 的进度行与 widget 表头各一份模板。`describe` / `echo` 在 `config/reader.ts` 与 `plan/validate.ts` 各一份。重复到第三次再抽。

README 的配置示例故意抄一份 `DEFAULTS`，由 `test/docs.test.ts` 逐字对账。用户不读源码，漂移靠测试拦（[DEC-0004](decisions/0004-config-read-only.md)）。

## 5. 测试 seam

测试只经模块的公开边界。

| 模块 | 测试文件 | 边界 |
|---|---|---|
| `config/` | `test/config/config.test.ts` | `loadConfig({ configPath, env })` |
| `plan/` | `test/plan/plan.test.ts` | `validateTasks` / `replayTasks` / `formatTasks` |
| `view/` | `test/view/view.test.ts` | 渲染函数与导出/解析函数 |
| 入口 | `test/index.test.ts` | 注册的工具、命令、快捷键与事件；浮窗生命周期 |
| 文档 | `test/docs.test.ts` | README 配置块与 `DEFAULTS` 逐字一致 |
| 发布 | `test/package.test.ts` | `files` 与实际文件一致，测试与文档不发布 |

`test/index.test.ts` 用 fake api + fake ctx，不启真终端；不 mock 模块内部。`command/`、`extension/`、`overlay/`、`tool/` 不另建测试目录，行为由入口 seam 覆盖。

## 6. 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `README.md` / `README.zh-CN.md` | 是什么、功能、安装、配置、用法 | 模块签名、决策理由 |
| `docs/specs/0001-pi-todo-lite.md` | 契约：用户故事、协议、验收表、不做的清单 | 字段表、模块划分 |
| `docs/ARCHITECTURE.md` | 模块、依赖方向、不变量、seam、本表 | 字段表、决策理由、模块用法 |
| `docs/modules/<module>.md` | 结构、用法、模块级不变量与取舍 | 依赖方向、字段表 |
| `docs/decisions/` | 背景、定成什么、为什么、代价 | 字段表、契约细节 |
| `docs/GLOSSARY.md` | 术语的唯一命名来源 | 实现细节 |
| `CHANGELOG.md` | 各版本的用户可见变更 | 契约与理由 |

内容归属冲突时以本表裁决。跨文档只允许指针，不允许复述。

## 7. 约束

- 扩展本体只画浮窗与一行状态，不开全屏界面。
- 宿主包、`typebox`、`node:` 的出现位置由 `scripts/import-graph.mjs` 的 `singleImport` 钉住。
- 交付前跑 `pnpm --filter pi-todo-lite check`。
