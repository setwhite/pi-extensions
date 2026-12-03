# 0079 卡死只发软提醒 stallWarnMs，不动 pane 也不动状态

## 决定

- 新配置 `stallWarnMs`：默认 `900000`（15 分钟），范围 `0..86400000`，`0` 表示关闭。键序在 `interruptGraceMs` 之后、`closeChildrenOn` 之前。
- `watch` 把它作为 `agent.wait` 的原生 `timeout_ms`，不再传 `undefined` 无限干等。
- 到点投递一次 `notice: "stalled"` 信封，只带白名单字段：`id`、`status`、`silentMs`。不杀 pane、不改 run 状态、不结算。
- 提醒后立刻重新挂 `agent.wait`；herdr 超时回 `error code: "timeout"`，按窗口到期处理，不是失败。
- 每个静默窗口一次。`steer` 续跑后重置计时；`silentMs` 从 `stallWarnMs` 起逐窗口累加。
- 提醒不推进 `seq`，所以 outbox 身份在 `sessionId + runKey + seq + status` 之后追加窗口时间：同一窗口重复入队仍去重，相邻两个窗口各投一次。

## 为什么

- 现状是无限等：子代理卡住时，父代理与人类都只能看到 `running`，没有可行动的信号。
- herdr 的 `agent.wait` 本来就支持 `timeout_ms`。用原生超时，不新增轮询，也不另起定时器。
- 提醒必须与失败分开：卡住的可能正是长思考，杀 pane 或判 `failed` 都会丢上下文。

## 代价

- 每 `stallWarnMs` 一个信封，会走 outbox 与投递路径（[DEC-0077](0077-outbox-before-delivery.md)），父代理要多认一个 `notice` 字段。
- 多一条配置与一组测试；`0` 关闭时这条路径整个不存在。
- 提醒是单程的：想知道「还卡着吗」，父代理仍要自己 `inspect`。

## 否决的替代

- **硬超时判 `failed`**：长任务正常跑也会被杀，pane 与上下文一起白丢。
- **watcher 自己起定时器轮询**：与 [DEC-0076](0076-single-watch-ownership.md) 的「只有 watcher 一个执行体」冲突，herdr 已有原生超时。
- **提醒后重开 pane**：等于把「模型在长思考」当故障处理。
- **每次 `agent.wait` 返回都报一次**：会刷屏，而且命中当前状态时它会立刻返回。
