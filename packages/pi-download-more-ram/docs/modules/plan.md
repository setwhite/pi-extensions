# plan

- 水位线取 `min(watermark.tokens, contextWindow - reserveTokens)`。
- 切点只在完整回答的 `assistant` 之后，且不能落在列表末尾。
- 冷区切点取不超 `hotZone.tokens` 的最长后缀。
- 超过 `hotZone.maxToolResultTokens` 且未卸载过的 `toolResult` 进卸载项。
- 手动 `/compact` 绕过水位线；自动路径到线才动。
- 这里只返回 `below` / `plan` / `skip`，写盘与预热在别的模块；`skip` 带原因。
