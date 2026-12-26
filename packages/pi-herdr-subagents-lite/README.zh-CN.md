# pi-herdr-subagents-lite

每个子代理是一个独立 pi 进程，跑在自己的 herdr 标签页里；结果稍后作为消息回来。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装](#安装) · [快速开始](#快速开始) · [使用](#使用) · [文件与边界](#文件与边界) · [恢复与排错](#恢复与排错) · [配置](#配置) · [文档](#文档) · [开发](#开发)

源码: [src/index.ts](src/index.ts) · [测试](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-herdr-subagents-lite check`
<!-- /generated:docs -->

![pi-herdr-subagents-lite：子代理开进自己的 herdr 标签页，任务结果异步送达](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-herdr-subagents-lite/assets/cover.png)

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

`spawn` 校验 id 与 `maxConcurrent`，新建 herdr 标签页（`worktree: true` 时建独立检出），起子 pi 进程，等它到可交互，提交任务后返回：

```json
{"id":"alpha","status":"running"}
```

新的 herdr 标签页打开，子进程开始干活。别在同一轮里等它：稍后会回来一条 `[subagent alpha] done` 消息，带摘要和完整回答的绝对路径。

子进程只注册 `request_input`，不能再派子代理。子代理提问时以 `needs_input` 回来，可用 `steer` 回答。

## 使用

```json
{"action":"steer","id":"alpha","message":"Also check the Windows branch."}
{"action":"inspect","id":"alpha"}
{"action":"stop","id":"alpha"}
```

- `steer` 对运行中的子代理先发 `esc` 打断当前回合，等它空闲再送消息。超过 `interruptGraceMs` 还没空闲，就关掉 pane 并按原会话重开。查不到 agent 状态或旧 pane 关不掉时，不向去向不明的 pane 盲发输入。
- `inspect` 不带 `id` 时列出本会话所有 run，带 `id` 时只回那一个。它是唯一的进度查询，问之前不往上下文里塞任何东西。
- `stop` 幂等并关闭 pane；关闭失败会保留句柄，下次 `stop` 重试。`{"action":"stop","id":"alpha","removeWorktree":true}` 先删除 worktree 再关 pane，并把 `worktreeCleanup` 报成 `removed`、`kept`、`failed` 或 `not_applicable`。默认是 `false`：`done`、`failed` 与普通 `stop` 都不删 worktree，没合并的活不会丢。

`agy2pi` CLI 从 Antigravity CLI 驱动同类子代理，复用本包核心，见 [agy2pi](../agy2pi/README.zh-CN.md)。两边状态各自独立，只管理自己派出的子代理。

### 工具

只有一个工具，默认名 `subagent`（`toolName` 可改）。每次调用都带 `action` 与该动作对应的字段。

| 字段 | 类型 | 适用动作 | 必填 | 含义 |
|---|---|---|---|---|
| `action` | string | 全部 | 是 | `spawn`、`steer`、`inspect` 或 `stop`。 |
| `id` | string | 全部 | spawn、steer、stop | `^[a-z][a-z0-9_-]{0,31}$`，在父会话内唯一。它同时是 herdr 代理名；`inspect` 想列全部就省掉它。 |
| `objective` | string | spawn | 是 | 任务文本。 |
| `context` | string | spawn | 否 | 可选背景，作为 `# Context` 段附在后面。 |
| `cwd` | string | spawn | 否 | 可选工作目录，默认取父 pi 会话目录。`~` 会展开。 |
| `worktree` | boolean | spawn | 否 | `true` 建 worktree 并在其中运行。默认 `false`。 |
| `tools` | string[] | spawn | 否 | 替换子进程默认工具集；任务要用 `codemode` 就留着。 |
| `skills` | string[] | spawn | 否 | 追加 skill 路径。 |
| `model` | string | spawn | 否 | 原样传给子进程的 `pi` argv。 |
| `thinking` | string | spawn | 否 | 原样传给子进程的 `pi` argv。 |
| `message` | string | steer | 是 | 打断当前回合后送出的文本。 |
| `removeWorktree` | boolean | stop | 否 | `true` 先删除 worktree 再关 pane。默认 `false`。 |

错误码：`invalid_id`、`duplicate_id`、`unknown_id`、`max_concurrent`、`not_ready`、`cancelled`、`spawn_failed`、`submission_unconfirmed`、`steer_failed`、`not_in_herdr`。

它走 herdr 的本地 socket，不起 CLI 子进程。启动就绪每 100ms 查一次 `agent.get`，直到 `interactive_ready`，最多 30s。零 UI 渲染，也没有逐轮上下文快照；只有结算会注入，主会话的前缀缓存不受打扰。

## 文件与边界

- `<agent-dir>/pi-herdr-subagents-lite/runs/<runKey>/` 下有 `result.json`、`questions.json`，以及每轮非空回答一个 `output-<seq>.md`。`seq` 就是该轮在 `result.json` 里的序号，后到的 `steer` 不会覆盖上一轮的答案。空回合不写输出文件。
- 尚未投递的结算放在 `<agent-dir>/pi-herdr-subagents-lite/outbox.json.d/`。旧的 `outbox.json` 仍可读。
- 子会话在 `<agent-dir>/pi-herdr-subagents-lite/sessions/<runKey>/session.jsonl`，与 run 文件分开。交给父代理的路径永远指不到转写记录。
- `runKey` 每次 spawn 现生成（`<毫秒时间戳>-<8 位 base36>-<id>`）。同名 id 在别的父会话或并行 spawn 里各有目录，旧的 `result.json` 不会串到新 run。
- herdr 里的第一次子代理调用会按 `runRetentionMs` 清理两棵树里的过期目录。

安全边界：

- 模型面只给 `id`、状态、`cwd`、worktree 路径、摘要或问题，以及全文输出路径。`sessionFile`、`runDir`、`paneId` 与 `workspaceId` 留在内部；错误文本把本机路径替换成 `<path>`、pane id 替换成 `<pane>`。这不是沙箱：父代理仍能直接读盘或调 herdr。
- 子代理深度上限为 1，只暴露 `request_input`，不能再派生。默认 `excludeTools` 剔除 `ask`。任何时候人都能接管 pane。
- 完整回答留在 `output-<seq>.md`；消息里的摘要按 `summaryMaxChars` 截断。worktree 只有显式要求才删除，所以 `done`、`failed` 与普通 `stop` 都不会丢掉未合并改动。

## 恢复与排错

- 重载或恢复父会话时只补投待送达的通知，不接管旧任务。标有 `historical` 的消息只供参考，旧的 `needs_input` 不是活问题。不要用原 ID 调 `steer` 或 `stop`，它可能已经指向另一个任务。用 `inspect` 看当前 run；要继续未完成的工作，先检查留存的 pane、输出和 worktree，再决定是否新建任务。尚未写入发件箱的结果不会自动补投。
- `submission_unconfirmed` 表示任务可能已送达，但未收到确认。保留 pane 和 worktree，继续观察。先用 `inspect` 核实，不要直接重派。
- 子 pane 或 agent 运行中途消失时，run 以 `failed` 结算并带 herdr 错误码，例如 `agent_not_found` 或 `agent_not_running`。worktree 保留。准备好后新建 run。
- `stalled` 提醒不是失败：它报告当前状态与静默时长，不改状态，每个窗口只提醒一次。按需用 `inspect`、`steer` 或 `stop`。
- HTTP 429、限流、配额错误或回合被中止时，run 以 `failed` 结算并带 `errorKind`（`rate_limited`、`aborted` 或 `error`）。不会自动重试或切模型，pane 留着等人接管。
- herdr 报 `blocked`（子 pane 停在审批或对话框）时，run 变成 `needs_input`，提示你去 pane 里回答，再 `steer`。不会盲发按键。
- `not_in_herdr` 表示父 pi 没跑在 herdr pane 里。请在 herdr 里启动；没有降级路径。
- 配置非法会阻止扩展加载，一条消息列出所有问题字段；改完文件后跑 `/reload` 或重启 pi。
- `result.json` 损坏或格式非法时，run 立即以 `failed` 结算并释放并发槽。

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

严格 JSON，加载时读一次。未知键、类型不符或数字越界会在加载时停下扩展，一条消息列出所有问题。改完跑 `/reload` 或重启 pi。

`guidance` 可覆盖工具说明、摘要、指引和 `subagent.spawnNote`，不能改写参数描述或结果回投消息。省略的字段保留默认值。`""` 清空文本，`[]` 清空规则，默认指引里的 `tool-name` 会替换成配置里的工具名。键是固定 id `subagent` 与 `request_input`，改工具名不会改这两个键。

`closeChildrenOn` 列出哪些收尾原因要关子 pane。父会话以列出的原因（`new`、`resume`、`fork`、`quit`、`reload`）结束时，它的子 pane 关闭；其他原因只停投递与观察，pane 继续跑。默认 `["quit", "reload"]`。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块边界、数据流、不变量与安全约束 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.zh-CN.md#开发)维护。

## 致谢

| 项目 | 借用内容 |
|---|---|
| [earendil-works/pi](https://github.com/earendil-works/pi) | 扩展 API、包布局与官方示例 |
| [fyang93/pi-herdr-subagents](https://github.com/fyang93/pi-herdr-subagents) | 在隔离 herdr session 上跑集成测试 |
| [modem-dev/pi-herdr-subagents](https://github.com/modem-dev/pi-herdr-subagents) | herdr 启动与生命周期 |
| [purboo/pi-durable-subagents](https://github.com/purboo/pi-durable-subagents) | 异步投递、幂等与只报一次的结果 |

## 许可证

MIT，见 [LICENSE](LICENSE)。
