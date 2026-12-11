# 0068 run 附属文件按保留期清理

`runs/` 下的 brief、identity、inbox、回合事件、artifact 按修改时间保留 `runRetentionMs`（默认 30 天，`0` 永不清理）。本次会话在跑的 run 一律不删。清理时机见[当前契约](../specs/0002_v2_architecture_spec.md)。

这些文件只增不减。一个 run 十几 KB，超长结果还要额外写 artifact。

只按 `mtime` 判断，不读内容，不认领别人的文件。过期后 `Full result:` 路径失效，契约不再承诺 artifact 永久保留。

代价：长会话里上下文中的 `Full result:` 路径可能之后失效；删除是静默的，失败也不通知。
