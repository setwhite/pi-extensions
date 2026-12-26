# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。

## 0.7.0 — 2026-12-27

- 连续压缩时，在原有预算内保留上轮的近期用户请求块，最多 256 个估算 token。区分模型笔记与用户请求，避免同名工具输出被当作用户指令。
- 改：冷页保留工具调用 ID 和结果的 `isError` 标记，便于回查同名工具的多次调用。

## 0.6.0 — 2026-12-26

- 后台预热保留会话缓存键，但不续写主对话。Codex 预热改用 SSE，不再与主请求争用 WebSocket。
- **BREAKING**：每个压缩周期只在首次达到预热线的回合结束时请求一次模型，不再重试。到水位线和普通 `/compact` 只复用预热，没有可用结果时取消。需要 Pi 原生压缩时使用带指令的 `/compact`。
- 关闭自动接管或固定上下文已占满水位线时不再预热。
- 修：等待和提交压缩结果期间按 Esc 都会取消并停止写入。
- 改：bash 工具结果保留退出码、取消、截断和完整输出路径，压缩后回读仍可核对。
- 文档：同步生成导航和索引，裁剪旧版变更日志。

## 0.5.0 — 2026-12-25

- **BREAKING**：配置只读 `<agent-dir>/pi-demand-compact/config.json`，不再回退旧版 `pi-download-more-ram/config.json`；已移除的 `index.carryConstraints`、`prewarm.leadTokens`、`prewarm.retries`、`prewarm.backoffMs`、`compaction.maxSkips` 会作为未知字段报错，需从配置删除。
- 工作记忆改由程序保留压缩范围内全部用户请求原文，按消息序号标注，每条默认上限 1,024 token，合计默认上限 4,096 token（`index.recentUserTokens`、`index.recentUserTotalTokens`）；超长或超总量时附页路径、页号与分卷号，截断说明计入预算。模型继续在 `index.memoryTokens` 内写自由摘要；缺少或空工作记忆按无效输出重试，不再用页内摘录或最近写入路径兜底。
- 新增 `compaction.reopenAutoOnManual`（默认 `true`），控制手动 `/compact` 成功后是否恢复自动压缩；一次自动压缩后实际上下文仍不低于水位线时关闭本会话自动压缩，避免重复提交。
- 固定上下文估算纳入系统消息正文、分段与 `toolsAdded`，提交前和水位线判断同时考虑系统提示、工具定义、摘要与热区，避免低水位线重复提交。
- `pages.maxBytes` 与 `pages.maxLines` 校验不得超过宿主读取上限；读取归档仅忽略 `ENOENT`，其他读盘错误不再当作缺页。
- 预热重试纠错在缺页、工具提示或工作记忆不合规时附带针对性提示。
