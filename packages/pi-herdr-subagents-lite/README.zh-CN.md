# pi-herdr-subagents-lite

每个子代理是一个独立 pi 进程，跑在自己的 herdr 标签页里；结果稍后作为消息回来。

[English](README.md) | 简体中文

![pi-herdr-subagents-lite：子代理开进自己的 herdr 标签页，任务结果异步送达](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-herdr-subagents-lite/assets/cover.png)

## 目录

- [安装](#安装)
- [快速开始](#快速开始)
- [为什么](#为什么)
- [功能](#功能)
- [使用](#使用)
- [配置](#配置)
- [文档](#文档)
- [开发](#开发)
- [致谢](#致谢)
- [许可证](#许可证)

## 安装

```bash
pi install npm:pi-herdr-subagents-lite              # npm
pi install /path/to/pi-herdr-subagents-lite         # 从工作区安装
pi -e /path/to/pi-herdr-subagents-lite/src/index.ts # 只在本进程加载
```

不能加 `-l`：它只写项目设置，在别处启动的子进程不会加载本包。

需要 Node `>= 22.19`、pi 与 herdr。本包不锁定 pi 或 herdr 版本。父 pi 必须跑在 herdr pane 里，否则工具返回 `not_in_herdr`。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

用 `pi list` 确认装上：

```text
User packages:
  npm:pi-herdr-subagents-lite
    <agent-dir>/npm/node_modules/pi-herdr-subagents-lite
```

## 快速开始

在 herdr pane 里启动 pi，让模型调用工具：

```json
{"action":"spawn","id":"alpha","objective":"Read README.md and answer with its first heading."}
```

子进程就绪、任务发出后，调用返回：

```json
{"id":"alpha","status":"running"}
```

新的 herdr 标签页打开，子进程开始干活。别在同一轮里等它：稍后会回来一条 `[subagent alpha] done` 消息，带摘要和完整回答的绝对路径。

## 为什么

- 同进程里跑的子代理会堵住对话，还共用主会话的上下文。
- 没有 pane 的后台进程，人既看不到，也无法中途接手或转向。
- 稍后才到的结果必须扛得住重启，否则父会话在等待中就把它弄丢了。

## 功能

一次 `spawn` 从主会话走到结果回来：

```mermaid
sequenceDiagram
  participant M as 主会话
  participant T as subagent 工具
  participant C as herdr 标签里的子 pi
  participant O as 产物与发件箱
  M->>T: spawn(id, objective)
  T->>T: 校验 id 与 maxConcurrent
  T->>C: 建标签、起 pi、等就绪、发任务
  T-->>M: 返回 id 与 status running
  C->>O: 每个非空回合写 output-seq.md 与 result.json
  C->>O: done 时先写发件箱，再关 pane
  O->>O: 落在 aggregateWindowMs 内的结算合并
  O-->>M: 忙时下个 turn_end 注入，闲时 sendMessage
```

1. **`spawn` 起一个独立 pi 进程。** 校验 id 与 `maxConcurrent`，新建 herdr 标签（`worktree: true` 时给子代理一份独立检出），起子 pi 进程，等它到可交互，提交任务，任务被接收后返回 `{ id, status: "running" }`。它等启动与投递，不等任务完成。
2. **子代理在盘上汇报。** 每轮非空回答写一个 `output-<seq>.md`，一轮一个文件；`result.json` 带结算。子代理只注册 `request_input`，深度只有一层，不能再派子代理。任何时候人都能接管 pane。
3. **沉默不等于卡死。** `stallWarnMs` 是 `agent.wait` 长请求的原生超时：到点给一条 `stalled` 提醒，带当前状态与沉默时长。每个沉默窗口只提醒一次，`steer` 重置计时。
4. **失败带类型结算。** 撞上 HTTP 429、限流或配额，或自己中止回合的子代理，以 `failed` 结算并带 `errorKind`（`rate_limited`、`aborted` 或 `error`）。pane 留着等人接管，不会自动重试；正常完成的 pane 先把结果写进发件箱再关。
5. **结算合并后只投一次。** 落在 `aggregateWindowMs` 内的多条结算合并成一条。窗口关闭后，主会话忙时由下一次 `turn_end` 注入，闲时直接交给 pi。每条结算带输出文件路径，外加按 `summaryMaxChars` 截断的内联摘要。
6. **`steer`、`inspect`、`stop` 管运行中的子代理。** `steer` 先用 `esc` 打断当前回合，等空闲后再发消息；`inspect` 列出本会话的运行，不往上下文注入内容；`stop` 幂等并关闭 pane，`removeWorktree: true` 在关 pane 后删除检出。`done`、`failed` 和普通 `stop` 默认都不删检出。

## 使用

在 herdr pane 里启动 `pi`，再让模型调用工具：

```json
{"action":"spawn","id":"alpha","objective":"Read README.md and answer with its first heading."}
```

任务发出后返回 `{"id":"alpha","status":"running"}`。稍后到一条 `[subagent alpha] done` 消息，别在同一轮里等它。

```json
{"action":"steer","id":"alpha","message":"Also check the Windows branch."}
{"action":"inspect","id":"alpha"}
{"action":"stop","id":"alpha"}
```

- `steer` 对运行中的子代理先发 `esc` 打断当前回合，等它空闲再送消息。
- `inspect` 不带 `id` 时列出本会话所有 run，带 `id` 时只回那一个。它是唯一的进度查询，问之前不往上下文里塞任何东西。
- `stop` 幂等，关掉 pane。`{"action":"stop","id":"alpha","removeWorktree":true}` 在 pane 关掉后连 worktree 一起删，并把 `worktreeCleanup` 报成 `removed`、`kept`、`failed` 或 `not_applicable`。默认是 `false`：`done`、`failed` 与普通 `stop` 都不删 worktree，没合并的活不会丢。

`agy2pi` CLI 从 Antigravity CLI 驱动同类子代理，复用本包的核心，见 [agy2pi](../agy2pi/README.zh-CN.md)。两边状态各自独立，只管理自己派出的子代理。

### 工具

只有一个工具，默认名 `subagent`（`toolName` 可改）。每次调用都带 `action` 与该动作对应的字段。

| 字段 | 类型 | 适用动作 | 必填 | 含义 |
|---|---|---|---|---|
| `action` | string | 全部 | 是 | `spawn`、`steer`、`inspect` 或 `stop`。 |
| `id` | string | 全部 | spawn、steer、stop | `^[a-z][a-z0-9_-]{0,31}$`，在父会话内唯一。它同时是 herdr 代理名与 run 目录名。`inspect` 想列全部就省掉它。 |
| `objective` | string | spawn | 是 | 任务文本。 |
| `context` | string | spawn | 否 | 可选背景，作为 `# Context` 段附在后面。 |
| `cwd` | string | spawn | 否 | 可选工作目录，`~` 会展开。 |
| `worktree` | boolean | spawn | 否 | `true` 建 worktree 并在其中运行。默认 `false`。 |
| `tools` | string[] | spawn | 否 | 替换子进程默认工具集；任务要用 `codemode` 就留着。 |
| `skills` | string[] | spawn | 否 | 追加 skill 路径。 |
| `model` | string | spawn | 否 | 原样传给子进程的 `pi` argv。 |
| `thinking` | string | spawn | 否 | 原样传给子进程的 `pi` argv。 |
| `message` | string | steer | 是 | 打断当前回合后送出的文本。 |
| `removeWorktree` | boolean | stop | 否 | `true` 在 pane 关掉后删 worktree。默认 `false`。 |

错误码：`invalid_id`、`duplicate_id`、`unknown_id`、`max_concurrent`、`not_ready`、`cancelled`、`spawn_failed`、`steer_failed`、`not_in_herdr`。

它走 herdr 的本地 socket，不起 CLI 子进程。启动时检查就绪状态：每 100ms 一次 `agent.get`，直到 `interactive_ready`，最多 30s。零 UI 渲染、零逐轮上下文注入，主会话的前缀缓存不受打扰。

### 恢复

重载或恢复父会话时，只补投该会话待送达的通知，不接管旧任务。标有 `historical` 的消息只供参考。旧的 `needs_input` 不需要回复。不要用原 ID 调用 `steer` 或 `stop`，它可能已经指向另一个任务。

用 `inspect` 查看当前任务。要继续未完成的工作，先检查留存的 pane、输出和 worktree，再决定是否新建任务。尚未写入发件箱的结果不会自动补投。

### 文件位置

- `<agent-dir>/pi-herdr-subagents-lite/runs/<runKey>/` 下是 `result.json`、`questions.json`，以及每轮非空回答一个 `output-<seq>.md`。`seq` 就是该轮在 `result.json` 里的序号，后到的 `steer` 不会覆盖上一轮的答案。空回合不写文件。
- 尚未投递的结算放在 `<agent-dir>/pi-herdr-subagents-lite/outbox.json.d/`。旧的 `outbox.json` 仍可读。
- 子会话在 `<agent-dir>/pi-herdr-subagents-lite/sessions/<runKey>/session.jsonl`，与 run 文件分开。交给父代理的路径永远指不到转写记录。
- `runKey` 每次 spawn 现生成（`<毫秒时间戳>-<8 位 base36>-<id>`）。同名 id 在别的父会话或并行 spawn 里各有目录，旧的 `result.json` 不会串到新 run。
- herdr 里的第一次子代理调用会按 `runRetentionMs` 清理两棵树里的过期目录。

## 配置

一个全局文件：`<agent-dir>/pi-herdr-subagents-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。没有项目级配置。文件不存在时全部用默认值。

```jsonc
{
  // Default true. false = no subagent tool.
  "enabled": true,
  // Default "subagent". Must match ^[a-z][a-z0-9_]{0,31}$.
  "toolName": "subagent",
  // Default ["ask"]. Comma-joined into --exclude-tools; [] sends no flag. Patterns like "mcp__*" work.
  "excludeTools": ["ask"],
  // Default 16, range 1..64. At the limit spawn and steer return max_concurrent.
  "maxConcurrent": 16,
  // Default 2000, range 200..100000 characters. Longer answers are cut in the settlement; the full text stays in output-<seq>.md.
  "summaryMaxChars": 2000,
  // Default 500, range 0..10000 ms. 0 = deliver each result at once.
  "aggregateWindowMs": 500,
  // Default 3000, range 100..60000 ms. No idle after esc within this window = close the pane and reopen it.
  "interruptGraceMs": 3000,
  // Default 900000, range 0..86400000 ms. 0 = off. Soft window for a running child that has produced no new turn: one "stalled" notice, no pane kill.
  "stallWarnMs": 900000,
  // Default ["quit", "reload"]. Values: new, resume, fork, quit, reload.
  "closeChildrenOn": ["quit", "reload"],
  // Default 2592000000 (30 days), range 0..31536000000 ms. 0 = never prune.
  "runRetentionMs": 2592000000,
  // Default {}. Per-tool prompt overrides, keyed by tool id. "" clears a text, [] clears the rules. The values below are the built-in text, so keeping them changes nothing.
  "guidance": {
    // Fixed tool id, not the configured toolName.
    "subagent": {
      "description": "Run subagents in isolated contexts. Results arrive as messages.",
      "promptSnippet": "",
      "promptGuidelines": [
        "tool-name: Delegate context-heavy exploration, long-running tasks, and independent work that can run in parallel. Keep small, focused checks local.",
        "tool-name: After spawn, do not wait or poll.",
        "tool-name: On needs_input, reply with steer only for live questions. Ask the user first if it is their decision."
      ],
      "spawnNote": "Do not repeat the delegated work. Do other work or end the turn."
    },
    "request_input": {
      "description": "Send questions to the parent agent. Answers arrive as messages.",
      "promptSnippet": "",
      "promptGuidelines": [
        "tool-name: Ask independent questions together. Do not ask in prose."
      ]
    }
  }
}
```

严格 JSON，加载时读一次。未知键、类型不符或数字越界会在加载时停下扩展，一条消息列出所有问题。

改完跑 `/reload` 或重启 pi。

`guidance` 可覆盖工具说明、摘要、指引和 `subagent.spawnNote`，不能改写参数描述或结果回投消息。省略的字段保留默认值。`""` 清空文本，`[]` 清空规则，默认指引里的 `tool-name` 会替换成配置里的工具名。键是固定 id `subagent` 与 `request_input`，改工具名不会改这两个键。

`closeChildrenOn` 列出哪些收尾原因要关子 pane。父会话以列出的原因（`new`、`resume`、`fork`、`quit`、`reload`）结束时，它的子 pane 关闭；其他原因只停投递与观察，pane 继续跑。默认 `["quit", "reload"]`。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块边界、依赖方向、不变量与测试点 |
| [GLOSSARY](docs/GLOSSARY.md) | 术语的唯一命名来源 |
| [Modules](docs/modules/) | 代码读不出的内容 |
| [Decisions](docs/decisions/) | 一条决策一份文件 |
| [Spec 0001](docs/specs/0001-v1-contract.md) | v1 契约，留档，已废弃 |
| [Spec 0002](docs/specs/0002_v2_architecture_spec.md) | 当前 v2 契约 |
| [Spec 0003](docs/specs/0003-agy2pi-cli.md) | agy2pi CLI 与 AGY skill 契约 |
| [Spec 0004](docs/specs/0004-model-facing-prompts.md) | 两侧给模型看的提示词文本 |
| [Research](docs/research/) | herdr 与 pi 的实测 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 开发

```bash
pnpm check     # lint + 依赖图 + tsc + 单测
pnpm test:e2e  # 真实机器：隔离 herdr session + 临时 agent 目录；需要 herdr、pi 与 auth.json
```

`test:e2e` 不在 `pnpm check` 里。缺 `herdr`、`pi` 或 `~/.pi/agent/auth.json` 时整组跳过；`PI_E2E_KEEP=1` 保留临时目录，`PI_E2E_MODEL` 换子进程模型。

## 致谢

| 项目 | 借用内容 |
|---|---|
| [earendil-works/pi](https://github.com/earendil-works/pi) | 扩展 API、包布局与官方示例 |
| [fyang93/pi-herdr-subagents](https://github.com/fyang93/pi-herdr-subagents) | 在隔离 herdr session 上跑集成测试 |
| [modem-dev/pi-herdr-subagents](https://github.com/modem-dev/pi-herdr-subagents) | herdr 启动与生命周期 |
| [purboo/pi-durable-subagents](https://github.com/purboo/pi-durable-subagents) | 异步投递、幂等与只报一次的结果 |

## 许可证

MIT，见 [LICENSE](LICENSE)。
