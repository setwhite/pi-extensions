# extension

工具注册与执行。把模型参数接到组件，再把结果写回聊天记录。

## 结构

`index.ts` 含 `ASK_PARAMETERS`、`createExtension(pi)`、`renderCall` / `renderResult` 与 `execute`。

## 用法

入口只调 `createExtension`。`execute` 先解析参数，确认当前是 TUI，再发 `herdr:blocked(true)`，挂组件，等 `Outcome`，最后在 `finally` 发 `herdr:blocked(false)`。

## 不变量

- `herdr:blocked` 的 true 与 false 只在同一个 `try/finally` 里成对出现。
- 宿主 `signal` 中止时调 `component.abort()`；挂载前已中止也要补一次。
- 非 TUI 或没有 `ctx.ui.custom` 时直接抛错，不静默返回空答案。
- `ASK_PARAMETERS` 保持 `constrainedSampling` 的严格子集：不加 `Type.Union` 或 `maxItems`。
- 回放缺 `questions` 的旧记录时，`renderResult` 只信 `details`，不抛。

## 取舍

- schema、注册与执行放在同一个模块。它们共享配置与工具名，拆开只会多传一层依赖。
- 结果渲染直接改 `context.lastComponent` 的文本，避免每帧新建组件。
