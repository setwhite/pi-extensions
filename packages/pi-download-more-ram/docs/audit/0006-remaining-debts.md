# 0006-remaining-debts 验收

结论：通过

基线实跑（本次独立执行，不采信先前 QA）：

- `pnpm check`：`Checked 55 files`；`ok: 43 files`；`tsc --noEmit` 无输出；`Test Files 8 passed (8)`、`Tests 134 passed (134)`；exit 0。
- `pnpm test:e2e`：`Test Files 1 passed (1)`、`Tests 1 passed (1)`；exit 0。
- 定向复跑 4 个测试文件（boundary / pages / prewarm / plan）：`Test Files 4 passed (4)`、`Tests 87 passed (87)`。

## 验收

### 失败路径

- 失败路径 1 通过：`pnpm vitest run test/boundary.test.ts -t "replaces an oversized hot-zone tool result"` 与 `-t "writes one page per oversized tool result"`（单页、多页两条都绿）。实现侧 `src/extension/offload.ts:58` 先 `await writePage`，`src/extension/offload.ts:70` 才 push `context_edit`；`src/extension/settle.ts:88` 直接返回 `written.edits`，不再查 replacements。定向探针（`.tmp/`，跑完已删）直连 `writeOffloadPages`：leaf 路径被普通文件占位时 `mkdir` 回 `EEXIST`，函数抛错且不返回 draft；`byId` 为空时抛 `missing source entry for offload: t1`。单页测试还断言指针路径 `existsSync` 为真且文件内容含 `y`×40。
- 失败路径 2 通过：`-t "does not cancel a successful commit when cleanup rmdir fails with"`，`ENOTEMPTY` 零提示、`EPERM` 提示 `pi-download-more-ram: page cleanup failed: rmdir: EPERM`，两例都仍返回 `compaction`。`src/prewarm/commit.ts` 只剩页与 index 写入，清理挪到 `src/extension/artifact.ts:38` 的独立 try，失败只走 `log(..., "warn", ...)`。
- 失败路径 3 通过：`-t "does not retry an unclassified provider error"` 断言 `kind=failed`、`stream.calls=1`、`delays=[]`；`retries 429 with exponential backoff then gives up` 仍为 4 次请求、退避 `[10,20,40]`。`src/prewarm/attempt.ts` 的 `retryable` 去掉了默认 true 的兜底。

### 重复

- 不做跨模块文本工具归并，通过：本 diff 无新增源文件；`src/config/load.ts:5` 改用 `src/config/reader.ts:113` 的 `isRecord`，`src/extension/index.ts:10` 改用 `src/extension/text.ts:1` 的 `messageOf`，都在模块内。跨模块仍保留各自一份（`src/prewarm/attempt.ts:110`），符合「不做」。`pnpm check:imports` 报 `ok: 43 files`，页、目录、配置没有互相依赖。
- 切点与页分组复用记账，通过：`-t "keeps parallel tool results in the same cold page as their calls"` 断言预热指令含 `p001  t1-4`；`-t "replaces an oversized hot-zone tool result"` 断言指针文本为 `When checking pnpm test, read \`…\``，即命令仍来自原始分支（`src/extension/project.ts:32` 的 `toolCommands(branch)`）。`src/extension/prewarm.ts:263` 的 `pageTurns` 改用 `cutPoints`；`cutPoints` 会过滤 `cut === entries.length`，再补末尾一段，与旧的手工 flush 等价。
- 预热与压缩共用热区候选，通过：`coldCutIndex`（`src/plan/index.ts:111`）与 `planCompaction`（`src/plan/index.ts:158`）都走 `hotZoneCandidates`（`src/plan/index.ts:119`）。`test/plan/plan.test.ts` 的 `cutPoints`、`planCompaction` 用例与 boundary 的切点回归全绿（87 tests）。

### 可观测性

- `log.level` 控制告警与调试，通过：`-t "skips on prewarm timeout and respects the"` 两例，`warn` 收到 `prewarm timed out; skipped compaction`，`silent` 收到空数组。网关在 `src/extension/status.ts:14`；配置错误（`src/extension/index.ts:84`）与写页失败（`src/extension/status.ts:29`）不走该网关。
- debug 只报条数，通过：`-t "reports a skipped projection source only at debug level"` 两例，`debug` 收到 `projection entries skipped for missing branch index: 1`（info），`warn` 收到空数组。消息只含计数，`src/extension/project.ts:13` 不拼条目内容。

### IO

