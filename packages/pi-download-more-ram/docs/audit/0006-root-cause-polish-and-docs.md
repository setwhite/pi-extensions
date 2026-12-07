# 验收报告 0006 根因修复与文档收口（第二轮复审）

结论：通过

上轮 3 条实跑缺陷逐条复测全部关闭，含后续 `queues` 清理修补。本轮新增实跑只撞出 1 次与本包无关的跨包抖动（`pi-browser-use-lite`，串行重跑两次皆绿），不计缺陷。13 条 AC 与四段回归命令全部实跑通过。

## 验收

口径：伪宿主自建（`.tmp/audit-0006-r2/harness.ts`，不复用仓库 `test/extension/fake-host.ts`），AC 命令在仓库根实跑，包内单文件收窄用 `pnpm --filter pi-download-more-ram exec vitest run <file>`。

- AC1 通过：`... exec vitest run test/config/config.test.ts` → 1 文件 22 测试。
- AC2 通过：`... exec vitest run test/docs.test.ts` → 1 文件 4 测试；`pnpm --filter pi-download-more-ram check:imports` → `ok: 53 files`。
- AC3 通过：`... exec vitest run test/cold-page/store.test.ts` → 1 文件 13 测试（新增 1 条并发写者用例）。
- AC4 通过：`... exec vitest run test/cold-page/prune.test.ts` → 1 文件 5 测试。
- AC5 通过：`... exec vitest run test/summary/prompt.test.ts` → 1 文件 19 测试；码点截断另有 `test/summary/record.test.ts` 的 `cleanTopic` 三例（79a+emoji、80a+emoji、超长 ASCII）。
- AC6 通过：`... exec vitest run test/summary/health.test.ts` → 1 文件 17 测试。
- AC7 通过：`... exec vitest run test/summary/merge.test.ts` → 1 文件 8 测试。
- AC8 通过：`... exec vitest run test/compaction/plan.test.ts` → 1 文件 18 测试（新增 manual 不看水位线 1 条）。
- AC9 通过：`... exec vitest run test/compaction/offload.test.ts` → 1 文件 9 测试。
- AC10 通过：`... exec vitest run test/compaction/prewarm.test.ts` → 1 文件 20 测试。
- AC11 通过：`... exec vitest run test/extension/draft.test.ts` → 1 文件 7 测试。
- AC12 通过：`... exec vitest run test/extension/tree.test.ts` → 1 文件 6 测试。
- AC13 通过：`... exec vitest run test/extension/commands.test.ts` → 1 文件 8 测试（新增 manual 越线无计划 1 条）；`pnpm --filter pi-download-more-ram test:e2e` → 1 文件 1 测试。上轮缺陷 1 的 manual 输入本轮由同一 AC 判据直接覆盖，见下节复测。

回归四段（逐条实跑）：

- `pnpm --filter pi-download-more-ram check` → 退出码 0：biome `Checked 85 files`、`ok: 53 files`、`tsc --noEmit` 无输出、25 文件 244 测试全绿。
- `pnpm --filter pi-download-more-ram test:e2e` → 退出码 0：1 文件 1 测试。
- 根 `pnpm check` → 串行连跑两次退出码 0，日志里本包 `lint`、`check:imports`、`typecheck`、`test` 四段都是 `Done`，零 `Failed` / `ERR_PNPM`。
  - 抖动记录（已丢弃）：我第一次把根 `pnpm check` 与 `test:e2e` 并发跑，`pnpm recursive run` 在 `packages/pi-browser-use-lite test` 红一次。该包单独跑 36 文件 415 测试全绿，随后根 `pnpm check` 串行两次退出码 0。归属是我自己并发压测，与本包改动无关，不记缺陷。
- 临时目录：`test/cold-page` 与 `test/config` 6 文件 60 测试跑前跑后，`%TEMP%` 下 `pi-download-more-ram-*` 条数都是 3033，零新增。

范围控制（实跑）：

