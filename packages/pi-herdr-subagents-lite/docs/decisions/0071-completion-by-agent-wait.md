# 0071 完成通知用 agent.wait，不用 events.subscribe

每条 run 一个 `agent.wait` 长请求，取代订阅与重连对账。

订阅有两条硬约束：`pane.agent_status_changed` 必须带 `pane_id`，任何一条订阅里的 pane 不存在，服务端会关掉整条连接；prd 的 pi 集成从不上报 `done`，完成判定本来就得靠 `result.json` 的 `seq`。订阅只能当“变了”的信号，还要配恢复与快照对账。

`agent.wait` 是服务端事件驱动的长请求，直接给出 idle / done / blocked；pane 被关时返回错误，正好映射成 `failed`。

- watcher 用 `generation` 计数：重开 pane、重新提问、`stop` 后，旧 wait 的返回值直接丢弃。
- 收到 idle 仍以 `result.json` 的 `seq` 是否递增为准。没新文件每 300ms 重读，连续 30 秒没有新 `seq` 才判 `failed`。
- 不订阅任何事件。断线不需要对账，下一条 RPC 自动重连。

代价：一个 run 一条长请求，`maxConcurrent` 上限 64；契约里的订阅与重连条款作废。
