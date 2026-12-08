结论：退回开发

## 验收

- AC1 通过：`pnpm --filter pi-download-more-ram exec vitest run test/extension/branch.test.ts`（10 passed），并对真实 `@earendil-works/pi-coding-agent` 1.8.0 `buildSessionProjection` 完成逐条实跑对账。
- AC2 通过：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/plan.test.ts test/compaction/offload.test.ts`（34 passed）；对抗验证单条超大轮（>128K）、含超大工具单轮与 `allowContextEdits: false` 均符合契约。
- AC3 通过：`pnpm --filter pi-download-more-ram exec vitest run test/cold-page/ test/compaction/pointer.test.ts test/extension/draft.test.ts`（64 passed）；实跑真实 `@earendil-works/pi-tui` 1.8.0 `Markdown` 渲染 `renderPages` 与 `buildDraft` 对 Windows 路径 `C:\Users\Charles Liu\.pi\agent\pi-download-more-ram\pages\sess-1\turn-e1-abcdef1234567890.md`、`entry-e2-1234567890abcdef.md` 及含 `$&` / `$1` / `{path}` / 反引号路径的输出，正斜杠与路径字符完整保留、无转义丢斜杠。
- AC4 通过：`pnpm --filter pi-download-more-ram exec vitest run test/summary/prompt.test.ts test/summary/record.test.ts test/summary/chunk.test.ts`（43 passed）。
- AC5 通过：`pnpm --filter pi-download-more-ram exec vitest run test/summary/merge.test.ts test/summary/programmatic.test.ts`（33 passed）。
- AC6 未通过：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/chunk.test.ts`（7 passed），但对抗实跑配置 `prewarm.phaseMinTokens: 30_000`、`summarizer.chunkMaxTokens: 20_000`（配置校验合法）且存在单轮 `tokens: 25_000` 时，`partitionSealedChunks` 期望按「单轮本身超过 `chunkMaxTokens` 时独立成块」产出 1 块，实际在 `src/compaction/chunk.ts:31-32` 因 `totalTokens < minTokens` 提前返回 `[]`，超大轮被丢弃。
- AC7 未通过：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/prewarm.test.ts test/extension/tree.test.ts`（40 passed），且 `waitFor` 调用方 `signal` 中止与 `abortAll()` 阻断迟到 `writeCache` 均对抗通过；但实跑真实宿主顺序时序 `await host.fire("turn_end")` 紧接 `await host.fire("agent_before_settle")` 时，期望 2 个封存块各发 1 次 Map 请求（共 2 次），实际发出 4 次 Map 请求（每块重复发 2 次），违背「同 key 不重复发请求」。
- AC8 未通过：`pnpm --filter pi-download-more-ram exec vitest run test/extension/draft.test.ts test/extension/commands.test.ts`（35 passed）与 `pnpm --filter pi-download-more-ram test:e2e`（6 passed），但对抗实跑复现四项违背「`before-settle` / `before-compact` 既有安全不变量全部保持」及「绝不重算已预热块」的真实缺陷（见下节缺陷 1、2、3、5）。
- AC9 通过：`pnpm --filter pi-download-more-ram check`（biome 105 files ok、check:imports 68 files ok、tsc 0 errors、vitest 29 files / 377 passed）与 `pnpm --filter pi-download-more-ram test:e2e`（2 files / 6 passed）全绿；`src/` 全部 67 个文件最大 147 行（`src/extension/projection.ts`），均 `<= 150`；三处重名 `settle` 已消除；`docs/ARCHITECTURE.md`、`docs/GLOSSARY.md`、`CHANGELOG.md` 已同步，`config.json` 与双语 README 零破坏兼容且 `test/docs.test.ts` 通过。
- 范围蔓延：无。已核对 `git diff` 覆盖全部 `src/config/` 与双语 README，未触碰 spec 0002「不做的」五项边界。

## 实跑缺陷与安全前提

- 缺陷 1（`turn_end` 紧接 `agent_before_settle` 同 key 重复发 Map 请求）：
  - 复现：在 4 轮分支（2 个封存块）达 128K 水位线时，按真实宿主顺序执行 `await host.fire("turn_end", { turnIndex: 3 })` 后立刻执行 `await host.fire("agent_before_settle", { outcome: "completed" })`（`ask` 模拟 15ms 延迟）。
  - 实际输出：`Calls fired: [chunk-0, chunk-1, chunk-0, chunk-1, reduce]`，共 4 次 Map + 1 次 Reduce，其中 `usageRecords` 只记录了 commit 侧的 2 次（300 tokens），`turn_end` 侧额外重复烧掉 2 次相同块请求。
  - 根因：`src/extension/events.ts:22-34` 的 `schedulePrewarm` 为 fire-and-forget 且内部 `await planPrewarm(...)` 异步计算 SHA-256 指纹；`agent_before_settle` 的 `commit`（`src/extension/commit.ts:82-88`）在 `scope.warm.request(task)` 尚未登记 `slots` 前就完成 `resolveCachedChunks`，两边对相同封存块各自发起模型调用。

- 缺陷 2（`unconfigured` 与 `circuit_open` 在磁盘命中块缓存时绕过准入、违规落盘并静默切纯程序 Reduce）：
  - 复现 A（`unconfigured`）：配置 `phaseMode: "llm", models: []`，目录存在先前预热残留的 2 个 `chunk-*.summary.json`（无 `reduce-*.summary.json`），分别触发自动 `agent_before_settle` 与手动 `session_before_compact`（带 `customInstructions: "focus on auth"`）。
  - 实际输出 A：`autoReturnedDraft: true`、`manualReturnedCompaction: true`、`notifications: []`（零提醒）、写出 2 张 `turn-*.md` 冷页并静默用 `programmaticReduce` 提交了 `compaction` draft。
  - 复现 B（`circuit_open`）：`maxConsecutiveFailures: 1` 下先触发一次正式压缩失败使 `circuit` 进入 `circuit_open`，再在另一分支通过独立的 `warmSummarizer` 预热 2 个 `chunk-*.summary.json`（Reduce 失败未缓存），随后触发自动 `agent_before_settle`。
  - 实际输出 B：`returnedDraft: true`，在正式压缩 `circuit_open` 期间新写入 `turn-*.md`（2 张）与 `reduce-merged-*.summary.json`，并静默走 `programmaticReduce` 提交 draft。
  - 根因：`src/extension/commit.ts:90-94` 只在 `if (missing.length > 0)` 时调用 `scope.summarizer.admit("phase", manual)`，导致块全命中时跳过准入；随后的 `src/summary/engine.ts:113-126` 在 `models.length === 0` 或 `gate !== "allow"` 时仅将 `allowLlm` 置为 `false`，使 `reduceSummaries` 静默回退 `programmaticReduce` 并返回 `{ outcome: "ok" }`，违背 `docs/ARCHITECTURE.md` 不变量 7（先判后写、冷却/熔断零落盘）与不变量 9（`phaseMode: "llm"` 且 `models: []` 时只提醒不擅自切纯程序）。

- 缺陷 3（多行自定义 `archiveNotice` 无法被 `stripSummaryShell` 剥离，污染二次压缩 `previousSummary`）：
  - 复现：在合法 `config.json` 中设置多行 `guidance.archiveNotice: "Custom archive line 1.\nCustom archive line 2."`，对包含该通知、`## Facts` 与 `## Pages` 的首代摘要调用 `stripSummaryShell(summary1, multiNotice)`。
  - 实际输出：返回 `"Custom archive line 1.\nCustom archive line 2.\n\n## Facts\n- fact 1"`，两行自定义通知全部残留（`Leaked line 1?: true, Leaked line 2?: true`），随后作为 `Previous summary:` 送入二次压缩 Reduce。
  - 根因：`src/extension/text.ts:102-114` 把完整的多行 `archiveNotice` 整体放进 `notices` 集合，但循环按 `\n` 逐行比对 `notices.has(trimmed)`，多行文本永不命中。

