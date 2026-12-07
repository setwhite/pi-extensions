- [ ] 未开始
- Spec: docs/specs/0001-pi-download-more-ram.md
- 验收: AC8、AC9、AC10

## 交付物

- `src/compaction/index.ts`：模块入口，导出规划、预热、取消三类能力
- `src/compaction/types.ts`、`watermark.ts`、`cut.ts`、`offload.ts`、`draft.ts`：纯核，收 token 估算、配置与条目序列
- `src/compaction/prewarm.ts`：预热协调器，同 key 去重、并发上限、`AbortController` 表、`PrewarmState` 迁移
- `test/compaction/plan.test.ts`、`offload.test.ts`、`prewarm.test.ts`，用表驱动与可控时钟

## 前置

- 依赖 todo 0001 的 `config`、todo 0002 的冷页、todo 0003 的摘要生成。
- 切点与双预算规则以 [ADR 0004](../adr/0004-dual-budget-hot-zone-with-hard-ceiling.md) 为准，不在测试里另定阈值。
