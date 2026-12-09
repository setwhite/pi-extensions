# policy

- 拒绝共用 `locked` 类别，hint 指出下一步（`Run /chrome authorize on`）。hint 随拒绝走，不进 `protocol` 的类别表。
- 拒绝以结果返回，不抛出；SDK 会把抛出的错误换成 `details` 为 `{}` 的结果。
- 判定不做 IO、没有定时器，状态只在内存；会话结束回到未授权。
- 授权状态同时决定工具是否可见。判定仍是第二道门：工具挂上后每次调用照样过 `check()`。
- 背景模式已删，理由见 [DEC-0007](../decisions/0007-drop-redundant-pieces.md)。
