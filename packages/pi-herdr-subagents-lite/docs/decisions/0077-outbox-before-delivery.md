# 0077 结算先落盘 outbox，只在空闲时交给宿主

结算投递原来是 `deliverEnvelopes` 直接调一次 `pi.sendMessage(..., { triggerTurn: true, deliverAs: "followUp" })`，把排队交给宿主。实测这条队列既丢消息，也延迟重复投递，不能当投递保证。

## 实测

同一套代码，父会话 `session.jsonl` 逐条核对：

- 子代理在父代理**空闲**时结算：消息立刻落盘，会话多一条 `subagent_result`。
- 子代理在父代理**回合进行中**结算：消息进 pi 的内存 followUp 队列，最终一条都没进会话文件。六次里丢了三次。
- 队列还会延迟重复投递：`todo-batch2` 的结算消息在父会话里出现两次，相隔约 8 分钟；第二次是队列在之后的某个空闲点被 drain 出来的。

`pi` 的 `docs/extensions.md` 写的正是这个模型：

- 第 336 行：`agent_end` 不是最终空闲信号——自动重试、最终尝试恢复、压缩重试与排队消息都会让它继续跑，要看 `agent_settled`。
- 第 691 行：`agent_settled` 里 `ctx.isIdle()` 为 true；在这里请求的 run 会在所有 settled handler 之后启动。
- 第 1255 行：`ctx.isIdle()` 在处理 run、自动重试、自动压缩重试或排队续跑时为 false。

结论：把消息交给宿主排队，就没有投递保证。队列在内存里，丢了没人知道；drain 的时机也不由我们决定。

## 规则

- **先落盘**：`run` 的合并窗口吐出信封后，`extension` 先把它写进 `<dataDir>/outbox.json`（唯一临时文件原子替换，复用 `run` 的 `writeAtomic`），再决定投不投。
- **一条结算一个身份**：`key = sessionId + runKey + seq + status`。同一份 `result.json` 的结算重复入队只留一条；换个会话写入算另一条。条目带 `createdAt`，读回时丢掉超过 `runRetentionMs` 的；条数上限 64，防单文件无限增长。
- **按会话分账**：`<dataDir>/outbox.json` 由所有 pi 会话共用一份，所以每条条目带 `sessionId`，取自 `session_start` 的 `ctx.sessionManager.getSessionId()`，会话切换时跟着换。flush 只投 `sessionId` 等于当前会话的条目；别的会话的条目原样留在盘上，不投也不清。当前会话没有条目时一次 `sendMessage` 都不调。
- **淘汰按会话分组**：总量上限超了先丢条目最多的那个会话里最旧的一条。一个会话的堆积挤不掉另一个会话刚写的条目，64 条总量上限仍然生效。
- **只在空闲投递**：`main` 用 `busy` 标志跟踪宿主——`agent_start` 置 true，`agent_settled` 置 false 并 flush，`session_start` 置 false 并 flush。只有 `!busy` 且当前会话有条目时才把它自己待投递的信封合并成一条 `subagent_result` 交给 `sendMessage`。`deliverAs: "followUp"` 与 `triggerTurn: true` 保留，但调用时机由我们保证是空闲，这时它不会进宿主的排队路径。
- **提交后立即清盘**：`sendMessage` 正常返回就清掉本会话的条目，别的会话的条目留在原处；抛错则原样保留，等下一次 `agent_settled` / `session_start` 重试。没有「先入队、失败再投一遍」的双路径，所以一条信封只会交给宿主一次。
- **整段串行**：一次 flush 的「读盘 → 交给宿主 → 清盘」与一次结算的「追加 → flush」在同一条串行链上。两个子代理同一刻结算时，后一个的追加不会插在前一个的读盘与清盘之间，把前一条吞掉。
- **进程重启补投**：`session_start` 也 flush 一次，把上次进程没交出去的结算补上；outbox 空时它什么都不发。
- **收尾不投递**：`session_shutdown` 只把 `busy` 置 true、丢弃合并窗口，outbox 文件留着由下一次 `session_start` 补投。

## 代价

- 多一份磁盘状态 `<dataDir>/outbox.json`。它不在 `runs/` 下，不会跟着过期 run 目录被删。
- 提交成功但清盘失败时，本会话靠内存里的已投集合挡住重复；进程重启后可能再投一次（at-least-once）。这是为了不丢消息主动选的偏向。
- `Envelope` 多两个字段（`runKey`、`seq`）只作去重身份，不渲染进模型面。
- outbox 共享这条风险已解决：早先它是一份不分会话的文件，谁先 `agent_settled` 谁就把别人的条目一并投进自己的会话再清盘，结果是 A 永远收不到自己的通知、B 收到别人的通知。现在靠 `sessionId` 标记与「只投、只清本会话」的 flush 挡住。残留只是别家条目在盘上短暂占位，淘汰按会话分组，不会挤掉本会话的条目。

## 否决的替代

- **只靠 followUp 队列**：实测丢三次、重复一次，见上。
- **内存数组暂存**：父进程一重启就没了，而 `spawn` 早已返回、子代理还在跑，结果无处可去。
- **定时器轮询 outbox**：忙闲与空闲时刻只有宿主知道；轮询只会造出「以为空闲、其实在跑」的新竞态。
- **按 id 去重**：同名 run 续跑（steer）会产生新的结算，按 id 去重会把后来的问题或结果吞掉。

后续调整见 [DEC-0079](0079-stall-warning.md) 与 [DEC-0084](0084-turn-end-injection.md)（忙时由 `turn_end` 注入当前工具循环，空闲仍走 `sendMessage`）。
