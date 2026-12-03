# 0084 忙时 turn_end 注入结算

## 决定

- 忙时结算仍只写 `outbox.json`，不调用 `pi.sendMessage`，不进宿主的 followUp 内存队列。
- `extension/main.ts` 注册 `turn_end`：
  - `event.outcome === "aborted"` 时直接返回 `undefined`，保留 outbox，不覆盖用户中断。
  - 否则由 `delivery.drain()` 原子取走本会话全部待投递信封并清盘，拼成一条 `custom_message` 返回，带 `continue: true`。
  - outbox 为空时返回 `undefined`，不返回 `continue: true`。
- `drain` 与 `flush` 共用 `createDelivery` 的同一条串行链，同一批信封只会被消费一次。
- `drain` 与空闲 `sendMessage` 共用 `buildResultMessage`，`customType` / `content` / `display` / `details` 只拼一次。
- 空闲时仍走 `sendMessage(..., { triggerTurn: true, deliverAs: "followUp" })`；`agent_settled` 仍执行 `busy = false; flush()`，兜底落在最后一次 `turn_end` 与 `agent_settled` 之间的信封。

## 为什么

主代理连续工具调用期间 `busy` 一直为真，只在 `agent_settled` 投递会把结算压到整轮工具循环之后。主代理循环查 `inspect` 时因此一直看不到结果。

`turn_end` 是 pi 的 `BoundaryState` 边界，返回 `entries` 与 `continue: true` 可以在当前回合插入一条 `custom_message` 并强制下一次 provider 请求。这样既保留 [DEC-0077](0077-outbox-before-delivery.md) 的落盘保证，又不用把消息交给宿主内存队列。

## 代价

- 忙时与空闲时走两个宿主入口：`custom_message` entry 与 `sendMessage`。两者必须共用消息构造函数，否则格式会漂移。
- `drain` 与 `flush` 必须共用消费锁，否则同一批可能既被注入又被 `agent_settled` 发送。
- 注入会占当前回合的上下文位置；消息量仍受 outbox 合并与条数上限约束。

## 否决的替代

- **忙时也调 `sendMessage`**：会进 followUp 内存队列，DEC-0077 已实测丢消息与延迟重复投递。
- **只在 `agent_settled` 投递**：主代理长工具循环期间收不到，正是本决策要修的问题。
- **从内存直接取结算**：outbox 是跨进程与重启后的唯一真相，不能绕过。
