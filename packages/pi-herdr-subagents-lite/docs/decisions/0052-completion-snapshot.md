# 0052 完成检测用 agent list 快照

> 完成检测已被 [DEC-0062](0062-turn-event-contract.md) 取代，存活判定已被 [DEC-0064](0064-liveness-by-agent-absence.md) 取代。

当时父侧轮询 `herdr agent list`，按 `completion_seq` 与 `agent_status` 判断完成，再读子 session 尾部。一次调用覆盖所有 run，herdr 重启后下一拍自动对账。

后来加了空闲档轮询、结果只投一次、死亡只认事实、按 session 文件认身份。最终仍不订阅事件：CLI 没有订阅命令，自建 socket 要绑协议版本与重连，复杂度超过省下的进程启动。
