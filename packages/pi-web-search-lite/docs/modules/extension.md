# extension

- 只有 `tools.*.enabled` 为真时才注册对应工具，并把名字记入激活候选。
- `deferred` 模式下工具默认不活动，激活只能发生在 `session_start` 之后。
- 宿主没有 `tool_search` 时，直接激活本扩展工具并打印一行警告，行为等价 `eager`。
- spill 清理失败只警告，不阻塞启动。
- 工具名与配置读取只在这里发生。
