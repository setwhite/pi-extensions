# extension

pi 装配层：主侧生命周期、结算投递、pi CLI 适配、收尾清理。子侧入口在同级的 [`child`](child.md)，本模块不装子侧。

## 结构

| 文件 | 职责 |
|---|---|
| `index.ts` | `createExtension(deps)`：把注入的依赖装成 pi 扩展工厂并导出 |
| `main.ts` | `session_start` 清理过期目录、按 `inHerdr` 建服务并注册工具，`session_shutdown` 按 `closeChildrenOn` 清场 |
| `deliver.ts` | 投递闸门：`stage` 先落盘，`drain` 忙时取走，`flush` 空闲时发送；三者共用一串行链 |
| `result-message.ts` | 结算消息渲染与构造：`customType` / `content` / `display` / `details` 的唯一拼装点 |
| `pi-child.ts` | pi CLI 适配器：子进程 `kind` / argv / env，读 `PI_CODING_AGENT_DIR` 与 `homedir()` |
| `types.ts` | 用到的 pi 扩展面最小契约 |

outbox 的去重与读写规则在 `protocol` 的 `outbox.ts`，本模块只管时机与串行链。

## 行为

- 入口分流不在这一层：根入口 `src/index.ts` 按 `PI_SUBAGENT_DEPTH` 动态加载 `child` 或 `extension`，子进程不加载本模块（[DEC-0078](../decisions/0078-three-layer-boundaries.md)）。
- 主侧 `session_start`：清理过期 run 目录；`inHerdr` 为真时建 Socket 客户端与 run 服务并挂结算投递，为假时整段跳过——外面没有 Socket 可连，注册工具时不抛错。工具两种情况下都注册，调用回 `not_in_herdr`。`enabled: false` 时什么都不注册。
- `pi-child.ts` 是唯一的 pi CLI 适配口：把 `kind: "pi"`、`--session` / `--exclude-tools` 等 argv 与 `PI_*` 环境变量交给 `run/child.ts` 声明的边界。env 注入落在建 pane 的 `tab.create` / `pane.split` 上，不在 `agent.start`。
- agent 目录相关的环境读取只在 `index.ts`：`PI_CODING_AGENT_DIR` 与 `homedir()` 读出后传给 `config` 的纯函数 `agentDir(configured, home)`。
- 结算先落盘：`stage` 把信封写进 outbox，之后才决定投递。忙时 `turn_end` 调 `drain` 取走本会话条目，返回一条 `custom_message` 加 `continue: true` 插进当前工具循环；`outcome: "aborted"` 的回合不注入，保留 outbox。空闲时 `stage` / `flush` 调 `sendMessage(..., { triggerTurn: true, deliverAs: "followUp" })` 唤醒。`busy` 由 `agent_start` 置真、`agent_settled` 与 `session_start` 置假；`session_shutdown` 只扔掉合并窗口，不投递。为什么不能只靠宿主的 `followUp` 队列见 [DEC-0077](../decisions/0077-outbox-before-delivery.md)，忙时入口见 [DEC-0084](../decisions/0084-turn-end-injection.md)。
- outbox 是所有 pi 会话共用的一份文件，所以每条条目带 `sessionId`（`session_start` 的 `ctx.sessionManager.getSessionId()`，会话切换时更新）。`flush` 只投本会话的条目，别的会话的条目原样留在盘上，不投也不清；本会话没有条目时一次 `sendMessage` 都不调。去重身份因此是 `sessionId + runKey + seq + status`；卡死提醒不推进 `seq`，身份再追加窗口时间，两个静默窗口才不会互相吞掉。
- `drain` 与 `flush` 共用同一条串行链与 `buildResultMessage`：忙时注入与空闲发送不会重复消费同一批，消息字段也只拼一次。`agent_settled` 的 `flush` 兜底落在最后一次 `turn_end` 与 `agent_settled` 之间的信封。
- 投递成功才清本会话的条目；读写失败保留条目，下一次 `turn_end` / `agent_settled` / `session_start` 重试。同一条结算因此只会交给宿主一次。
- 追加与投递在同一条串行链上排队：两个子代理同一刻结算，不会互相覆盖 outbox，也不会被对方的清盘吞掉。
- 信封原样透传：`errorKind` 与精简原因来自 `result.json`（[DEC-0080](../decisions/0080-structured-child-error.md)），`notice: "stalled"` 是软提醒（[DEC-0079](../decisions/0079-stall-warning.md)）。本层不加工字段，白名单裁剪在 `run/face.ts`。`worktreeCleanup` 是 `stop` 的同步结果，不走 outbox（[DEC-0081](../decisions/0081-stop-worktree-cleanup.md)）。

## 取舍

- 零 UI 渲染、零每轮上下文注入：状态看 herdr 侧边栏，进度靠主代理按需 `inspect`。
- 收尾直接调 `closeChildren`，不复用服务内部表。
- 不在这里做深度判断：入口已经决定加载哪一层，装配层再判一次只会制造两条分叉。
