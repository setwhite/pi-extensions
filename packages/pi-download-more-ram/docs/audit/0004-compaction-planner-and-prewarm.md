# 验收报告 0004 压缩规划与预热协调器

结论：通过

## 验收

- AC8 通过：`pnpm --filter pi-download-more-ram test -- test/compaction/plan.test.ts` → 退出码 0，但 `--` 仍不收窄范围，实际跑全套 18 文件 160 测试；隔离跑 `pnpm --filter pi-download-more-ram exec vitest run test/compaction/plan.test.ts` → 1 文件 17 测试全绿。
  - 水位线：200000 → 128000；100000 → 83616；16384 → 0；1000 → 0。
  - 切点：13 万 → `firstKeptEntryId: "e18"`、`candidates` 18 条、`hotZone` 8 条、`hotZoneTokens: 40000`；10 万 → `undefined`。
  - `usageTokens`：`null` 走条目求和 130000；`0` 不被当 null，低于水位线返回 `undefined`。
  - 空候选（上轮缺陷 1）：60000 窗口 4 轮 44000 → `undefined`；200000 窗口、条目合计 44000、宿主用量 130000 → `undefined`；换成 5 轮、宿主用量 200000 时最旧一轮可归档，出计划且 `candidates` 非空。
  - 400 例随机历史（随机窗口、用量、`minTokens`/`minTurns`/`maxTokens`/`toolOutputOffloadTokens`）：250 出计划、150 `undefined`、其中 97 例带替换、45 例越顶但热区只剩 1 条、0 例空热区；13ms，零违规。校验项：`candidates` 非空、`candidates + hotZone` 与条目逐位相等、`firstKeptEntryId === hotZone[0].id`、`edits` 唯一且全在热区、`hotZoneTokens` 与重算相等、越顶必然只剩 1 条、`watermark` 与 `historyTokens` 与外部重算相等。
- AC9 通过：`pnpm --filter pi-download-more-ram test -- test/compaction/offload.test.ts` → 退出码 0（同样跑全套）；隔离跑 → 1 文件 9 测试全绿。
  - 双预算取更宽松：13 轮 10000 → 轮次线 `e18`/40000；`minTokens: 60000`、`minTurns: 2` → token 线 `e14`/60000。
  - 先替换后缩轮：8 轮 9000 加一条 65000 工具输出 → 热区越顶，替换 `e17`（65000 → 64）后落到 64000 以内，切点 `e16`，替换留在热区；同一条只出现一次。
  - 无工具输出时整轮缩一次：8 轮 18000 → `e10`/54000，热区非空。
  - 缩轮剔除替换：工具输出落在被缩掉的最旧一轮 → `edits` 归空，切点 `e13`，`hotZoneTokens: 50000`。
  - 零 `turnStart`（上轮缺陷 4）：14 条各 10000 → 替换 6 条工具输出后逐条收缩 2 条，落 `60384`，不再越 64000；单轮 140000（user 100000 + assistant 40000）→ 缩 1 条留 40000。
  - 硬顶下限：最后一轮只有一条 200000 token 的助手条目 → 计划仍带 `hotZoneTokens: 200000`（`plan.ts:48-52` 与 ADR 0004 写明「缩轮有下限，不允许把热区压到空」），判为设计内。
  - AC 口径：AC9 字面输入「一条 60000 token 的工具输出加 3 个短回合」合计 60650，先被水位线挡下；补 8 轮 9000 越线后热区 60650 又低于 `maxTokens: 64000`，`edits` 仍为空。`test/compaction/offload.test.ts:15-24` 把工具输出改成 65000 才触发替换。AC 的两处输入需补：前置 8 轮历史、工具输出 65000（上轮已提，spec 未改）。
