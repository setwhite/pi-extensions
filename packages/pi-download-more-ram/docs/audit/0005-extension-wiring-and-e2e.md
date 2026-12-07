# 验收报告 0005 extension 接线与端到端（第二轮）

结论：通过

## 验收

- 口径：spec 的 AC 命令带 `-- <file>`，vitest 不因此收窄，实际每次都跑全套 23 文件 186 测试。每条同时给 AC 命令与隔离跑结果。
- AC11 通过：`pnpm --filter pi-download-more-ram test -- test/extension/draft.test.ts` → 退出码 0，23 文件 186 测试全绿；隔离跑 `pnpm exec vitest run test/extension/draft.test.ts` → 1 文件 5 测试全绿。
  - draft 形状：`Object.keys(result) === ["entries"]`，compaction 键集恰为 `["details","firstKeptEntryId","summary","type"]`，`firstKeptEntryId: "e12"`，`details.pages` 12 条且每份 `existsSync` 为真，`continue` 为 `undefined`。
  - 内容：摘要含默认归档声明首句、`exit code: 1`（凭据）、`## Git status` 与 fake 快照、`pages[0]`；fake `gitStatus` 只收到 `/work`。
  - 记账：`usageRecords` 1 条，`kind: "pi-download-more-ram"`，tokens 160 > 0。
  - 热区：`hotZone.maxTokens: 2000` 时同批产出 `["context_edit","compaction"]`，`targetId: "e20"`，替换文本带 `Raw output: <pages.at(-1)>`，切点 `e19`。
  - 桥：`modelRegistry.find("fake","model")` 一次，`complete` 的 context 键只有 `["messages"]`，options 带 AbortSignal。
  - 新增并发用例：预热回复在压缩回复之后落地时，记录仍是 `compact-provider/compact-model` 与 tokens 111（上轮缺陷的守卫）。
- AC12 通过：`pnpm --filter pi-download-more-ram test -- test/extension/tree.test.ts` → 退出码 0（同样跑全套）；隔离跑 → 1 文件 5 测试全绿。
  - 低水位 9 万：`turn_end` 加 `agent_before_settle` 后 `branch.length` 不变、零 usage、`promptReads: 0`、`host.events` 不含 `before_agent_start` / `context` / `context_with_system`。本扩展没有任何改写提示词的入口，字节不变成立。
  - 切换：`session_before_switch` 后 `signals[0].aborted === true`，放行模型后无 `.summary.json`；`session_shutdown` 后 `turn_end` 与 `agent_before_settle` 零写盘、零通知。
  - 已压缩分支：分支补 `compactionEntryOf("c1","e12")` 后再 settle → `undefined`，`usageRecords` 仍 1 条。
  - 换分支：`setBranch` 后第二次请求的提示词不含 `OLD-PREWARM`，摘要含 `NEW-COMMIT`，分支长度不变。
- AC13 通过：`pnpm --filter pi-download-more-ram test -- test/extension/commands.test.ts` → 退出码 0；隔离跑 → 1 文件 6 测试全绿。`pnpm --filter pi-download-more-ram test:e2e` → 1 文件 1 测试全绿。
  - 未达线自动压缩 → `{"cancel":true}`，零通知；达线自动压缩 → `compaction.firstKeptEntryId: "e12"`。
  - 手动 `/ram-status 只保留测试结论` → `compact({customInstructions})` 一次，提示词含 focus，`compaction.tokensBefore` 取宿主 `preparation` 的 90000。
  - `/ram-status` 输出三行 `watermark:` / `prewarm:` / `circuit:`，零 entry、零 usage、零 compact 调用。
  - 熔断：首次失败进 `circuit_open` 后，自动 settle 零新请求；手动再请求一次并成功。e2e 覆盖低水位只预热、达线提交、换分支、状态与手动 focus 全链路。
- 附跑：`pnpm --filter pi-download-more-ram check:imports` → `ok: 52 files`；`pnpm exec vitest run test/boundary.test.ts` → 7/7（分层、单一出口、fs/宿主/env 白名单、行数上限）。`pnpm --filter pi-download-more-ram check` → 退出码 0（biome 82 文件、`tsc --noEmit` 干净、186 测试）；根 `pnpm check` → 退出码 0，日志里本包 lint / check:imports / typecheck / test 四段均 `Done`。
- 既有单测：本包非 0005 的 160 条（config 20、cold-page 32、summary 52、compaction 47、docs 2、boundary 7）全绿，summary 侧新增可选 `complete` 没有改动默认路径。
- 行数：产品代码最长 `src/compaction/prewarm.ts:149`，`src/extension` 最长 `scope.ts:132`，全 `src` 不超 150。本包 `test` 有 13 份超 150，`test/boundary.test.ts` 只查 `src`，仓库其他包另有 60 份测试超 150，按既有惯例不判违规。
- 白名单未放宽：`git diff -- scripts/import-graph.mjs test/boundary.test.ts` 为空，`ALLOWED_IMPORTS` 与 `edges` 一字未动；`src` 文件数仍是 52。
- 范围蔓延：无。改动集只有 todo 列出的新增文件、`test/index.test.ts`、todo 状态位，加上修缺陷必需的 `src/summary/contract.ts`（+2 行可选字段）与 `src/summary/engine.ts`（1 行 `request.complete ?? deps.complete`）。`scripts/`、`vitest*.config.ts`、spec、README、配置与既有四个模块都没动。`src/extension/scope.ts` 仍不在交付物清单里，按文档漏列处理，不算越界。

