- [ ] 未开始
- Spec: docs/specs/0001-pi-download-more-ram.md
- 验收: AC5、AC6、AC7

## 交付物

- `src/summary/index.ts`：模块入口，导出生成摘要与查询健康状态两个能力
- `src/summary/types.ts`、`chunk.ts`、`prompt.ts`、`merge.ts`：纯核，无宿主类型，收 `now` 与 `complete` 为参数
- `src/summary/health.ts`：`SummarizerHealth` 与 `SummaryOutcome` 状态机，纯函数迁移
- `src/summary/programmatic.ts`：显式纯程序抽取，只在 `toolMode` 或 `phaseMode` 为 `"programmatic"` 时启用
- `src/summary/complete.ts`：薄壳，管超时、回退链与单次请求
- `test/summary/chunk.test.ts`、`prompt.test.ts`、`health.test.ts`、`merge.test.ts`、`programmatic.test.ts`、`unconfigured.test.ts`

## 前置

- 依赖 todo 0001 的 `config`、todo 0002 的冷页路径与缓存格式。
- 注入的 `complete` 形状以 `docs/ARCHITECTURE.md` 第 3 节白名单为准，核不 import 宿主类型。
