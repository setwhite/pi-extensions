# pi-herdr-subagents-lite

[English](README.md) | 简体中文

![pi-herdr-subagents-lite：子代理开在自己的 herdr tab 里，工具立即返回](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-herdr-subagents-lite/assets/cover.png)

每个子代理是一个独立的 pi 进程，跑在自己的 herdr tab 里。只有一个工具、四个动作：`spawn`、`steer`、`inspect`、`stop`，结果稍后作为消息回来。

## 功能

- 人随时可以接管那个 pane。
- `spawn` 立即返回。子代理结算后，答案作为一条消息回来。结算先写到 `<agent-dir>/pi-herdr-subagents-lite/outbox.json`，重启后从这里重新投递。主会话忙时，下一次 `turn_end` 把它注入正在跑的工具循环；空闲时立即交给 pi。`aggregateWindowMs` 内的多条结算合并成一条消息。
- 每回合的非空回复都写进 `output-<seq>.md`，一回合一个文件。结算消息带这个路径，内联摘要按 `summaryMaxChars` 截断。
- 子代理静默不等于卡死。`stallWarnMs` 是 `agent.wait` 长请求的原生超时：到点收到一条 `stalled` 提醒，带当前状态与已静默时长。pane 继续运行，run 状态不变，wait 接着重新挂上。每个静默窗口只提醒一次，`steer` 重置计时。
- 子代理遇到 HTTP 429、rate limit 或 quota，或者自己中止回合，结算为 `failed`，带 `errorKind`（`rate_limited`、`aborted`、`error`）与精简原因。pane 保留供接管，不自动换模型，也不自动重试。
- 深度上限为 1。子代理只注册 `request_input`，不能再派生子代理。
- 子代理的提问写进 `result.json`，不在自己 pane 里弹对话框。主代理要么用 `steer` 回答，要么把几个子代理的问题合并成一次 `ask` 问你。
- `worktree: true` 给子代理独立 checkout，并行写代码不会互相覆盖。
- 不做 UI 渲染，也不注入每轮上下文：主会话前缀缓存保持完整。
- 通过 herdr 本地 Socket 通信，不启动 CLI 子进程。唯一的轮询在启动阶段：每 100ms 查一次 `agent.get`，直到 `interactive_ready`，最多等 30 秒。

## 安装

```bash
pi install npm:pi-herdr-subagents-lite              # npm
pi install /path/to/pi-herdr-subagents-lite         # 本地检出
pi -e /path/to/pi-herdr-subagents-lite/src/index.ts # 只对本次进程生效
```

不要加 `-l`：它只写项目设置，在别处启动的子进程就不会加载本包。

需要 Node `>= 22.19`、pi 与 herdr。本包不锁 pi 或 herdr 版本。父代理必须在 herdr pane 里运行，否则工具返回 `not_in_herdr`。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

## 使用

在 herdr pane 里启动 `pi`，让模型调用工具：

```json
{"action":"spawn","id":"alpha","objective":"读 README.md，回答它的一级标题。"}
```

调用立即返回 `{"id":"alpha","status":"running"}`。稍后会收到 `[subagent alpha] done` 消息，不要在同一个回合里等它。

```json
{"action":"steer","id":"alpha","message":"再看一下 Windows 分支。"}
{"action":"inspect","id":"alpha"}
{"action":"stop","id":"alpha"}
```

- `steer` 对运行中的子代理先发 `esc` 打断当前回合，等它 idle 后再投递消息。
- `inspect` 省略 `id` 时列出当前会话全部 run，带 `id` 只查那一个。它是唯一的进度查询面，不主动往上下文里塞状态。
- `stop` 幂等，并关掉 pane。传 `{"action":"stop","id":"alpha","removeWorktree":true}` 会在关 pane 后一并删掉 worktree，并回报 `worktreeCleanup`：`removed`、`kept`、`failed` 或 `not_applicable`。默认 `false`：`done`、`failed` 与默认 `stop` 绝不自动删 worktree，未合并的改动不会丢。

