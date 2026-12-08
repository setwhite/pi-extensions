- [x] 已完成
- Spec: docs/specs/0002-rolling-chunk-map-reduce.md
- 验收: AC1、AC2、AC3

## 交付物

- `src/extension/branch.ts`、`src/extension/text.ts`：`readBranch` 对齐 pi 宿主投影逻辑，继承最新 `compaction.summary`、按 `firstKeptEntryId` 切片、应用活跃 `context_edit`（`null` 删除、非空替换并重算 token），提取 `text`、`toolCall` 摘要、`custom_message`、`branch_summary`，分离纯正文与渲染头
- `src/compaction/cut.ts`、`src/compaction/plan.ts`、`src/compaction/offload.ts`：切点与硬天花板缩轮严格对齐完整轮边界；自动模式支持在热区加未封存零头不超 `hotZone.maxTokens` 时对齐封存块末尾；增加 `allowContextEdits: false` 禁止热区卸载开关
- `src/cold-page/page.ts`、`src/cold-page/paths.ts`、`src/cold-page/store.ts`、`src/cold-page/cache.ts`、`src/cold-page/prune.ts`：废弃 `phase-*.md`，冷页 `kind` 收口为 `turn` 与 `entry`；分块与合流缓存只写 `.summary.json` 并受 `pageRetentionMs` 清理；统一路径正斜杠、反引号包裹与安全 CommonMark 渲染
- `src/compaction/pointer.ts`、`src/extension/archive.ts`：模板替换改为函数式防 `$` 转义；空正文轮跳过落盘；纯工具轮取工具名作 `topic`，不再退化为 `archived history`
- `test/extension/branch.test.ts`、`test/compaction/plan.test.ts`、`test/compaction/offload.test.ts`、`test/cold-page/`、`test/compaction/pointer.test.ts`、`test/extension/draft.test.ts`：补齐 AC1、AC2、AC3 测试

## 前置

无