- AC10 通过：`pnpm --filter pi-download-more-ram test -- test/compaction/prewarm.test.ts` → 退出码 0（同样跑全套）；隔离跑 → 1 文件 13 测试全绿。
  - 同 key 连发 3 次 → `started,reused,reused`，请求 1 次；`maxConcurrency: 2` 发 5 个 key → 峰值 2，顺序 `a,b,c,d,e`，全部 `ready`。
  - `prewarm.enabled: false`、15999 token 的 phase、7999 token 的 tool → 全 `skipped`，零请求；16000 token → `started`。
  - abort 落在 `summarize` 在途：在途 `AbortSignal.aborted` 全 true，排队 key 直接 `failed`，写盘 0 次，abort 后新任务 `skipped`。
  - abort 落在 `readCache` 在途（命中与未命中各一例）：状态停 `failed`、`record()` 为空、`summarize` 0 次、写盘 0 次。
  - abort 落在 `writeCache` 在途：状态停 `failed`、`record()` 为空；已派发的那次写盘仍落地，见「残余边界」。
  - 注入依赖抛错（`readCache`/`writeCache`/`summarize` 各一例）→ 全 `failed`、`record()` 为空、零 unhandledRejection。
  - 真接线：`createSummarizer` + `readSummary`/`writeSummary` + `createPrewarm` 往返一次，`parseStoredRecord` 读回的记录与 `record()` 相等，零 cast。
