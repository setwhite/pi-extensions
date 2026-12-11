# 0008-compaction-commit-usage 验收

结论：通过

基线实跑（本次独立执行，不采信开发记录）：

- `pnpm check`（仓库根）：exit 0。`packages/pi-download-more-ram lint: Checked 56 files`、`check:imports: ok: 43 files`、`typecheck: Done`、`Test Files 8 passed (8)`、`Tests 138 passed (138)`。
- `pnpm --filter pi-download-more-ram test:e2e`：exit 0，`Test Files 2 passed (2)`、`Tests 4 passed (4)`；其中 [host.test.ts](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/test/e2e/host.test.ts) 3 项（verbose 复跑确认名称与耗时：470ms / 79ms / 115ms）。
- 独立宿主探针：`.tmp/audit-0008/ac18-ac19.mjs`（自写，见下「探针构成」，跑完已删）。跑在安装的 `@earendil-works/pi-coding-agent@1.8.0` 上，只用公开入口 `createAgentSession`、`session.prompt`、`session.compact`、`getSessionStats`、`SessionManager.getEntries`、`bindExtensions`；仅替换全局 `fetch`（外部模型调用）。`session_before_compact` 与 `agent_before_settle` 全部由真实宿主派发，未注入 `prepared`、未伪造宿主事件、未替换宿主内部协作者。

## 验收

- AC18 通过：`node .tmp/audit-0008/ac18-ac19.mjs`。watermark 700，3 轮 400 字提示后 `getContextUsage().tokens = 622`（低于水位线）；预热就绪由扩展自身 `ctx.ui.setStatus` 的置忙→清空观察到。`await session.compact()` 无异常；`getEntries()` 新增压缩条目恰 1 条，`fromHook=true`、`details.kind="pi-download-more-ram"`、`usage={input:10, output:5}`、`summary` 是扩展目录（`## Pages` + 页路径），不是模型摘要。`fetch` 调用数 4 → 4（3 次主回合 + 1 次预热），压缩期间零模型请求。
- AC19 通过（手动）：同一运行。压缩前 `getSessionStats().tokens = {input:0, output:0, total:0}`，压缩后 `{input:10, output:5, total:15}`，增量 10/5；`entry.type === "usage"` 新增 0 条，整个会话 `usage` 条目为空。
- AC19 通过（回合结束）：`node .tmp/audit-0008/ac18-ac19.mjs`，watermark 600。逐轮增量：第 1 轮 0/0、第 2 轮 0/0、第 3 轮 `input 10 / output 5`，同轮新增本扩展 `compaction` 1 条（`fromHook=true`、`usage 10/5`）；`usage` 条目 0 条，会话总计 `10/5/15`。主回合用量由 stub 返回 0，因此增量只可能来自 `compaction.usage`。
- 范围蔓延：无。diff 只覆盖 `src/extension` 的接管与记账、`test/boundary.test.ts` 的对应断言、`test/e2e/host.test.ts` 新增、`vitest.e2e.config.ts` 注释与三份文档。

## 实跑缺陷与安全前提

- 缺陷：无。对抗尝试均未打出缺陷，结果保留如下：
  - 连续两次手动压缩：第二次在宿主前置判定即抛 `Already compacted`，`newOurCompactions=0`，统计仍 10/5。
  - 回合结束压缩后立刻手动压缩：同上 `Already compacted`，统计仍 10/5。
  - 回合结束压缩 → 再发一轮（1600 字，足以让宿主允许手动压缩）→ 手动压缩：抛 `Compaction cancelled`，`newOurCompactions=0`，统计仍 10/5。原因是 settle 提交后 `state.controller?.abortAll()` 清掉就绪产物（[settle.ts:84](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/src/extension/settle.ts)），同一预热不会二次提交。
- 安全前提 1（已验证）：Pi 先看 `session_before_compact` 的 `cancel`，为 `true` 时不保存同一返回值里的 `compaction`。探针在真实宿主里只注册一个返回 `{cancel:true, compaction:{usage:7/3}}` 的扩展：`session.compact()` 抛 `Compaction cancelled`，`compaction` 条目 0 条。即旧返回形状必挂 AC18，删除 `cancel` 是必要的。
- 安全前提 2（已验证）：宿主分别累加 `compaction.usage` 与独立 `usage` 条目。探针扩展在 `session_before_compact` 里同时 `appendUsage(10/5)` 并返回 `compaction.usage(10/5)`：`getSessionStats()` 增量 `20/10/30`。即保留 `recordUsage` 会让 AC19 读到 30 而非 15，删除它是对的。
- 附带事实（多扩展共存时有用）：`session_before_compact` 取首个非 `undefined` 的扩展结果；探针注册在 `createWiring` 之后会被忽略（本次靠两次实跑复现）。因此上面的探针都单独注册，不带 `createWiring`。

## 探针构成（可复现）

`.tmp/audit-0008/ac18-ac19.mjs`，自写，未复用 `host.test.ts` 的断言：

- 临时 cwd + `config.json`（watermark 700/600、`hotZone.tokens=150`、`pages.dir` 指向临时目录、`prewarm.retries=0`）。
- `ModelRuntime.registerProvider` 注册 `openai-completions` 假模型，`DefaultResourceLoader` 的 `extensionFactories` 只装 `createWiring({ configPath })`；`fetch` stub 按请求体是否含 `Output groups only:` 区分预热与主回合，预热回 `10/5`，主回合回 `0/0`。
- 预热就绪不用定时器：记录 `bindExtensions` 传入的 `uiContext.setStatus` 序列，等「置忙后清空」。
- 四段探针：AC18/AC19 主场景、cancel+compaction 同返回、`appendUsage` 与 `compaction.usage` 双写。全部只读宿主公开状态（`getEntries`、`getSessionStats`、`getContextUsage`）。

## 质量建议

- [docs/specs/0001-demand-paging-compaction.md:23](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/docs/specs/0001-demand-paging-compaction.md) | 「一律 `cancel`」与新增的 109 行「返回 `compaction`，不同时返回 `cancel: true`」字面冲突 | skill://rules-project-docs：同一契约两处口径应一致
- [src/extension/compact.ts:45](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/src/extension/compact.ts) | 准入 `cancel`、信号中断、提交失败三种情况都返回 `{cancel:true}`，宿主对用户统一抛 `Compaction cancelled`；写盘失败与「没到线放行」不可区分（改动前即如此） | skill://rules-design：错误语义应可分辨
