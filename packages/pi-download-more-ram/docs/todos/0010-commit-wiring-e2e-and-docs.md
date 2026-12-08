- [x] 已完成
- Spec: docs/specs/0002-rolling-chunk-map-reduce.md
- 验收: AC8、AC9

## 交付物

- `src/extension/commit.ts`、`src/extension/summary-input.ts`、`src/extension/before-settle.ts`、`src/extension/before-compact.ts`、`src/extension/commands.ts`：接入封存块与预热 Reduce 复用（全命中零模型调用、在途 `waitFor` 复用、缺失块并发补算绝不重算已预热块、二次压缩延续 `previousSummary`、手动 `/compact <focus>` 复用块摘要只发 1 次带 `focus` Reduce），保持安全不变量与准确单次 `usage` 记账
- 全包整洁与架构守卫：消除 `compaction` 与 `extension` 中三处重名 `settle` 歧义，清理死导出，核对全部 `src/` 文件 <= 150 行，更新 `scripts/import-graph.mjs`
- `test/extension/draft.test.ts`、`test/extension/commands.test.ts`、`test/e2e/turn.test.ts`、`test/docs.test.ts`、`test/boundary.test.ts`：补齐 AC8、AC9 与全链路 E2E 验证
- `docs/ARCHITECTURE.md`、`docs/GLOSSARY.md`、`CHANGELOG.md`：按最终落地实现同步架构、术语与变更记录，确认 `config.json` 与双语 README 零破坏兼容

## 前置

- 依赖 todo 0009 完成。