- 不做页号扫描快路径，通过：`src/extension/offload.ts:37` 在 `plan.edits.length === 0` 时直接返回。定向探针用「`getSessionId` 一被调用就抛」的 ctx 复现：返回 `{"pages":[],"edits":[]}`，未触达 `pageTarget` 与 `nextPageNumber` 的磁盘扫描。
- `readPageListEntry` 单次读取，通过：`-t "reads the page file once per list entry"` 断言 `readFile` 调用恰为 `[[path, "utf8"]]`；`src/pages/file.ts:50` 一次读取同时切页头与正文。
- 不并发补读旧页清单，通过：理由与代码一致，`src/extension/prewarm.ts:297` 只在 `anchors` 或 `tools` 缺字段时回读磁盘。

### 对外表

- 移除 `readPageMeta`，通过：`rg readPageMeta src test` 只剩历史 docs；`test/pages/pages.test.ts` 的页号、范围、任务行断言改走 `readPageListEntry`（`toMatchObject`），`src/pages/types.ts` 把 `PageFileMeta` 合并成单一类型。
- 卸载指针按真实路径估算，通过：预热页路径出自 `pagePathFor`（`src/extension/prewarm.ts:217`），`src/extension/preflight.ts:51` 取 `artifact.pages.at(-1)?.path` 传给 `estimatePointerTokens`，估算与写入共用 `archivedLine`（`src/extension/offload.ts:20`、`src/extension/offload.ts:87`）。`-t "shrinks the hot zone when a pointer in the actual pages directory would exceed the watermark"` 通过；另用探针量化判别力：同一组条目下，旧固定样本路径估 17 token → `firstKept=e2`，真实长路径估 112 token → `firstKept=e5`，测试确实盯住新估算。

### 待拍板

- `227bbc1` 已在 `origin/main`：`git merge-base --is-ancestor 227bbc1 origin/main` → `ANCESTOR_OK`；`227bbc1 refactor(pi-download-more-ram): 清理重复并收紧读写契约`，`origin/main` 与 `origin/HEAD` 都包含它。
- 不做发布面，通过：`git diff HEAD --stat` 无 `package.json`、README、CHANGELOG；版本仍是 `0.0.0`。

### 范围

- 范围蔓延：无。改动逐文件对得上条目；`docs/modules/extension.md`、`docs/modules/prewarm.md` 只同步新契约（清理失败只告警、未判明错误不重试）。
- 「不在本 todo」四项均未触碰：`src/prewarm/controller.ts` 无改动，`recordUsage` 与 `compaction.usage` 未改，`details.ts` 仅删 `pointerTokens`，目录搬运与手动接管路径未改。
- `docs/todos/0007-prewarm-pending-files.md` 属并行规划产物，不在本次验收范围，未审。
- 本次验收未改源码、未改 todo；`- [~] 待验收` 保持原样。

## 实跑缺陷与安全前提

- 缺陷：无。对抗尝试均未复现：写页失败（EEXIST）、缺源条目、无卸载项、旧/新指针估算对比、`readFile` 调用次数、`warn/silent/debug` 三档日志、`ENOTEMPTY/EPERM` 两路清理失败。
- 安全前提：`context_edit` 返回前其目标页必须已落盘，否则 pi 应用编辑后会留下悬空指针。实跑 `-t "replaces an oversized hot-zone tool result with one pointer and writes its page"`：指针路径 `existsSync` 为真，`readFile` 读到 `y`×40。反向实跑探针：让 `mkdir` 回 `EEXIST` 后 `writeOffloadPages` 抛错，不产出任何 draft，调用方 `src/extension/settle.ts:73` 的 catch 取消本次压缩。

## 质量建议

- `src/extension/offload.ts:20` | 估算样本把 `{about}` 固定成 `tool output`，实际指针写命令首行；命令较长时低估（约 4 字符 1 token） | 依据 `estimateTokens` 与 `archivedLine`
- `src/extension/preflight.ts:51` | 样本取最后一页路径，可能是上一轮旧叶子或旧 `pages.dir` 的页；改 `pages.dir` 后估算会偏离本次写入目录 | 依据 `pageTarget` 与 `prewarm.ts:217`
- `src/extension/status.ts:34` | 卸载缺源/缺页计划也报 `failed to write a page`，与实际原因不符 | 语义
- `src/plan/index.ts:119` | `coldCutIndex` 复用 `hotZoneCandidates` 时多算一份 `suffix`，白跑 O(n) | 性能
- `src/extension/project.ts:13` | 每次 `projectBranch` 都可能推一条 debug 提示，一轮 `turn_end` + `before_settle` 会重复 | 噪声
- `docs/todos/0006-remaining-debts.md:13,24,26,36` | 4 条「不做」保留 `[ ]`，与 `[x]` 的语义容易混 | 建议显式标注「不做」
- `.tmp/`、`packages/pi-herdr-subagents-lite/.tmp/` | 未跟踪且未被忽略（`.gitignore` 只列 `tmp/`） | 提交前确认不要带上
