# 架构 · pi-todo-lite

## 1. 命名与拆分规则

- 模块名小写、职责名词：`config`、`plan`、`view`、`tool`、`command`、`overlay`、`extension`。
- 测试在 `test/<模块>/` 镜像；入口与组合模块由 `test/index.test.ts` 覆盖。
- 仓库级规则见 [DEC-0002](../../../docs/decisions/0002-package-conventions.md)。

## 2. 模块

| 模块 | 职责 |
|---|---|
| `src/index.ts` | 入口。只默认导出 `piTodo`，转调 `createExtension`，并再导出 `compareByName` 供测试 |
| [`config`](modules/config.md) | 读 `config.json`、默认值、校验、三处 clamp。只碰 `node:fs` / `node:path` / `node:os` |
| [`plan`](modules/plan.md) | 计划语义：类型、校验、回放、给模型的文本。不 import 任何东西 |
| [`view`](modules/view.md) | 显示与文本：浮窗行、底栏行、`/todos` 文本、markdown 导出与解析。只从 `plan/` 取类型 |
| [`tool`](modules/tool.md) | 工具注册、参数 schema、校验与提交 |
| [`command`](modules/command.md) | `/todos` 子命令、参数补全、导出与导入的文件 IO |
| [`overlay`](modules/overlay.md) | 浮窗、状态行、折叠与窄屏让位 |
| [`extension`](modules/extension.md) | 入口装配：配置、任务快照、工具、命令、浮窗与宿主事件 |

## 3. 依赖方向

本地边由本包 `scripts/import-graph.mjs` 执行（`pnpm check:imports`），本节不复述。非推断项：宿主包只在 `extension/` 取值，`pi-tui` 取值只在 `overlay/`，`typebox` 只在 `tool/`，`node:` 只在 `config/` 与 `command/`；其余模块只取类型或收普通值。

## 4. 不变量

- `content` 由 `plan/` 在数据入口验成单行纯文本。下游渲染不再清终端控制字符，也不防一条变多行。
- 报错消息只回显形状，不回显正文。字符串超 32 个 code point 截断。容器只说类型与键名。
- 浮窗只在有内容、未折叠且有 UI 时挂载；空表与折叠都不占 `ctx.ui.custom`。
- 快照只经 `appendEntry` 落 `STATE_CUSTOM_TYPE`；恢复只信最后一条有效快照。

### 4.1 刻意的重复

`formatTasks` 的进度行与 widget 表头各一份模板。`describe` / `echo` 在 `config/reader.ts` 与 `plan/validate.ts` 各一份。重复到第三次再抽。

README 的配置示例故意抄一份 `DEFAULTS`，由 `test/docs.test.ts` 逐字对账。用户不读源码，漂移靠测试拦（[DEC-0004](decisions/0004-config-read-only.md)）。

## 5. 测试 seam

测试只经模块公开边界；seam 见 `test/<module>/` 与 `test/index.test.ts`。入口用 fake api + fake ctx；`command/`、`extension/`、`overlay/`、`tool/` 的行为由入口 seam 覆盖。

## 6. 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `README.md` / `README.zh-CN.md` | 是什么、功能、安装、配置、用法 | 模块签名、决策理由 |
| `docs/specs/0001-pi-todo-lite.md` | 契约：用户故事、协议、验收表、不做的清单 | 字段表、模块划分 |
| `docs/ARCHITECTURE.md` | 模块、依赖方向、不变量、seam、本表 | 字段表、决策理由、模块用法 |
| `docs/modules/<module>.md` | 代码读不出的原因、顺序、副作用、不变量与取舍 | 依赖方向、字段表 |
| `docs/decisions/` | 背景、定成什么、为什么、代价 | 字段表、契约细节 |
| `docs/GLOSSARY.md` | 术语的唯一命名来源 | 实现细节 |
| `CHANGELOG.md` | 各版本的用户可见变更 | 契约与理由 |

## 7. 约束

- 扩展本体只画浮窗与一行状态，不开全屏界面。
- 宿主包、`typebox`、`node:` 的出现位置由 `scripts/import-graph.mjs` 的 `singleImport` 钉住。
- 交付前跑 `pnpm --filter pi-todo-lite check`。