- 附跑（todo 交付物，无独立 AC）：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/draft.test.ts` → 8 测试全绿；`buildDraft` 只产 `contextEdits`/`details`/`firstKeptEntryId`/`summary`，缺冷页时抛错，`gitStatus` 受 `guidance.includeGitStatus` 控制。
- 全闸：`pnpm --filter pi-download-more-ram check` → 退出码 0，`Checked 56 files`、`ok: 34 files`、`tsc --noEmit` 无输出、18 文件 160 测试全绿。`exec vitest run test/boundary.test.ts` → 7/7；`src/compaction/*.ts` 行数 21、25、53、75、80、97、149，均低于 150。
- 范围蔓延：无。`git status --porcelain -uall` 里与本任务相关的新增只有 `src/compaction/`（7 文件）、`test/compaction/`（5 文件）与上轮报告文件，加上 `src/cold-page/cache.ts`（1 行签名 + 注释）、`src/summary/index.ts`（+1 导出）、`src/summary/record.ts`（+19 行 `parseStoredRecord`）与 `docs/todos/0004` 的状态位和交付物清单。前三个源文件正是缺陷 3 的最小接口改动，未碰 `src/config/`、`src/cold-page/page.ts`、`docs/specs/`、`docs/adr/`、README、脚本与配置。没有 V2 的分段链、二层合并、读冷页工具。

## 实跑缺陷与安全前提

- 缺陷：无。上轮 4 条逐条对抗复测全部关闭。
  - 缺陷 1（空摘要候选计划）：`.tmp/audit-0004-r2/probe-planner.ts` 复现原两条输入，现均 `undefined`；`cut.ts:61` 新增 `start === 0` 早退；400 例随机无空候选计划。
  - 缺陷 2（`abortAll()` 后复活）：`probe-prewarm.ts` C1–C6 覆盖 `readCache` 命中/未命中、`summarize` 返回记录/返回 `undefined`/抛错、`writeCache` 在途，状态全停 `failed`、`record()` 全 `undefined`，无一次 `failed → ready`；`settle()` 只在 `pending` 上落 `ready`（`prewarm.ts:58-61`）。
  - 缺陷 3（`SummaryRecord` 接不上）：严格 tsc 零 cast 接线通过——`tsc --ignoreConfig --noEmit --strict … ../../.tmp/audit-0004-r2/type-wiring.ts` → 退出码 0；同一 `SummaryRecord` 赋给 `Record<string, unknown>` 仍报原 `TS2322`（`type-negative.ts`），证明修复来自 `writeSummary` 参数放宽，不是绕开类型。
  - 缺陷 4（零 `turnStart` 硬顶失效）：14 条 140000 → `dropped 2`、`60384`、替换 6 条，不再越顶；有锚点/无锚点两条路都保留最后一条，只走一趟。
- 残余边界（AC 未要求的撤回能力，不影响结论）：`readCache`/`writeCache` 注入签名不带 `signal`（`prewarm.ts:36-39`）。实跑 `probe-prewarm.ts` C4：`writeCache` 已派发后 `abortAll()` → 状态停 `failed`、`record()` 为空，但这次写盘仍落地（`writes=1, writeDone=1`）。派发前 abort 一律零写盘（C1–C3、C5）。AC10「不再写缓存」在「协调器不再发起新写入」这一层成立；写到一半无法撤回。
- 安全前提（生命周期时序）：`abortAll()` 之后协调器不再派发 `summarize`/`writeCache`，状态单向停在 `failed`，`record()` 不返回；实跑 C1–C6 全成立。配套事实：冷页写入按内容指纹幂等且 `link` EEXIST 即跳过（`test/cold-page/store.test.ts` 全绿），写盘落地也不会串到别的会话。
- 安全前提（磁盘容错）：`parseStoredRecord` 对 19 种畸形输入（`null`、数字、字符串、数组、空对象、五个字段逐个缺失、逐字段错误类型）全部返回 `undefined`；额外字段被丢弃，返回对象只有 5 个键；`__proto__` 不污染原型；冷页 `readSummary` 对坏 JSON/非对象 JSON 返回 `undefined` 不抛错。实跑 `probe-record.ts` 全通过。

## 质量建议

- `src/compaction/prewarm.ts:36-39` | `readCache`/`writeCache` 不接 `signal`，abort 只能事后判 | 若要让「abort 后不写盘」覆盖到派发后窗口，需给 dep 加 `signal`，或由壳 `abortAll()` 后 `await pending()` 再放行
- `src/compaction/prewarm.ts:59` | `settle` 只挡 `ready`，`failed` 可覆盖 `ready`；当前每 key 只有一条任务，不可达 | `settle` 的自述是「单向迁移」，建议把允许的迁移写成表，或在 `pending` 之外一律拒绝终态
- `src/compaction/prewarm.ts:127` | `failed` key 永久 `reused`，本会话不再重试（上轮已提） | spec「部分预热失败：只丢弃失败 key」与状态机「不回到 pending」的边界仍未定死
- `src/compaction/prewarm.ts:124-131` | 磁盘缓存命中仍返回 `started`（上轮已提） | `PrewarmStart` 仍无法区分「发请求」与「读缓存」，壳只能用 `state()` 兜
- `src/cold-page/cache.ts:12` | 写入参数从 `Record<string, unknown>` 放宽到 `object`，数组与函数也能编译 | 修 `TS2322` 的最小口子；建议命名 `StoredRecord` 并把「必须是 JSON 对象」写进注释或运行时守卫
- `src/cold-page/cache.ts:16`、`src/summary/record.ts:20` | parse 变严后，旧 schema 或损坏的同指纹缓存永远写不进去（`writeOnce` 撞 EEXIST 跳过），该 key 每次会话重算 | 实跑：磁盘留 `{oops`，重算后文件仍是 `{oops`；建议 parse 失败时删缓存文件，或让缓存路径带 schema 版本
- `src/compaction/cut.ts:61` | 整段历史落热区时返回 `undefined`，单条超大工具输出因此永远走不到 `context_edit`（`settleHotZone` 会把 200000 工具条目替成 64，但计划层先早退） | 缺陷 1 修复的必然结果；todo 0005 接线时「已越线但无计划」必须回退 pi 自身压缩，否则超窗无兜底
- `src/compaction/offload.ts:5` | `NOTE_TOKENS = 64` 仍是拍死估算，与 `draft.ts` 拼出的实际文本无关（上轮已提） | 硬顶核算与替换文本脱钩
- `src/compaction/draft.ts:37` | `note ?? default` 不挡空字符串（上轮已提） | 空 note 产出以换行开头、丢掉第一行说明的替换文本
- `src/compaction/draft.ts:78` | `details.pages` 不去重（上轮已提） | draft 的页面清单会比实际落盘虚高
- `src/summary/record.ts:20` | 新增的容错函数没有直接测试，畸形字段矩阵只被临时脚本覆盖 | 建议在 `test/summary/` 补表驱动，别只借 `test/compaction/prewarm.test.ts` 的接线用例
- `src/compaction/index.ts:21` | `effectiveWatermark`、`historyTokens` 全仓无产品调用方（上轮已提） | YAGNI，等 todo 0005 真要用再导
- `src/cold-page/page.ts:23`、`src/summary/contract.ts:31` | 同名 `SummaryRecord` 仍两处定义，cold-page 那份已无外部消费者（上轮已提） | 缺陷 3 只修了接线，命名撞车还在
- `docs/specs/0001-pi-download-more-ram.md` 的 AC8、AC9、AC10 命令 | `pnpm --filter … test -- <file>` 仍不收窄范围（上轮已提，spec 未改） | 建议改成 `pnpm --filter pi-download-more-ram exec vitest run <file>`
