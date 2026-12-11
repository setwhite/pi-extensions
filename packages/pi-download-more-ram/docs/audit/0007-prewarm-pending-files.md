# 0007-prewarm-pending-files 验收

结论：通过

## 基线实跑

本次独立执行，不采信开发验证：

- `pnpm --filter pi-download-more-ram check`：`ok: 43 files`，`tsc --noEmit` 无输出，`Test Files 8 passed (8)`、`Tests 139 passed (139)`，exit 0。
- `pnpm --filter pi-download-more-ram test:e2e`：`Test Files 1 passed (1)`、`Tests 1 passed (1)`，exit 0。
- 全仓 `pnpm check`：lint 阶段全绿（本包 55 files），流程走到 test 说明 typecheck 通过；test 阶段 `ERR_PNPM_RECURSIVE_FAIL`，2 个包失败，其中 `pi-herdr-subagents-lite` 报 `Tests 2 failed | 245 passed (247)`。按包单独复跑 `pi-download-more-ram`、`pi-herdr-subagents-lite`（247/247）、`pi-browser-use-lite`（444/444）、`agy2pi`（49/49）全绿。第二个失败包名未采集到（抓全量日志时被中断）；这些包的工作区都有本轮之外的未提交改动，判为并行负载下的偶发，未修。
- 独立探针 `.tmp/audit-0007/repro.ts`（跑完已删）：44 项断言，44 过 0 失败。用真实 `createWiring` + `SessionManager` 事件边界（`turn_end`、`agent_before_settle`、`session_before_compact`）、fake stream、真实临时目录；水位线 1000、热区 300、宿主上报用量 1500、每条消息 400 字符。

## 验收

### 原路径与搬运完整性（AC7）

机制：计划时就给每个页记下自己的落盘目标——`src/extension/prewarm.ts:221` `planned.push({ page: plan, target, entry })`；提交时按页自己的目标写 `src/prewarm/commit.ts:10` `await writePage(planned.page, planned.target)`；`details.pages` 把继承页与本次页拼起来 `src/extension/prewarm.ts:257` `pages: [...(base?.commit?.pages ?? []), ...planned]`。

- 提交前无落盘：两次预热后 `pages.dir` 不存在（`files=[]`）。
- 两次预热只请求两次：`stream.calls=2`。
- 一致：`details.pages` 为 `[[1,1,4],[2,5,6]]`；摘要里的两个路径与 `details.pages` 完全相同；两文件 `existsSync` 为真，长度 1740 / 907。
- 含各自原文：p001 含 `## t1  user` + `u`×400，p002 含 `## t5  user` + `u`×400。
- 原路径：p001 落在第一次预热的叶子 `…/<session>/4b349a8e/`，p002 落在第二次的 `…/<session>/fc4c9efd/`。两个目录不同，说明不是统一写到提交时的叶子。
- 提交后不重写旧页：第二次提交前记 p002 的 `mtimeMs=1796961054870.7498`，第二次提交后不变；第二次 `details.pages` 为 `[p001, p002, p003]`，继承的 p001 还在。
- 已清理页不重生：直接 `rm` p001，再追加两条消息预热并提交，第二次照常提交，`existsSync(p001)=false`。另用保留期复现：`retentionDays: 7`、把 p001 的 mtime 回拨 8 天，第二次提交的清理删掉 p001；若代码重写该页会刷新 mtime 从而留下，实际没有留下。

### index 搬运行（AC9）

机制：`src/prewarm/assemble.ts:57` `const previousIndex = previous.pendingIndex?.content ?? (previous.indexRef === undefined ? undefined : await readTextFile(previous.indexRef))`；`:85` 用 `joinLines([previousIndex ?? "", renderGroupLines(moved, prompts)])` 拼新内容；新号来自 `:68` `nextIndexNumber(job.target, [previousNumber])`；`:62` 读不到旧内容就不搬。

