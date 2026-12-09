# 0077 结算先落盘 outbox，只在空闲时交给宿主

宿主 followUp 队列会丢消息，也会延迟重复投递。实测父代理忙时结算六次丢三次，还有一条隔 8 分钟重复出现。队列在内存里，丢了没人知道。

- 结算先写 `<dataDir>/outbox.json`，用唯一临时文件原子替换，再决定投不投。
- 身份是 `sessionId + runKey + seq + status`。同一份 `result.json` 只留一条；条目带 `createdAt`，超过 `runRetentionMs` 丢掉；总量上限 64。
- outbox 由所有 pi 会话共用，每条带 `sessionId`。`flush` 只投、只清本会话；别的会话条目原样留盘。
- `busy` 由 `agent_start` 置真，`agent_settled` 与 `session_start` 置假并 flush。只在空闲时合并成一条 `subagent_result` 调 `sendMessage`。
- 提交成功就清本会话条目；抛错保留，下一次重试。没有“先入队、失败再投”的双路径。
- 追加与 flush 在同一条串行链上，两个子代理同一刻结算不会互相吞掉。
- `session_shutdown` 只置 `busy` 并丢弃合并窗口，outbox 留给下一次 `session_start` 补投。

代价：多一份磁盘状态；清盘失败时重启后可能再投一次。后续忙时注入见 [DEC-0084](0084-turn-end-injection.md)。
