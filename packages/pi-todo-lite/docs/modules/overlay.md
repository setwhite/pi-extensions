# overlay

浮窗、状态行与折叠。只读任务快照，不改任务。

## 结构

- `index.ts`：`createOverlay(deps)`，管挂载、popup、状态行去重、折叠与窄屏让位。
- `widget.ts`：`WidgetConfig` 构造、完成样式、宿主宽度截断与组件工厂。

## 用法

`createOverlay` 接收配置、`WidgetConfig`、`getTasks`、`getActiveCtx` 与 `notify`，返回 `refresh`、`toggle`、`restore`、`closePopup`、`shutdown`。提交任务后调 `refresh`；会话恢复调 `restore`；退出调 `shutdown`。

## 不变量

- 浮窗只在有任务、未折叠且 `ctx.ui.custom` 可用时挂载。空表与折叠都不占住 `custom`。
- 挂载按代际作废：释放后晚到的旧工厂立刻 `done`，不叠窗。
- 状态行与上次写入相同就跳过，避免宿主每帧重设。
- 窄屏时浮窗让位，状态行保留一行，口径与折叠时一致。
- popup 只认 `q`、Esc 与再按一次折叠键，不抢编辑器的其它键。

## 取舍

- 折叠是会话内的视图状态，不落快照；新会话从展开开始。
- 组件不缓存任务，每次 render 都读当前快照，所以 `invalidate` 是空操作。