- AC9a（第二份沿用未落盘指针）：两次预热后磁盘为空；提交后 `details.indexRef` 是第一次预热叶子下的 `index-001.md`，可读，搬运行只有 `- First topic`，摘要引用它，整目录只有一个 index 文件。指针能读到说明第一份产物的待写文件被继承（`src/prewarm/assemble.ts:47-53` 的 `inheritedDirectory` 带 `file: previous.pendingIndex`），落盘位置也留在旧叶子（`src/prewarm/commit.ts:14` `writeIndexFile(index.target, …)`）。
- AC9b（再次搬运）：`index.budgetTokens: 20` 时第二次提交写 `index-002.md`，搬运行 `- First topic|- Second topic`，旧指针行 `First page`、`Second page` 都在，磁盘无 `index-001.md`，摘要不含 `index-001.md`。
- 对抗（继承一次后再搬）：预算 400、第一组 32 行指针、第二组普通、第三组 32 行指针。结果写 `index-002.md`，行 `- First topic|- Second topic|- Third topic`，`index-001.md` 从未落盘。
- 对抗（三份产物连续搬运）：行 `- First topic|- Second topic|- Third topic`，只落 `index-003.md`，`index-001/002` 都没有。

### 提交边界与作废（AC13）

- Esc 在提交开始前（ctx 注入已 abort 的 signal，第二次产物已就绪）：`agent_before_settle` 返回 `[undefined]`；`pages.dir` 不存在，无页无 index；`<session>/.next-page` 不存在；用量记录 0 条；分支 8 条 id 完全不变。
- 等待中 Esc：`prewarm.waitMs: 5000` 加挂起的 stream，Esc 后返回 `[undefined]`，磁盘空；随后三次 `session_before_compact` 的 `cancel` 为 `[true,true,null]`，跳过一次计数后复位。
- 提交后作废：第一次提交成功后立刻再发 `agent_before_settle`，返回 `[undefined]`（就绪产物已被 `src/extension/settle.ts:87` `state.controller?.abortAll()` 清掉），不再产出 draft。

### 时序前提（对抗复现）

- 草稿立即生效：宿主对 `agent_before_settle` 的 `entries` 直接 `appendCompaction`，不发 `session_compact`（`node_modules/.pnpm/@earendil-works+pi-coding-a_*/node_modules/@earendil-works/pi-coding-agent/dist/core/agent-session.js:3137-3149`）。探针按此顺序复现：把返回的 compaction 原样 `appendCompaction`、不触发 `session_compact`、删掉 p001、追加 4 条消息，再 `turn_end` + `agent_before_settle`；第二次照常提交，继承 `[p001,p002]`，不重建 p001。若 007 靠 `session_compact` 作废就绪产物，这里会拿到空草稿；实际没有。
- 阈值压缩路径确实发 `session_compact`（同文件 :2729 附近），`src/extension/compact.ts` 那条路不在 007 改动内。

## 实跑缺陷与安全前提

- 缺陷：无。对抗尝试均未复现：连提两次、删已提交页、保留期清理、继承后再搬、三连搬、Esc 前/等待中/提交后、草稿追加后不触发 `session_compact`。
- 安全前提 unproven（非 007 引入）：AC13 的「提交前 Esc」只能通过 `ctx.signal` 观测，真实宿主在该事件没有 signal。实跑 `.tmp/audit-0007/probe-signal.ts`（已删）：同一个 Agent 实例在 `agent_end` 订阅里 signal 有值，`await prompt()` 返回后为 `undefined`。`ctx.signal` 即 `agent.signal`（`agent-session.js:2958`，取值来自 `activeRun`）。因此该守卫只在测试注入 signal 时生效；量产路径的零副作用靠宿主「提交前 Esc 直接结束窗口、跳过 `agent_before_settle`」（`docs/extensions.md:336`，`agent-session.js:1543` 的 `_agentRunAbortRequested` 判断）。`git show HEAD:packages/pi-download-more-ram/src/extension/settle.ts` 第 61 行已有同款检查，007 未改这条通道，故不据此判不通过；但 AC13 提交前 Esc 的结论只在注入 signal 的前提下成立。

## 质量建议

- `src/extension/settle.ts:58` | `ctx.signal` 在真实宿主的该事件恒为 undefined，守卫只在测试里生效，易被误读成量产保护 | 依据上述 probe 与 `agent-session.js:2958`
- `src/prewarm/assemble.ts:62` | 读不到旧 index 时静默放弃搬运，目录会持续超预算且每轮重试一次读 | 加一条 warn 日志
- `docs/todos/0007-prewarm-pending-files.md` 开发验证 | 写「全仓 check 停在 lint，3 个包失败」；本轮实跑 lint 全绿、失败在 test 阶段且按包复跑全绿 | 改成实际状态
- `test/boundary.test.ts:1078,1092,1232,1268,1313` | 5 条新用例与 139 项总数对得上；Esc 用例依赖注入 signal，未标注该前提 | 用例内注明 signal 为模拟通道
