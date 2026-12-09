# 0084 忙时 turn_end 注入结算

忙时结算仍只写 `outbox.json`，不调 `pi.sendMessage`，不进宿主 followUp 队列。

- `extension/main.ts` 注册 `turn_end`：`outcome === "aborted"` 直接返回，保留 outbox；否则由 `delivery.drain()` 原子取走本会话信封并清盘，拼成一条 `custom_message` 返回，带 `continue: true`。outbox 为空时返回 `undefined`。
- `drain` 与 `flush` 共用同一条串行链，同一批只消费一次。
- `drain` 与空闲 `sendMessage` 共用 `buildResultMessage`，字段只拼一次。
- 空闲时仍走 `sendMessage(..., { triggerTurn: true, deliverAs: "followUp" })`；`agent_settled` 仍执行 `busy = false; flush()`。

只在 `agent_settled` 投递会把结算压到整轮工具循环之后，主代理循环查 `inspect` 时看不到结果。`turn_end` 是 BoundaryState 边界，返回 `entries` 与 `continue: true` 能在当前回合插入消息并强制下一次 provider 请求。

代价：忙时与空闲时走两个宿主入口，必须共用消息构造函数与消费锁；注入会占当前回合的上下文位置。
