# extension

- `herdr:blocked` 的 true 与 false 只在同一个 `try/finally` 里成对出现。
- 宿主 `signal` 中止时调 `component.abort()`；挂载前已中止也要补一次。
- 非 TUI 或没有 `ctx.ui.custom` 时直接抛错，不返回空答案。
- 问答 schema 保持 `constrainedSampling` 的严格子集：不加 `Type.Union` 或 `maxItems`，两层数组都设 `minItems: 1`。上限取配置，只写进描述。
- 回放缺 `questions` 的旧记录时，`renderResult` 只信 `details`，不抛。
