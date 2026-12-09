# 0007 零行高界面：角落浮窗 + 底栏一行

> 浮窗常驻部分已由 [0008](0008-overlay-on-demand.md) 取代：现在按需挂载，折叠即释放。

删掉 `ctx.ui.setWidget`，不再支持 `ui.widget.placement`。`ui.mode` 默认 `"overlay"`：`ctx.ui.custom` 挂非抢焦点浮窗，`nonCapturing: true`，`visible(termWidth)` 控制显隐。终端窄于 `ui.overlay.minTerminalWidth`（默认 100）时改在底栏写一行。`"status"` 档只写底栏一行，`alt+t` 弹只读浮层；`overlay` 档 `alt+t` 把浮窗压成一行。

`setWidget` 挂在输入框上下，直接吃掉对话阅读区。浮窗不抢焦点，`PageUp` / `PageDown` 照常滚屏。窄屏借底栏一行，不动宿主 footer，不跟第三方扩展打架。

代价：依赖宿主的 `nonCapturing` 与 `visible`；窄屏兜底是渲染期副作用；0.3 配置在 0.4 上报错，要改一行。
