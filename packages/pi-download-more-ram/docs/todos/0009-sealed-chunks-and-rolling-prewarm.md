- [x] 已完成
- Spec: docs/specs/0002-rolling-chunk-map-reduce.md
- 验收: AC6、AC7

## 交付物

- `src/compaction/chunk.ts`（或拆分自 `task.ts`）、`src/compaction/index.ts`：纯函数 `partitionSealedChunks` 正向按完整轮贪心切分确定性封存块（满 `phaseMinTokens` 封块、不超 `chunkMaxTokens`、超大单轮独立成块、排除热区轮），保证尾部追加新轮时不改已有块边界与指纹
- `src/compaction/prewarm.ts`：`PrewarmCoordinator` 支持 `waitFor` 复用在途 Promise、磁盘 `.summary.json` 回读缓存、`abortAll()` 立即中止在途请求并阻断落盘，保持并发上限与状态迁移
- `src/extension/prewarm-plan.ts`、`src/extension/events.ts`：`turn_end` 并发预热热区前全部未缓存封存块，全块就绪且需合流时后台预热 1 个无 `focus` Reduce 任务，彻底移除旧单 16K 前缀死水预热与 `phase-*.md` 落盘
- `scripts/import-graph.mjs`：登记新增或调整后的模块边
- `test/compaction/chunk.test.ts`、`test/compaction/prewarm.test.ts`、`test/extension/tree.test.ts`：补齐 AC6、AC7 测试

## 前置

- 依赖 todo 0007 的按轮投影与冷页缓存契约。
- 依赖 todo 0008 的无广播 Map 与 `reduceSummaries` 能力。
