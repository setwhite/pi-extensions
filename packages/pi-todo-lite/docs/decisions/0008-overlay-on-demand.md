# 0008 浮窗按需挂载

`ui.mode: "overlay"` 的浮窗只在“有任务、未折叠、有 UI”时挂着。空表、折叠、`!ctx.hasUI` 一律释放。取代 [0007](0007-zero-height-ui.md) 里“挂常驻浮窗”与“折叠不撤窗”。

`ctx.ui.custom` 要到 `done()` 才结束，pi 会对它发 `ui_prompt_start`。别的扩展会把这个 pane 当成“在等用户回答”，herdr 会一直显示红色 blocked。浮窗从头挂到尾就从头误报到尾。空表时 `visible()` 本来就是假，提前挂省不了什么。

代价：首条任务提交时多一次异步挂载；折叠改成卸载浮窗、底栏留一行；`session_compact` 与 `session_tree` 也重置折叠。