- 缺陷 4（`partitionSealedChunks` 在 `phaseMinTokens > chunkMaxTokens` 时丢弃超过 `chunkMaxTokens` 的超大单轮）：
  - 复现：调用 `partitionSealedChunks([{ id: "e0", role: "user", tokens: 25_000, turnStart: true }, { id: "e1", role: "user", tokens: 1_000, turnStart: true }], 1, cfg)`，其中 `cfg.prewarm.phaseMinTokens = 30_000`、`cfg.summarizer.chunkMaxTokens = 20_000`（`src/config/groups.ts` 允许该配置）。
  - 实际输出：返回 `[]`，超过 `chunkMaxTokens` 的超大单轮 `e0` 被丢弃，未按 AC6 契约独立成块。
  - 根因：`src/compaction/chunk.ts:31-32` 在循环前做了 `if (totalTokens < minTokens) return []` 短路，使第 70 行 `tokens >= maxTokens` 的独立封块分支无法到达。

- 缺陷 5（缺失块补算在途被 `signal` 中止或失败时，提前落盘孤儿 `turn-*.md` 冷页）：
  - 复现：在 `session_before_compact`（`reason: "manual"`）补算缺失块进入 `ask()` 后触发 `event.signal.abort()`；另测混合提交 4 块中第 3 块抛出异常失败。
  - 实际输出：abort 路径返回 `undefined` 但磁盘已写出 2 张孤儿 `turn-*.md`（`turn-e0-*.md`、`turn-e6-*.md`）；失败路径未返回 draft 但磁盘已写出 4 张孤儿 `turn-*.md`。
  - 根因：`src/extension/commit.ts:98-103` 将 `archiveBranch` 放在 `computeMissingChunks`（第 106 行）和 `resolveReduce`（第 120 行）之前执行，与同文件第 49 行注释「仅并发补算缺失块并合流，最后落盘冷页与拼装边界 draft」相反。（注：`test/extension/draft.test.ts:403-404` 沿用了旧实现失败前已写盘的断言，调整顺序时需同步核对冷却期零落盘测试。）

