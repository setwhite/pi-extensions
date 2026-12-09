# 0073 起 agent 后轮询 agent.get，不靠 prompt 重试

`agent.start` 返回不代表能 prompt。herdr 0.9.5 要把托管 agent 从“启动中”推进到“可交互”，只有 `agent.get` 会触发这一步。

- `promptWhenReady` 先按 100ms 轮询到 `interactiveReady === true`，再 prompt，总预算 30 秒。
- `agent_not_found` 与 `agent_not_ready` 都当“还在起”；其他错误立刻抛。
- prompt 之后仍保留 `agent_not_ready` 重试：herdr 可能在刚认成具名 agent 时回旧错误。
- e2e 断言顺序 `startAgent` → `getAgent` → `prompt`。

真机上不轮询时 `spawn` 必在 30.4 秒后 `agent_not_ready`；CLI 每 100ms 发一次 `agent.get`，3.1 秒就就绪。`agent.list` 与 `agent.prompt` 都不推进启动状态。

代价：每个新 pane 多 1–30 次 `agent.get`；就绪判据绑在 herdr 的 `interactive_ready` 上。后续调整见 [DEC-0083](0083-cancellable-readiness-wait.md)。
