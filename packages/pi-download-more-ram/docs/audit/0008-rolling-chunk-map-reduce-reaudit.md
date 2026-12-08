结论：通过

## 验收

- AC1 通过：`pnpm --filter pi-download-more-ram exec vitest run test/extension/branch.test.ts`（11 passed）。
- AC2 通过：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/plan.test.ts test/compaction/offload.test.ts`（34 passed）。
- AC3 通过：`pnpm --filter pi-download-more-ram exec vitest run test/cold-page/ test/compaction/pointer.test.ts test/extension/draft.test.ts`（69 passed）。
- AC4 通过：`pnpm --filter pi-download-more-ram exec vitest run test/summary/prompt.test.ts test/summary/record.test.ts test/summary/chunk.test.ts`（43 passed）。
- AC5 通过：`pnpm --filter pi-download-more-ram exec vitest run test/summary/merge.test.ts test/summary/programmatic.test.ts`（33 passed）。
- AC6 通过：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/chunk.test.ts`（8 passed）；实跑对抗验证 `phaseMinTokens: 30_000 > chunkMaxTokens: 20_000` 时，25K 超大单轮独立成块、三轮 5K 常规小轮（合计 15K）不提前封块、10K 小轮 + 25K 超大轮 + 5K 尾轮产出 `[e0,e1]` 与 `[e2]` 两块且留尾，首轮缺陷 4 已关闭。
- AC7 通过：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/prewarm.test.ts test/extension/tree.test.ts`（40 passed）；实跑对抗验证 `turn_end` 紧接 `agent_before_settle`（含 10 组不同 Map/Reduce 延迟抖动矩阵、重载后磁盘块命中无 Reduce 缓存、连续两次 `turn_end`、`awaitPlanning` 期间 `abort` 及 `turn_end` 后立刻 `session_before_switch`），零重复 Map 与 Reduce 请求，首轮缺陷 1 已关闭。
- AC8 通过：`pnpm --filter pi-download-more-ram exec vitest run test/extension/draft.test.ts test/extension/commands.test.ts`（41 passed）与 `pnpm --filter pi-download-more-ram test:e2e`（2 files / 6 passed）；实跑对抗验证 `unconfigured` + 残留块/合流缓存及单块直出均拦下并按频次提醒、`circuit_open` 与 `cooling_down` 块命中无 Reduce 缓存均跳过且零写盘、`phaseMode: "llm"` 下 Reduce 抛错与空回复降级在预热和提交双路径均不写 `reduce-merged-*.summary.json`、多行 `\r\n` 自定义 `archiveNotice` 剥离干净且二次压缩 `Previous summary:` 无残留、补算失败与 `gitStatus` 期间切会话中止均写出 0 张孤儿 `turn-*.md` / `entry-*.md`，首轮缺陷 2、3、5 已全部关闭。
- AC9 通过：`pnpm --filter pi-download-more-ram check`（biome 105 files ok、check:imports 68 files ok、tsc 0 errors、vitest 29 files / 384 passed）与 `pnpm --filter pi-download-more-ram test:e2e`（2 files / 6 passed）全绿；`src/` 全部文件最大 150 行（`src/summary/reduce.ts`），均 `<= 150`；`node .tmp/deadcode.mjs packages/pi-download-more-ram` 报告 0 个死导出，已核实旧 `writeSummary` / `readSummary` 彻底删除、`canShortcutReduce` 在 `src/summary/reduce.ts` 与 `src/extension/resolve-reduce.ts` 单一真源复用；重名 `settle` 已消除（收口为 `settleHotZone` 与 `handleBeforeSettle`）；`docs/ARCHITECTURE.md`、`docs/GLOSSARY.md`、`CHANGELOG.md` 已同步，`src/config/` 仅清理 2 处未用导出，`config.json` 与双语 README 零破坏兼容。
- 范围蔓延：无。

## 实跑缺陷与安全前提

- 缺陷：无。首轮 `docs/audit/0007-rolling-chunk-map-reduce.md` 报告的 5 项缺陷全部经对抗复现验证关闭，未发现新缺陷。
- 安全前提（`scope.planning` 栅栏与提交后置落盘的并发生命周期安全）：核心事实为 `turn_end` 的异步 `planPrewarm` 登记必须通过 `awaitPlanning(scope.planning, signal)` 汇入 `commit` 且受 `stale(binding, generation)` 保护，同时 `archiveBranch` 位于所有模型调用与最终 `signal.aborted` 校验之后，否则并发事件将触发重复 Map/Reduce 请求、失效上下文写盘或中止/失败后残留孤儿冷页。实跑 13 项对抗脚本（覆盖 10 组 Map/Reduce 延迟抖动 `[0,0,0,0]` 至 `[20,20,5,10]`、重载磁盘块命中、连续两次 `turn_end`、`awaitPlanning` 中止、`turn_end` 后立刻 `session_before_switch`、含热区 `context_edit` 时的块失败与 `gitStatus` 期间切会话中止）全部 13/13 通过（临时脚本已清理），并配合 `pnpm --filter pi-download-more-ram exec vitest run test/extension/draft.test.ts test/extension/tree.test.ts`（29 passed），前提已实跑证明。

## 质量建议

- `src/compaction/prewarm.ts:98` | `waitFor` 遇到内存槽位为 `failed` 时直接返回 `undefined`，不再尝试从磁盘 `cache` 回读；若某块先因预热瞬时故障标为 `failed`，后续被 `computeMissingChunks` 补算并写入 `.summary.json`，同会话内再次触发提交仍会跳过磁盘缓存而重算该块 | 状态隐患
- `src/extension/resolve-chunks.ts:109-138` 与 `src/summary/llm.ts:28-50` | 两处各自实现同构的有界并发 worker 循环与 `batch` 取消短路逻辑 | Duplicated Code（两处重复，若出现第 3 处应抽象）
- `src/extension/commit.ts:137` | `plan.edits` 过滤掉 `archive.byEntry` 中缺失的纯空白超大工具输出，避免了 `buildDraft` 抛错，但此时 `plan.hotZoneTokens` 仍按已卸载扣减计算 | 状态隐患
- `src/extension/commit.ts:80-93` | 正式 `summarizer` 处于 `circuit_open` 或 `cooling_down` 且全块与 Reduce 缓存均命中（或单块直出）时，当前实现按零模型调用放行并落盘 `turn-*.md` 提交 draft；虽未调用模型也无孤儿页，但与 `docs/ARCHITECTURE.md` 不变量 7「冷却期与熔断期零落盘」的字面表述略有张力，建议后续在文档中明确零模型命中是否例外 | `docs/ARCHITECTURE.md`（不变量 7）