- 根 `scripts/check-imports.mjs` 未动：`git status --porcelain -- scripts/` 与 `git diff --stat -- scripts/` 都是空。
- 白名单未放宽：本包 `scripts/import-graph.mjs` 的唯一改动是一条注释，`edges` 与 `singleImport` 两张表与 HEAD 逐字相同；`test/boundary.test.ts` 的 `ALLOWED_IMPORTS` 没加项，只把时钟/环境守卫扩到 4 个非壳模块（todo 明列）。
- 行数：`src/` 最长 `src/summary/engine.ts` 138 行，其余全部 ≤150；`test/boundary.test.ts` 的 `LINE_BUDGET = 150` 守卫实跑无违规。
- 无范围蔓延：`git status --porcelain` 里除 `packages/pi-download-more-ram/` 与 `.tmp/` 外没有任何改动；包内改动集与 todo 的交付物清单逐项对应，新文件 `src/compaction/task.ts`、`test/summary/record.test.ts`、`test/extension/branch.test.ts` 都在清单覆盖的行为面内。
- 维持现状的 3 项都在：`src/extension/before-settle.ts` 仍是先 `appendUsage` 再 `return { entries }`；预热失败后本会话不重试；`src/compaction/offload.ts` 的 `NOTE_TOKENS = 64` 未变且该文件不在改动集。

## 实跑缺陷与安全前提

缺陷：无。上轮 3 条逐条复测关闭。

- 缺陷 1（manual `/compact` 越线无计划仍 `{ cancel: true }`）已关闭。`src/extension/before-compact.ts:39` 只在自动触发且未达线时拦；`src/extension/before-compact.ts:43` 对 auto/manual 统一「无切点返回 `undefined`」，`manual` 语义下沉到 `PlanInput`（`src/compaction/cut.ts:56`）。
  - 复测 S1：分支 `user(100)` + `tool(180000)`，`usage 180000/200000`，`reason: "manual"` → handler 结果 `undefined`，模型请求 0、通知 0、`ctx.compact` 0 次。
  - 复测 S2：两条 180K 工具输出全落热区 → 同样 `undefined`。
  - 复测 S8：走 `ctx.compact({ customInstructions })` 命令路径（pi 内部同一条 manual 事件）→ `compactionResults` 为 `undefined`。
  - 复测 S3：同分支 `reason: "threshold"` → `undefined`；
  - 复测 S5：`usage 90000/200000`、`reason: "threshold"` → `{ cancel: true }`，未达线仍拦下。
  - 复测 S4/S7：`usage 90000/200000`、`hotZone { minTokens: 500, minTurns: 2 }`、`reason: "manual"` → 返回 `compaction`，`firstKeptEntryId: "e12"`，模型 1 次请求里含 focus 文本（`focusInPrompt: true`），命令路径 `tokensBefore` 透传 90000。
  - 复测 S6：`usage 50000`（低于水位）且单条 180K 输出 → `undefined`。
  - 复测 D：宿主不报用量（`getContextUsage()` 返回 `undefined`）时 manual 仍出计划、auto 仍 `cancel`。
  - 复测 B：配置坏时 manual `undefined`、auto `{ cancel: true }`。
- 缺陷 2（`writeReplacing` 并发同目标 rename 抛 `EPERM`）已关闭。`src/cold-page/store.ts:19` 同路径进程内串行（`src/cold-page/store.ts:27` 自身比较清 Map），`src/cold-page/store.ts:34` 对 `EPERM` / `EACCES` / `EBUSY` 退避重试，`src/cold-page/store.ts:10` 最多 5 次尝试。
  - 对照组（复刻改动前写法，无排队无重试）：20 轮里 **12 轮**抛 `EPERM`（`{"roundsWithError":12,"codes":{"EPERM":12}}`）。证明这套环境本身能撞出原始 bug，下面 0 失败不是环境太宽松。
  - 实测 20 轮 × 2 并发写者写同一 `.summary.json`：`{"roundsWithError":0,"codes":{},"tmpResidue":[],"validJson":true}`，读回 `{"notice":"b19","round":19}`，原件内容不变。
  - 实测 50 个并发写者同一条路径：`{"fulfilled":50}`，最终 `index: 49`，`.tmp` 残留 0，读回合法 JSON。
  - 实测 8 进程 × 30 次并发写同一目标（跨进程，只能靠 `renameWithRetry`）：`{"children":8,"failedChildren":0,"tmpResidue":[],"validJson":true}`。
  - 队列不被拒绝毒死：目录缺失先拿 1 次 `ENOENT`，补齐目录后再写成功，内容 `b`，无残留；同时挂 `unhandledRejection` 监听，零事件。
  - 原件不可变：同内容二次 `writePage` 后 `mtimeNs` 逐位相同；先把 `.md` 写成 `SENTINEL` 再 `writePage`，内容仍是 `SENTINEL` 且 `mtimeNs` 不变（`link` 的 `EEXIST` 真的跳过覆盖）；3 次并发 `writePage` 只落 1 份文件。
  - 原子性：20 个并发写者 + 200 次并发 `readSummary` → `{"reads":200,"parseFailures":0,"misses":0}`，读方从没看到半份 JSON。
