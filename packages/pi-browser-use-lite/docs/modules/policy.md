# policy

- 拒绝共用 `locked` 类别，hint 指出下一步（`Run /chrome authorize on`）。hint 随拒绝走，不进 `protocol` 的类别表。
- 拒绝以结果返回，不抛出；SDK 会把抛出的错误换成 `details` 为 `{}` 的结果。
- 在 `globalThis` 按会话 id 存授权开关和运行状态。`reload` 保留开关，其他结束原因删除记录。不落盘。
- 本会话已有的选择优先，包括显式关闭。没有记录时，`authorizeOnStart` 为真或同进程有其他运行中的已授权会话就放行。子代理据此继承，不校验父子关系，也不同步后续开关。
- 授权状态同时决定工具是否可见。判定仍是第二道门：工具挂上后每次调用照样过 `check()`。
- 背景模式已删，理由见 [DEC-0007](../decisions/0007-drop-redundant-pieces.md)。
