# extension

- 根入口按 `PI_SUBAGENT_DEPTH` 动态加载 `child` 或本模块，子进程不加载主侧（[DEC-0078](../decisions/0078-three-layer-boundaries.md)）。
- 首次 `session_start` 异步读一次配置，主工具和子进程的提示词共享该配置。补投仍在 `session_start` 执行，不依赖工具调用。
- 首次调用主工具时，共享一次 run 服务初始化。它先清理过期目录，再创建 Socket 客户端；只有发送请求才连接 Socket。会话提前结束时不保留刚打开的客户端。
- 不在 herdr 会话里也注册工具，但调用回 `not_in_herdr`，不初始化 run 服务。`enabled: false` 时不注册主工具。
- `pi-child.ts` 是唯一的 pi CLI 适配口：`kind: "pi"`、argv 与 `PI_*` 环境变量交给 `run/child.ts` 声明的边界。env 注入落在建 pane 的 `tab.create` / `pane.split` 上，不在 `agent.start`。
- run 服务一结算就交给 `stage` 落盘。合并窗口只推迟通知，不延迟写盘。窗口结束后，忙时 `turn_end` 调 `drain` 取本会话条目并返回 `custom_message` 加 `continue: true`；`outcome: "aborted"` 的回合不注入。
- 空闲时 `flush` 调 `sendMessage(..., { triggerTurn: true, deliverAs: "followUp" })`。`busy` 由 `agent_start` 置真，`agent_settled` 与 `session_start` 置假。
- outbox 每条带 `sessionId`。`flush` 只投本会话，确认本次读到的条目。读盘后新来的结算继续留盘。去重身份是 `sessionId + runKey + seq + status`；卡死提醒不推进 `seq`，身份再追加窗口时间。
- `drain` 与 `flush` 共用同一条串行链与 `buildResultMessage`；同一批不会被消费两次，消息字段只拼一次。
- `turn_end` 保留其他扩展先前提交的条目，再追加结算。批量确认部分失败时仍返回完整消息并报错；同一实例再次读到未清条目时只确认，不重发。
- 退出时停止投递，等待已经排队的写入完成。重启后补投不再等待上一次的合并窗口。投递时只查已打开的运行表，用 id 和 runKey 区分当前任务与历史记录，补投不会为此创建 Socket 客户端。
- 本层不加工信封字段；白名单裁剪在 `run/face.ts`。`worktreeCleanup` 是 `stop` 的同步结果，不走 outbox。
- 零 UI、零每轮上下文注入；收尾直接调 `closeChildren`。
