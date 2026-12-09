- [x] 已完成
- Spec: docs/specs/0001-demand-paging-compaction.md
- 验收: AC1、AC4、AC5、AC6、AC7、AC8、AC10、AC11

## 交付物

- `src/directory.ts`：页清单渲染、尾部指令组装、模型输出解析（越界与格式错的组丢弃并计数，全空回填兜底组）、两行式目录渲染、旧行继承、预算判定。
- `src/plan.ts`：水位线判定、切点在 pi turn 边界、热区卸载项挑选（同一条只换一次）、跳过与放行判定。全部纯函数。
- `src/index.ts` 接线：`agent_before_settle` 提交 draft（N 条 `context_edit` + 1 条 `compaction`），`session_before_compact` 的 `cancel` 与顶替，`appendUsage` 记账。
- `test/directory.test.ts`、`test/plan.test.ts`、`test/boundary.test.ts`。
- 补充：`src/pages.ts` 的页号续接与 `<pages.dir>/<session8>/.next-page`。

## 前置

0001 完成。`config.ts` 与页划分可用。