- 缺陷 3（`cleanTopic` 的 `slice(0, 80)` 切开代理对）已关闭。`src/summary/record.ts:45` 改按码点截断。
  - `cleanTopic("a"*79 + "😀")` → 81 个 UTF-16 码元、80 码点、`isWellFormed() true`（旧实现会留孤立高位代理）。
  - `cleanTopic("a"*80 + "😀")` → 80 码点、well-formed。
  - `"😀"×100` → 80 码点 well-formed；ZWJ 家庭 `"👨‍👩‍👧"×30` → 80 码点 well-formed；空白折叠 `"  Run\n\n  the migration   twice  "` → `"Run the migration twice"`。
  - 落盘回读：`modelRecord` 生成的指针写进 `.summary.json` 再读回，指针不含 `U+FFFD`、`isWellFormed() true`、topic 恰 80 码点。
- 未复现的风险（已丢弃）：队列拒绝后卡死、并发写丢写、并发读半份、路径逃出 `pages/`、熔断期自动请求、预热产物跨分支命中、系统提示词字节变化、`details.pages` 重复。逐条实跑都拦住了。

安全前提（第三方协议边界）：`session_before_compact` 返回 `undefined` 等于「不接管」，pi 才走原生压缩。实跑两处来源加三类行为：

- `dist/core/extensions/runner.js:835-841`：`if (this.isSessionBeforeEvent(event) && handlerResult) { result = handlerResult; if (result.cancel) return result; }` —— handler 返回 `undefined` 时 `result` 保持未定义。
- `dist/core/agent-session.js:2688-2706`：`cancel` 即 `throw new Error("Compaction cancelled")`；无 `compaction` 字段时落到 `_runDefaultCompaction`。manual 侧同形，见 `2398-2406`。
- 行为侧：S1/S2/S3/S6/S8 返回 `undefined` 时零模型请求、零通知；S5 未达线返回 `{ cancel: true }`；缺陷 2 的原子性前提由 200 次并发读 0 半份背书。

## 质量建议

- `docs/specs/0001-pi-download-more-ram.md:73` | 写「退避重试最多 5 次」，`src/cold-page/store.ts:10` 的 `RENAME_ATTEMPTS = 5` 是总尝试 5 次（首发 1 + 重试 4），差一次 | 文档与代码逐字对账
- `src/summary/programmatic.ts:36` | `clip` 仍按 UTF-16 码元截断；实测 `programmaticSummary` 的指针出现孤立代理 `\ud83d`（`isWellFormed() false`），与刚修好的 `cleanTopic` 同因 | 同因未同修，Rule of Three 之外的同源问题
- `src/extension/before-compact.ts:53`、`:66` | manual 在 aborted / notice / stale 分支仍回 `{ cancel: true }`，pi 侧即抛「Compaction cancelled」；实测「manual + 后端失败」是 1 条 `summary failed` 通知后紧跟一次硬取消 | 取消语义与「跳过本次压缩」的用户可见性
- `src/extension/before-compact.ts:43` | `planCompaction` 与 `commit()` 内部各算一次计划，同一条规则写两处 | Duplicated logic，切点策略一改就要同步两处
- `src/compaction/cut.ts:72` | manual 时 `historyTokens` 是把用量抬到水位线后的估算值，不是真实总量；当前无消费方（`draft.ts` 不读），一旦被读就是假数 | 隐式契约，建议注释点明或改名
- `src/cold-page/store.ts:19` | `serialize` 的 Map 只在每个写者自己的 tail 上删项，路径量大时短时持有 N 条；本轮 50 并发同路径与 8 进程压测未复现泄漏 | 并发状态的可观察性
- `src/config/fields.ts:81` | `optionalText` 只判 `trim()` 是否为空，不 trim 存值；实测 `"  high  "` 原样落进 `summarizer.reasoning` | 与 `modelsOf` 的「不许首尾空格」口径不一致
- `src/extension/model.ts:70` | `addUsage` 手写六个 token 字段与五个 cost 字段逐个相加，`ModelUsage` 加字段时静默漏 | Duplicated Code / Shotgun Surgery 风险
- `test/boundary.test.ts:16` | 守卫拦 `Date.now` / `new Date(` / `homedir` / `process.env`，未含 `performance.now`、`Date.parse` | 守卫覆盖面
- `test/summary/record.test.ts:91` | 用正则判孤立代理，绕开 `String#isWellFormed`（注释说明 tsconfig lib 未含 ES2024），实测 Node 26 原生可用 | 守卫可以更直接