## 实跑缺陷与安全前提

- 上轮缺陷：已修复，本轮复现不出。临时脚本 `.tmp/audit-0005-r2/race.ts`（跑完已删），自建 fake pi API，不经仓库测试：
  - 场景 1（上轮步骤原样重放）：config `hotZone {minTokens: 500, minTurns: 2}`、`models: ["fake/model"]`、`prewarm {phaseMinTokens: 1000000}`；分支 24 条 400 token 加一条 9000 token 工具输出；`getContextUsage` 报 130000/200000。预热请求挂起 → `agent_before_settle` 的压缩请求立刻返回 `totalTokens: 111` → `gitStatus` 挂起 → 放行预热（999）→ 放行 `gitStatus`。实测 `usageRecords: [{"provider":"compact-provider","model":"compact-model","tokens":111}]`，上轮的 `prewarm-provider/999` 不再出现。
  - 场景 2（两个预热连续横跨压缩）：两条 9000 token 工具输出起两个预热，一个在压缩请求之前落地（801），一个在压缩回复之后落地（802）。实测 1 条记录，`compact-provider/compact-model/111`。
  - 场景 6（分块压缩期间预热落在 chunk 之间）：`chunkMaxTokens: 2000` 切 3 块，第一个 chunk 返回前放行预热（999）。实测请求顺序 `prewarm → chunk1 → chunk2 → chunk3`，1 条记录 `compact-provider/103`，预热没顶掉任何一块。
  - 变异校验：把 `src`、`test` 复制到 `.tmp/audit-0005-r2/mutant/`，只在副本里把 `capture()` 改回共享槽，跑仓库自带 `draft.test.ts` → 新增用例失败：`expected 'prewarm-provider' to be 'compact-provider'`，其余 4 条通过。说明这条回归用例真能抓住旧缺陷，不是空断言。副本与临时脚本已删。
- 未复现其他缺陷。唯一观察（不构成 AC 失败）：一次压缩切多块时只记最后一块的用量，见质量建议第 1 条。
- 安全前提（并发时序与注入桥）：每份 `UsageCapture` 只落自己的回复，且注入的 `complete` 不绕过超时、abort 与失败记账。实跑 `.tmp/audit-0005-r2/premise.ts`（跑完已删）：
  - 超时：`timeoutMs: 50`、ask 永不返回 → 无 draft、1 条 `summary failed` 提示、0 条 usage、只请求 1 次。
  - 在途 abort：压缩请求挂起时发 `session_before_switch` → 请求 signal `aborted: true`，放行后 draft 为 `undefined`、0 条 usage、0 通知（stale 判定拦住回写）。
  - 真实注册表路径未受影响：`draft.test.ts` 第 4 例用注入 registry 走 `askViaRegistry`，context 键只有 `messages`，usage 仍记 160。
  - draft 形状没动：`git diff` 里没有 `host.ts`、`before-settle.ts`、`compaction/*`，`tsc --noEmit` 对着真 pi 1.8.0 类型仍通过。

## 质量建议

- src/extension/model.ts:84 | 一次压缩多 chunk 只留最后一块回复，实测 3 块只记 103，前两块用量丢弃 | 记账口径缺口，AC11 只要求一次且 >0；建议按块累加用量或在注释写明只记末块
- test/extension/draft.test.ts:86 | 并发回归用例只覆盖单个预热在压缩后落地 | 多预热、分块中途落地靠本轮临时脚本覆盖，建议补进仓库防回归
- src/extension/before-settle.ts:9 | `draftsOf` 手写匿名对象类型，重复 `CompactionDraft` 的字段 | Duplicated Code / Data Clumps，直接收 `CompactionDraft`
- src/extension/before-settle.ts:51 | 先 `appendUsage` 再返回 draft，宿主丢弃 draft 时用量已记 | 记账与落盘顺序
- src/extension/commit.ts:93 | `coldPage` 取第一个候选的落盘路径，名字读起来像「整批冷页」 | Mysterious Name
- src/extension/before-compact.ts:35 | 已达线但 `planCompaction` 返回 `undefined`（整段历史落热区）时直接 cancel，pi 这次不压缩；单条超大工具输出永远走不到 `context_edit` | 建议这种情况回退 pi 自身压缩
- src/extension/prewarm-plan.ts:64 | abort 检查在读缓存之后、`writePage` 之前；abort 落在写原件期间仍留一张原件页 | 与「abort 后不再写缓存」不冲突，但和「零写盘」字面有缝
- docs/todos/0005-extension-wiring-and-e2e.md:8 | 交付物清单仍漏 `src/extension/scope.ts` | todo 列全便于复核
- vitest.e2e.config.ts:4 | 注释写「真 pi 进程跑完整回合」，实际是 fake pi API | 预存注释与现状脱节，改注释即可
- test/extension/tree.test.ts:97 | 「系统提示词字节哈希不变」用「没读、没挂钩子」间接证明 | 可直接对 `getSystemPrompt()` 结果算 sha256 前后比对，判据更贴字面

收尾：todo 仍为 `[~] 待验收`；由主代理经用户确认改成 `[x]`，随后按 `skill://docs-commit` 提交。