`agy2pi` CLI 让 Antigravity CLI 也能派发同类子代理，并复用本包的核心代码，见 [agy2pi](../agy2pi/README.zh-CN.md)。两边状态不互通：各自只管自己派发的子代理。

### 工具

只有一个工具，默认名 `subagent`（`toolName` 可改名）。每次调用都带 `action`，再加该动作对应的字段。

| 字段 | 类型 | 动作 | 必填 | 含义 |
|---|---|---|---|---|
| `action` | string | 全部 | 是 | `spawn`、`steer`、`inspect` 或 `stop`。 |
| `id` | string | 全部 | spawn、steer、stop | `^[a-z][a-z0-9_-]{0,31}$`，父会话内唯一。同时是 herdr agent 名与 run 目录名。`inspect` 省略它时列出本会话全部 run。 |
| `objective` | string | spawn | 是 | 任务正文。 |
| `context` | string | spawn | 否 | 可选背景，作为 `# Context` 段追加。 |
| `cwd` | string | spawn | 否 | 可选工作目录，支持 `~`。 |
| `worktree` | boolean | spawn | 否 | `true` = 建 worktree 并在其中运行。默认 `false`。 |
| `tools` | string[] | spawn | 否 | 替换子代理的默认工具集；需要时保留 `codemode`。 |
| `skills` | string[] | spawn | 否 | 追加 skill 路径。 |
| `model` | string | spawn | 否 | 原样传给子进程的 `pi` 参数。 |
| `thinking` | string | spawn | 否 | 原样传给子进程的 `pi` 参数。 |
| `message` | string | steer | 是 | 打断当前回合后投递的正文。 |
| `removeWorktree` | boolean | stop | 否 | `true` = 关 pane 后删掉 worktree。默认 `false`。 |

错误码：`invalid_id`、`duplicate_id`、`unknown_id`、`max_concurrent`、`not_ready`、`cancelled`、`spawn_failed`、`steer_failed`、`not_in_herdr`。

### 文件位置

- `<agent-dir>/pi-herdr-subagents-lite/runs/<runKey>/` 下放 `result.json`、`questions.json`，以及每回合一个 `output-<seq>.md`，前提是该回合回复非空。`seq` 是该回合 `result.json` 的序号，所以后来的 `steer` 不会覆盖之前的答案。空回复不写文件。
- 尚未投递的结算放在 `<agent-dir>/pi-herdr-subagents-lite/outbox.json`。
- 子会话放在 `<agent-dir>/pi-herdr-subagents-lite/sessions/<runKey>/session.jsonl`，与 run 文件分开。交给父代理的路径指不到会话正文。
- `runKey` 每次 spawn 重新生成（`<毫秒时间戳>-<8 位 base36>-<id>`）。同名 id 在另一个父会话或并行 spawn 里各用一套目录，旧 `result.json` 到不了新 run。
- `runs/` 与 `sessions/` 两个目录都在会话启动时按 `runRetentionMs` 清理。

## 配置

