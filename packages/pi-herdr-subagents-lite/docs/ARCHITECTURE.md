# 架构 · pi-herdr-subagents-lite

本包遵循最小 package：package 根就是仓库工作目录，`src/` 放模块，`test/` 放测试，`docs/` 放文档。包只做 herdr 上的子代理扩展。三层物理边界见 [DEC-0078](decisions/0078-three-layer-boundaries.md)。对外契约见 [v2 契约](specs/0002_v2_architecture_spec.md)，理由见[决策](decisions/README.md)。

## 1. 命名与拆分规则

- 本包模块名是职责的普通名词，小写、单数：`config`、`herdr`、`protocol`、`run`、`tool`、`extension`、`child`。禁用看不出职责的词：`utils`、`common`、`helpers`、`core`、`ports`、`service`、`manager`。仓库级规则见 [DEC-0002](../../../docs/decisions/0002-package-conventions.md)。
- 「Core」「pi 薄壳」「子侧入口」只是分层说明里的名字，不是目录名，也不是分包名。
- 一个模块一个目录，对外只经 `index.ts`。产品代码只从入口 import。测试可以直接 import 模块内文件，那正是 seam。
- 模块内一个文件一件事，不用 `-er` / `-or` 结尾的施动者名。
- 单文件上限 150 行，超过就拆。按「谁变」拆，不按「谁像」拆。
- 类型放在用它的模块里。跨模块只从模块入口 import。
- 不从网络校验看不见的东西：`HERDR_SOCKET_PATH`、`PI_SUBAGENT_*` 是唯一身份来源。

## 2. 模块

三层按宿主依赖划：Core 不认宿主，pi 薄壳只认宿主，子侧只认文件。

| 层 | 模块 | 宿主依赖 |
|---|---|---|
| Core | `config` `herdr` `protocol` `run` | 零：不 import `@earendil-works/pi-coding-agent`、`typebox` 与任何第三方运行时依赖 |
| pi 薄壳 | `tool` `extension` | 主侧装配；`typebox` 只在 `tool/schema.ts` |
| 子侧入口 | `child` | 只依赖 `protocol`、pi 的类型与 `typebox` schema；不碰 herdr Socket、run 状态机、`tool`、`extension` |

| 模块 | 职责 |
|---|---|
| `index.ts` | 入口分流：按 `PI_SUBAGENT_DEPTH` 动态加载 `child` 或 `extension`；工厂只注册会话启动事件 |
| [`config`](modules/config.md) | 配置读取与严格校验；纯函数路径布局（agent 目录、runs / sessions、outbox） |
| [`herdr`](modules/herdr.md) | herdr 本地 Socket 客户端：NDJSON 传输 + 11 个命令的窄接口 |
| [`protocol`](modules/protocol.md) | 父子共用的信封与落盘契约：run 路径、原子写、结果文件与 `run.json` 读写、outbox 队列 |
| [`run`](modules/run.md) | run 生命周期：纯函数判定、内存状态表、spawn / steer / stop / 结算 |
| [`tool`](modules/tool.md) | 模型面主工具：`subagent` 的参数 schema、注册与错误渲染 |
| [`extension`](modules/extension.md) | pi 装配：主侧生命周期、结算投递、pi CLI 适配、收尾清理 |
| [`child`](modules/child.md) | 子侧独立入口：只注册 `request_input`，`turn_end` 原子落盘 |

入口不是模块。工厂只读身份环境变量并注册事件；首次 `session_start` 根据 `PI_SUBAGENT_DEPTH` 只加载一侧。`PI_SUBAGENT_RUN_DIR` 是子侧身份，`HERDR_SOCKET_PATH` 是主侧身份。

## 3. 依赖方向

三层依赖由 `scripts/import-graph.mjs` 与 `test/boundary.test.ts` 执行，本节不复述。非推断项：`config`/`herdr`/`protocol` 是叶子；`node:fs/promises` 只在 `config`、`protocol`、`run/prune.ts`、`run/worktree.ts`；`node:child_process` 只在 `run/worktree.ts`；`run` 不拼 pi 的 argv/env，边界在 `run/child.ts`。

