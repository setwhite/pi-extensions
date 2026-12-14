# plan

- 水位线取 `min(watermark.tokens, contextWindow - reserveTokens)`。
- 切点只在完整回答的 `assistant` 之后，且不能落在列表末尾。
- 冷区切点取不超 `hotZone.tokens` 的最长后缀。
- `planToolOffload` 做一级降级纯决策：到线时收集冷区（`tools.hotZoneTokens` 之前）所有未卸载的大工具输出与可改写的大工具输入；仅当净释放 `>= effectiveToolMinSavings` 且降后 `<= effectiveToolTarget`（小窗口按有效水位线等比缩放，显式配置 ratio 时优先）才返回计划，否则返回 `undefined` 跳过一级直进二级。
- 二级压缩时，热区里超过 `hotZone.maxToolResultTokens` 且未卸载、未排除的 `toolResult` 进卸载项。
- 手动 `/compact` 绕过水位线与一级降级；自动路径到线才动。
- `planCompaction` 只返回 `below` / `plan` / `skip`，写盘与预热在别的模块；`skip` 带原因。
