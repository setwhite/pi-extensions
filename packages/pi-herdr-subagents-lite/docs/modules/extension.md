# extension

pi 装配层。按 `PI_SUBAGENT_DEPTH` 分流：深度 0 装主代理控制面，深度 >= 1 只装子代理侧。

## 结构

| 文件 | 职责 |
|---|---|
| `index.ts` | `createExtension(deps)`：深度分流 |
| `main.ts` | `session_start` 按 `inHerdr` 建服务并注册工具，`session_shutdown` 按 `closeChildrenOn` 清场 |
| `child.ts` | 注册 `request_input`，每个 `turn_end` 同步写 `result.json`；`questions.json` 在时仍写 `needs_input` |
| `deliver.ts` | 投递闸门：`stage` 先落盘，`flush` 只在空闲时把本会话的整批渲染成一条消息 |
| `outbox.ts` | `<dataDir>/outbox.json`：纯函数去重 / 过期 / 分会话上限，加原子读写的 store |
| `types.ts` | 用到的 pi 扩展面最小契约 |

## 行为

- 主侧 `session_start`：清理过期 run 目录；`inHerdr` 为真时建 Socket 客户端与 run 服务并挂结算投递，为假时整段跳过——外面没有 Socket 可连，注册工具时不抛错。工具两种情况下都注册，调用回 `not_in_herdr`。`enabled: false` 时什么都不注册。
- 结算投递只有一个去处：`deliver` 的 `stage` 先把信封写进 outbox，之后才在空闲时 `flush`。`busy` 由 `agent_start` 置真、`agent_settled` 与 `session_start` 置假；`session_shutdown` 只扔掉合并窗口，不投递。为什么不能只靠宿主的 `followUp` 队列见 [DEC-0077](../decisions/0077-outbox-before-delivery.md)。
- outbox 是所有 pi 会话共用的一份文件，所以每条条目带 `sessionId`（`session_start` 的 `ctx.sessionManager.getSessionId()`，会话切换时更新）。`flush` 只投本会话的条目，别的会话的条目原样留在盘上，不投也不清；本会话没有条目时一次 `sendMessage` 都不调。去重身份因此是 `sessionId + runKey + seq + status`。
- 投递成功才清本会话的条目；`sendMessage` 抛错保留条目，下一次 `agent_settled` / `session_start` 重试。同一条结算因此只会交给宿主一次。
- 追加与投递在同一条串行链上排队：两个子代理同一刻结算，不会互相覆盖 outbox，也不会被对方的清盘吞掉。
- 子侧 `turn_end` 落盘的理由见[研究记录 0007](../research/0007-herdr-socket-api.md)：herdr 在 `agent_settled` 才上报 idle，而 `turn_end` 严格更早，父侧收到 idle 时结果文件必然已写完。
- 子侧没有 `PI_SUBAGENT_RUN_DIR` 时不注册任何东西，避免写到错误位置。

## 取舍

- 零 UI 渲染、零每轮上下文注入：状态看 herdr 侧边栏，进度靠主代理按需 `inspect`。
- 收尾直接调 `closeChildren`，不复用服务内部表。