- 安全前提（`readBranch` 与真实 pi 1.8.0 宿主分支投影一致性）：核心事实为 `readBranch` 对 `compaction` 切片、`firstKeptEntryId === compaction.id`、`system` 消息剔除、`context_edit` 生效窗口（`firstKeptEntryId` 之前的失效编辑不生效，活跃编辑的 `null` 删除与非空替换生效）、`custom_message`、`branch_summary` 与 plain `custom` 过滤必须与 `@earendil-works/pi-coding-agent` 1.8.0 `buildSessionProjection` 保持一致，否则二次压缩会漏归档活跃条目或把已删除条目重新装回摘要。实跑导入真实 `packages/pi-download-more-ram/node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.js` 的 `buildSessionProjection` 对比 14 条混合条目分支与 `firstKeptEntryId === compaction.id` 场景，两者的活跃非压缩条目 ID 序列均为 `["m2", "m4", "m5", "cm1", "bs1"]` 与 `["m7"]`，失效编辑未生效、活跃编辑生效、`previousSummary` 剥离干净，前提已实跑证明。

## 质量建议

- `src/cold-page/cache.ts:37,48` 与 `src/cold-page/index.ts:3,5` | `writeSummary` 与 `readSummary` 在全包 `src/` 中已无任何调用方（全部业务已迁移到 `writeSummaryCache` / `readSummaryCache`），仅被旧单测 `test/cold-page/store.test.ts` 调用 | `AGENTS.md`（YAGNI / 死导出清理）与 spec 0002 AC9
- `src/extension/resolve-reduce.ts:11,22-36` | `DIRECT_LIMITS` 与 `directRecord` 和 `src/summary/reduce.ts:33-53` 的 `canShortcut` 及 `REDUCE_LIMITS` 重复维护同一套直出捷径阈值（25/8/8），后续改上限易漂移 | Duplicated Code、`skill://rules-design`（SSOT）
- `src/extension/resolve-chunks.ts:109-138` 与 `src/summary/llm.ts:28-50` | 两处各自实现完全同构的有界并发 worker 循环与 `batch` 取消短路逻辑 | Duplicated Code（两处重复，若出现第 3 处应抽象）
- `src/extension/commit.ts:104` | `plan.edits` 过滤掉 `archive.byEntry` 中缺失的纯空白超大工具输出，避免了 `buildDraft` 抛错，但此时 `plan.hotZoneTokens` 仍按已卸载扣减计算，语义略不一致 | 状态隐患