## 4. 不变量

- 三层边界是物理的：Core 零宿主依赖，`child` 零主侧依赖。同一条约束由 `scripts/import-graph.mjs` 与 `test/boundary.test.ts` 执行（[DEC-0078](decisions/0078-three-layer-boundaries.md)）。
- 结果文件、`run.json` 与 outbox 只经 `protocol` 落盘。outbox 只投 `sessionId` 等于当前会话的条目。
- 子侧零主侧依赖：`child` 只 import `protocol`，主侧模块不进子进程。
- 不往主会话每轮注入上下文快照（保护前缀 KV Cache）。

## 5. 测试 seam

测试只经模块公开边界；seam 见 `test/<module>/` 与测试名。mock 只有注入的 `HerdrClient` 与 fake pi 扩展 API；不 mock 模块内部，不 mock Node fs。真实 herdr 行为变化时先补研究记录。

## 6. 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `README.md` | 功能、要求、安装、用法、配置、测试、文档索引、许可 | 模块签名、选型理由 |
| `docs/ARCHITECTURE.md` | 模块边界、依赖方向、命名与拆分规则、测试 seam、文档规则、模块索引 | 字段表、决策理由、进度、模块用法 |
| `docs/decisions/*.md` | 决策编号、理由、取消项、边界，一条一份 | 字段表、配置、命令行 |
| `docs/specs/*.md` | 对外配置、工具、状态机、失败模式 | 决策理由、内部签名 |
| `docs/GLOSSARY.md` | 本扩展特有术语的唯一命名来源 | 实现细节 |
| `docs/modules/*.md` | 代码读不出的原因、顺序、副作用、不变量与取舍 | 依赖方向、契约字段表 |
| `docs/research/*.md` | 外部实测与参考记录，索引在 [research/README.md](research/README.md) | 当前契约 |

归属冲突时以本表裁决。跨文档只允许指针，不允许复述。

## 7. 约束

- 扩展本体零 UI 渲染，状态展示交给 herdr 侧边栏。待投递的结算先独立落盘，通知再合并。忙时由 `turn_end` 注入当前工具循环，空闲时由 `sendMessage` 唤醒，`agent_settled` / `session_start` 兜底（[DEC-0084](decisions/0084-turn-end-injection.md)、[DEC-0086](decisions/0086-outbox-per-settlement.md)）。
- 轮询只有两处，都是 100ms 一拍：起 agent 前的就绪判定 `agent.get`（30 秒预算，[DEC-0073](decisions/0073-agent-get-readiness-poll.md)），以及 `agent.start` 撞 `agent_pane_busy` 时的退避重试（5 秒预算，[`research/0010`](research/0010-worktree-remove-and-pane-busy.md)）。两者等待期间都可被 `stop` / `shutdown` 立即取消（[DEC-0083](decisions/0083-cancellable-readiness-wait.md)）。
- 卡死只发软提醒：`stallWarnMs` 作 `agent.wait` 的原生 `timeout_ms`，到点投一次 `notice: "stalled"`，不杀 pane、不改状态、不新增轮询（[DEC-0079](decisions/0079-stall-warning.md)）。
- 每个非空回合落 `output-<seq>.md`，摘要按 `summaryMaxChars` 截断（[DEC-0082](decisions/0082-per-turn-output-file.md)）。`done` / `failed` / 默认 `stop` 都不删 worktree，只有显式 `removeWorktree: true` 才删；删的时候先 `worktree.remove` 再关 pane（[DEC-0081](decisions/0081-stop-worktree-cleanup.md)、[`research/0010`](research/0010-worktree-remove-and-pane-busy.md)）。
- 交付前 QA 跑 `pnpm check`，组成见 `package.json`。