只有一个全局文件：`<agent-dir>/pi-herdr-subagents-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。没有项目配置。文件不存在即全默认值。

```jsonc
{
  // 默认 true。false = 不注册子代理工具。
  "enabled": true,
  // 默认 "subagent"。须匹配 ^[a-z][a-z0-9_]{0,31}$。
  "toolName": "subagent",
  // 默认 ["ask"]，逗号拼进 --exclude-tools，[] 表示不传该参数。可写 "mcp__*" 这类模式。
  "excludeTools": ["ask"],
  // 默认 16，范围 1..64。到上限时 spawn 与 steer 返回 max_concurrent。
  "maxConcurrent": 16,
  // 默认 2000，范围 200..100000 字符。超出部分截断，全文始终在 output-<seq>.md。
  "summaryMaxChars": 2000,
  // 默认 500，范围 0..10000 毫秒。0 = 每条结果立即投递。
  "aggregateWindowMs": 500,
  // 默认 3000，范围 100..60000 毫秒。esc 后这么久还没 idle 就关 pane 重开。
  "interruptGraceMs": 3000,
  // 默认 900000，范围 0..86400000 毫秒。0 = 关闭。运行中一直没有新回合产出时的软提醒窗口：只提醒不杀 pane，也不改状态。
  "stallWarnMs": 900000,
  // 默认 ["quit", "reload"]。可选值：new、resume、fork、quit、reload。
  "closeChildrenOn": ["quit", "reload"],
  // 默认 2592000000（30 天），范围 0..31536000000 毫秒。0 = 不清理。
  "runRetentionMs": 2592000000,
  // 默认 {}。按工具 id 覆盖内置提示词：subagent 支持 description、promptSnippet、promptGuidelines、spawnNote；request_input 支持前三项。空串清空文本，空数组清空规则。
  "guidance": {}
}
```

严格 JSON，加载时读一次。未知键、类型不对或数值越界都会在加载时中止扩展，并一次性报出所有问题。

修改配置后执行 `/reload` 或重启 pi 生效。

`guidance` 逐字段替换内置英文提示词，缺省字段保留默认值。空串 `""` 清空文本字段，空数组 `[]` 清空规则；默认规则里的 `tool-name` 会换成配置的工具名。键是固定 id `subagent` 与 `request_input`，改工具名不影响它们。

`closeChildrenOn` 列出哪些会话结束原因会关闭子代理 pane：`new`、`resume`、`fork`、`quit`、`reload`。父会话以列出的原因结束时，关掉它派生的子代理 pane；其他原因只停投递与监视，pane 保留。默认 `["quit", "reload"]`。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块边界、依赖方向、不变量与测试点 |
| [GLOSSARY](docs/GLOSSARY.md) | 术语的唯一来源 |
| [Modules](docs/modules/) | 代码读不出的内容 |
| [Decisions](docs/decisions/) | 一条决策一份文件 |
| [Spec 0001](docs/specs/0001-v1-contract.md) | 已废弃的 v1 契约，只留历史 |
| [Spec 0002](docs/specs/0002_v2_architecture_spec.md) | 当前 v2 契约 |
| [Spec 0003](docs/specs/0003-agy2pi-cli.md) | agy2pi CLI 与 AGY Skill 契约 |
| [Spec 0004](docs/specs/0004-model-facing-prompts.md) | 两侧模型面提示词 |
| [Research](docs/research/) | herdr 与 pi 的实测记录 |
| [CHANGELOG.md](CHANGELOG.md) | 版本说明 |

## 开发

```bash
pnpm check     # lint + 依赖图 + tsc + 单元测试
pnpm test:e2e  # 真实环境：隔离 herdr session + 临时 agent dir，需要 herdr、pi 与 auth.json
```

`test:e2e` 不进 `pnpm check`。缺 `herdr`、`pi` 或 `~/.pi/agent/auth.json` 时整组跳过；`PI_E2E_KEEP=1` 保留临时目录，`PI_E2E_MODEL` 覆盖子代理模型。

## 致谢

| 项目 | 借用内容 |
|---|---|
| [earendil-works/pi](https://github.com/earendil-works/pi) | 扩展 API、包布局、官方示例 |
| [fyang93/pi-herdr-subagents](https://github.com/fyang93/pi-herdr-subagents) | 隔离 herdr session 上的集成测试 |
| [modem-dev/pi-herdr-subagents](https://github.com/modem-dev/pi-herdr-subagents) | herdr 启动与生命周期 |
| [purboo/pi-durable-subagents](https://github.com/purboo/pi-durable-subagents) | 异步投递、幂等、只上报一次的结果 |

## 许可证

MIT，见 [LICENSE](LICENSE)。
