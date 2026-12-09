# 0064 存活按 agent 缺席三次判定

> 已废弃（v2）。v2 不再轮询 `agent list` 推断存活；每条 run 一个 `agent.wait` 长请求，pane 或 agent 消失时直接报错（[DEC-0071](0071-completion-by-agent-wait.md)）。

当时有回合在飞的 run 每 15 秒查一次 `agent list`，连续三次查不到判 `lost`；pane 不在 `pane list` 里立即判定。空闲 run 不查。

单次缺席会误杀：herdr 的登记抖动实测超过 4 秒。三次 15 秒把窗口拉到 45 秒，代价是强杀最晚 45 秒才报出。
