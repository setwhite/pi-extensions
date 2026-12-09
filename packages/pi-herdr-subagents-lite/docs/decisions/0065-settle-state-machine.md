# 0065 结算收敛成一个状态机

每个 run 只有 `running`、`idle`、`dead`、`closed` 四个状态，另加 `starting`（启动中占槽，不参与存活对账）。`settle` 是唯一收尾入口：投结果 → 决定是否关 pane → 改状态。

关 pane 只是 `idle` 上的 `paneClosed` 标志，不是单独状态。`closed` 只在父会话退出或 `closeChildrenOn` 命中时出现；删了记录就再也没法 `send`。

旧实现有 `finish`、`exited`、`closeAfterExit` 三套结算，各自决定要不要关 pane，规则互相矛盾；`live` 一个字段同时表示“等下一轮”和“pane 没关”，推不出分支该做什么。

规则：投递成功才删回合文件；投递抛错保留重试，连续三次失败通知一次。关 pane 失败不改变已投递结果，只记 `leftOpen`。先投递再关 pane。`settle` 幂等，按 `lastTurn` 去重。关 pane 不删记录，`send` 可复用 `sessionFile` 重启。

代价：测试要覆盖四条边；`idle` 的 run 仍占内存与 pane，不占并发槽。
