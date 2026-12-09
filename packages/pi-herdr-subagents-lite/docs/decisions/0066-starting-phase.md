# 0066 启动中也是状态

run 增加 `starting`：已占并发槽，pane 或 agent 还没就绪。`run` 与 `send` 触发的重启都从这里开始，等 pane 与 agent 都登记完才转 `running`。

原来 run 一进状态表就是 `running`，存活对账在 `tab create` / `agent start` 还没返回时就查 `agent list`，一拍判 `lost`。

- `starting` 占槽，`idle` / `dead` 不占。
- 存活对账只看 `running`。
- `send` 撞上 `starting` 直接拒绝，不排队：并行工具调用里第二条 `send` 撞上同一个重启窗口，排队会在同一个 pane 上起两次 agent。
- `requireSlot` 排除发起重启的 run 自己。
