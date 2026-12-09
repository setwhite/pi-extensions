# 0007 预览右栏顶对齐、不画标头

> 宽度部分已由 [0008](0008-fixed-left-column-width.md) 与 [0012](0012-content-driven-column-width.md) 取代。

preview 不画 `Preview` 标头，正文从 Tab / 题干那一行开始，与左栏顶部对齐。右栏比左栏多出的行不撑高面板；面板高度仍只由 `ui.maxHeightRatio` 封顶。裁剪仍按 [0004](0004-side-by-side-trim.md)，两栏各自独立。

标头没有信息量；右栏等选项区才起排会把面板往下撑，挤掉聊天区。

代价：竖线随预览宽度移动；右栏可用行数含题干行，算高度时不能假设两栏起点相同。
