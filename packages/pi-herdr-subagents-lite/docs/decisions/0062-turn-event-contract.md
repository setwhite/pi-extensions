# 0062 终止用回合事件，父代理不推断

子代理每结束一个回合，在 `<runBase>.turns/` 写一个 JSON 文件，父代理只认这个文件。`outcome` 只有 `done | error | aborted | quit`。

- 唯一写入者是子进程里的扩展，唯一读取者是父进程里的扩展。
- 写入时机是 `agent_settled`。重试、压缩、重启都在这个点之前结束。
- 内部用 temp + rename，父代理读不到半截文件。
- 父代理投递成功后删除。先投递再删除，崩溃最多重复投一次，不会静默丢。
- `aborted` 标志与 `pendingToolCall` 优先于 `stopReason`；`length` 归 `error` 并说明被截断。

换掉三个真相源：herdr `completion_seq`、子 session 尾部、`.exit` 回执。尾部不看 `stopReason`，会把失败轮当完成；回执永不删除，会把重启中的 agent 判死；读不到文本就停止轮询，会永久丢答案。根因是“谁算完成”没有契约。

代价：多一个目录与计数器，换来删掉轮询、尾部解析、回执三条路径。子进程必须加载本扩展；没加载就由存活兜底报 `lost`（[DEC-0064](0064-liveness-by-agent-absence.md)）。
