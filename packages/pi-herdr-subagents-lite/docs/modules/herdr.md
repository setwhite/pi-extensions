# herdr

- 传输是逐行 JSON：`{id, method, params}` 进，`{id, result}` 或 `{id, error}` 出。herdr 每回完一条就关连接，所以客户端一请求一连接。
- Windows 上 `HERDR_SOCKET_PATH` 只是管道名，`socketEndpoint` 补 `\\.\pipe\\` 前缀；已带前缀时原样返回。Unix 直接用路径。
- `signal` abort 会立刻销毁在途 socket，按 `herdr_aborted` 收尾，不等超时。
- `closePane` 把 `pane_not_found` 当成功，关 pane 天然幂等。
- 不用 `events.subscribe`：订阅带 `pane_id`，pane 失效会让服务端关掉整条连接。完成通知用 `agent.wait` 长请求（[DEC-0071](../decisions/0071-completion-by-agent-wait.md)）。
- 不用 CLI 子进程；Socket 一次连接搞定。
- 环境变量注入不在 `agent.start`（它没有 `env` 字段），而在建 pane 的 `tab.create` / `pane.split` 上（[研究记录 0007](../research/0007-herdr-socket-api.md)）。
- `getAgent` 不是可选查询：herdr 只在 `agent.get` 里推进托管 agent 的启动状态，不轮询就永远 prompt 不了（[DEC-0073](../decisions/0073-agent-get-readiness-poll.md)）。
