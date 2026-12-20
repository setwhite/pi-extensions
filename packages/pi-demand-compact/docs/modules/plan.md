# plan

- 水位线取 `min(watermark.tokens, contextWindow - reserveTokens)`。
- 切点只在完整回答的 `assistant` 之后，且不能落在列表末尾。
- 冷区切点取不超 `hotZone.tokens` 的最长后缀；没有安全切点返回 `no-cut`。若最新一段本身超过 `hotZone.tokens`，仍保留最后一个安全切点，不截断热区消息。
- 手动 `/compact` 绕过水位线，自动路径到线才动；两者都只分页，不生成工具换出项，也不追加 `context_edit`。
- `planCompaction` 按切点保留热区并计入新摘要后的总量，只有低于水位线才返回 `plan`，否则返回 `over-watermark` 跳过；不再向前收窄热区。
- `planCompaction` 只返回 `below` / `plan` / `skip`，写盘与预热在别的模块；`skip` 带原因。
