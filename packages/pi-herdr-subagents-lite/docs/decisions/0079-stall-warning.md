# 0079 卡死只发软提醒，不动 pane 也不动状态

新增 `stallWarnMs`：默认 900000，范围 0..86400000，`0` 关闭。`watch` 把它作为 `agent.wait` 的原生 `timeout_ms`。

到点投递一次 `notice: "stalled"`，只带 `id`、`status`、`silentMs`；不杀 pane、不改状态、不结算。提醒后立刻重挂 `agent.wait`；herdr 的 `timeout` 按窗口到期处理，不是失败。每个静默窗口一次；`steer` 续跑后重置计时。

提醒不推进 `seq`，outbox 身份在 `sessionId + runKey + seq + status` 后追加窗口时间，同一窗口去重，相邻窗口各投一次。

现状是无限等，子代理卡住时父代理与人都只看到 `running`。提醒必须与失败分开：卡住的可能正是长思考。

代价：每个窗口一个信封，父代理要多认一个 `notice` 字段；`0` 关闭时这条路径不存在。
