# 验收 · 0003 预热与两级目录

结论：退回开发

- 待审 todo：`docs/todos/0003-prewarm-and-two-level-directory.md`（`[~]`）
- 判定范围：AC9、AC12、AC13、AC14、AC15、AC17
- 改动范围（`git status` 实查）：新增 `src/prewarm.ts`、`test/prewarm.test.ts`、`test/index-file.test.ts`、`test/e2e/fetch.test.ts`；修改 `src/index.ts`、`src/pages.ts`、`src/directory.ts`、`src/plan.ts`、`test/boundary.test.ts`、`test/pages.test.ts`、`docs/ARCHITECTURE.md`、`docs/GLOSSARY.md`、`docs/todos/0002-…md`、`docs/todos/0003-…md`
- 环境：Windows、Node v26.12.1、pnpm 12.3.4，工作区未提交
- 判定纪律：AC 全部实跑；对抗探针自写，放在 `packages/pi-download-more-ram/.tmp/`，跑完已删，输出内联在下

## 验收

### 基线 QA：通过

```text
pnpm --filter pi-download-more-ram check
$ biome check --error-on-warnings .
Checked 17 files in 53ms. No fixes applied.
$ node ../../scripts/check-imports.mjs
ok: 6 files
$ tsc --noEmit
$ vitest run
Test Files  7 passed (7)
     Tests  110 passed (110)

cd packages/pi-download-more-ram && npx vitest run --config vitest.e2e.config.ts
Test Files  1 passed (1)
     Tests  1 passed (1)
```

### AC9 两层目录：通过

- `npx vitest run test/index-file.test.ts` → 3 passed
- `npx vitest run test/boundary.test.ts -t "moves the directory into index-001.md"` → 1 passed

依据测试断言：超预算后 `index-001.md` 含 `旧一`/`旧二`/`实现落地` 三组原行，`summary` 换成 `- 更早的历史：…` 加 `index-001.md` 指针，`detailsGroups` 为 `[]`；第二次搬运写出 `index-002.md` 且以 `index-001.md` 全文为前缀，无丢行；旧 index 文件缺失时不动旧行。wiring 层断言 `details.indexRef` 指向 `index-001.md`。

### AC12 预热失败与等待：通过

- `npx vitest run test/prewarm.test.ts -t "retries 429"` → 1 passed：`stream.calls=4`（首发 + 3 次重试），退避 `[10,20,40]`，最终 `kind=failed`
- `npx vitest run test/boundary.test.ts -t "times out at the boundary"` → 1 passed：分支 entry id 不变，只有 1 条 warning，内容含 `timed out`

### AC13 打断：未通过（零落盘项）

- `npx vitest run test/prewarm.test.ts -t "returns aborted and leaves no files"` → 1 passed
- `npx vitest run test/boundary.test.ts -t "skips once when Esc aborts"` → 1 passed
- 探针 A（请求 40ms 后成功，在等待中 Esc）：`settle=[null]`、`branchUnchanged=true`、`notifications=[]`、`filesAfterWait=[]`、`filesLater=[".next-page","pages\\<session8>\\<leaf8>\\p001-t1-2-463089ed.md"]`。期望零落盘，实际 Esc 后仍在途预热把页与计数器写进磁盘
- 计数 +1 项成立：探针 B 在 Esc 跳过一次后连发 4 次 `session_before_compact`，得到 `cancels=[true,true,null,null]`（跳过计数 1 起算，第 3 次起放行），与不加计数的 `[true,true,true,null]` 可区分

### AC14 连续跳过上限：未通过

- `npx vitest run test/boundary.test.ts -t "lets native compaction through after maxSkips"` → 1 passed：无产物路径为 `[true,true,true,undefined]`
- 探针 C（产物可用，分支 user100/assistant600/user600/assistant600，usage 1500，水位线 1000，hotZone 800）：连发 6 次 `session_before_compact`，结果全是 `{"cancel":true}`；同一入参直接调 `planCompaction` 得 `{"kind":"skip","reason":"over-watermark"}`。`src/index.ts:318` 在 plan 不成立时直接 cancel，不执行 `state.skips += 1`，`src/index.ts:295` 的放行条件永远不成立

### AC15 分支切换：通过

- `npx vitest run test/boundary.test.ts -t "drops the in-flight prewarm on branch switch"` → 1 passed
- 探针 D（就绪产物已存在，先 settle 得到 compaction，再 `session_before_switch`，然后从根条目 `branch()` 开出兄弟分支）：新叶子 `ad293a91` 的 settle 返回 `[null]`，提示 `no prewarmed directory; skipped compaction`；旧页仍在 `pages\\<session8>\\aace9f42\\p001-t1-2-463089ed.md`，新叶子目录未生成。作废在途、页留旧目录、新分支不认领三项都成立

### AC17 请求形状：通过

- `npx vitest run --config vitest.e2e.config.ts` → 1 passed：`Object.keys(context)=["messages"]`，`context.messages` 前 K 条与 `llm` 深比较相等，长度恰好多 1 且末条为 `user`，`options.sessionId===manager.getSessionId()`，`options.cacheRetention===undefined`，`signal` 已带
- `npx vitest run test/prewarm.test.ts -t "keeps main messages byte-identical"` → 1 passed：`options` 无 `systemPrompt`/`tools`/`cacheRetention`，`messages` 只剩原前缀加 1 条 user

### 范围蔓延：无

`session_before_tree` 对应 SPEC 失败表的 `/tree` 行；`carried` 页与 `details.pages` 累积属交付物「覆盖上限」；`docs/ARCHITECTURE.md` 与 `docs/GLOSSARY.md` 为新增模块的文档同步，符合 `skill://rules-project-docs`。e2e 额外断言 compaction 与页文件内容，是测试超集，不算行为越界。

## 实跑缺陷与安全前提

### 缺陷 1（AC13 零落盘）：Esc 后仍在途请求继续写页

探针 A 构造：6 条 100 token 消息、`waitMs=5000`、`ctx.signal` 在 `agent_before_settle` 等待时 abort，假 stream 在 abort 后 40ms 返回合法目录文本。

```text
filesAfterWait = []
filesLater      = [".../<session8>/.next-page", ".../<session8>/<leaf8>/p001-t1-2-463089ed.md"]
```

`src/prewarm.ts:172-206` 的 `wait` 收到调用方 signal abort 只结束等待，不 abort `inflight.controller`；`src/prewarm.ts:242-262` 的写页、写 index、清理过期页在 `signal.aborted` 检查之前执行。等待返回 `aborted`，页面仍落盘，违背 AC13「零落盘」。现有测试用永不 resolve 的请求，所以 `existsSync(pagesDir)` 为零，掩盖了该路径。无 compaction、计数 +1 两项成立。

### 缺陷 2（AC14 放行闸）：plan 跳过不计数，原生压缩被永久 cancel

探针 C 输出：

```text
outcomes = [{"cancel":true} ×6]
plan     = {"kind":"skip","reason":"over-watermark"}
```

`src/index.ts:318`（`session_before_compact`）与 `src/index.ts:218`（`agent_before_settle`）在 `plan.kind !== "plan"` 时直接跳过，不执行 `state.skips += 1`。SPEC 失败表要求「缩到下限仍超则跳过一次并计数」。热区尾部过长时 `planCompaction` 恒返回 `skip`，跳过计数停在 0，`skips >= maxSkips` 永不成立，pi 原生压缩被无限 cancel，也不会写入本扩展的 compaction。

### 安全前提 1（成立）：预热请求的前缀可直接复用主会话缓存桶

`npx vitest run test/prewarm.test.ts -t "keeps main messages byte-identical"` 实跑：前缀深比较相等、元素引用未变、末尾恰好多 1 条 `user`；e2e 再断言 `context` 只有 `messages`、`sessionId` 与主会话一致、未传 `cacheRetention`。这是缓存命中与「不改写任何消息」两条契约的前提。

### 安全前提 2（成立）：已落盘页不可变，重复预热不写第二份

`npx vitest run test/boundary.test.ts -t "reuses the ready artifact"` 实跑：同一 leaf 连发两次 `turn_end`，模型只调 1 次，叶子目录里页文件只有 1 个。`src/pages.ts` 的 `writeImmutable` 先写临时文件再 `link`，目标已存在即 `EEXIST` 跳过，因此缺陷 1 的重复落盘不会覆盖原件，只会新增页。

## 质量建议

- `src/index.ts:218`、`:318` | plan 跳过不计 `state.skips`，与 `:295` 的放行闸叠加成永久 cancel | SPEC 失败表「缩到下限仍超则跳过一次并计数」；即缺陷 2
- `src/prewarm.ts:172-206` | `wait` 只结束自身 Promise，不 abort 在途预热；写页在 abort 检查之前 | AC13「零落盘」；建议 `wait` 在调用方 abort 时 abort `inflight.controller`，或在 `run` 的写盘前检查调用方 signal
- `src/index.ts:601` | key 取分支根条目 id，`src/prewarm.ts:73` 注释写「分支叶子 id；换分支即作废」，注释与实现不符；同根的兄弟分支共用 key，只因 `abortAll` 清 ready 才不误认领 | Mysterious Name / 注释误导；建议改注释或把 leaf 纳入 key
- `src/prewarm.ts:436-466` | 搬运指针主题 = 旧 index 全部主题 + 本次搬走主题，随搬迁次数线性增长；目录里这一行最终可能自身超 `index.budgetTokens` | SPEC 未决「粗化」项；建议组行只保留最早 N 组主题
- `src/prewarm.ts:482-500` | `retryable` 兜底返回 `true`，无法识别的错误也走满 3 次退避 | 失败分类表只规定了 4xx 鉴权类不重试；未知错误建议记 debug 后按不重试处理，避免拖满 `waitMs`
- `src/index.ts:197` | Esc 跳过无条件 `skips += 1`，同一次预热会在后台完成并置 ready，下一轮直接使用；计数与该产物是否可用脱节 | 状态隐患，与缺陷 1 同源
- `src/index.ts:998`、`src/directory.ts:293`、`src/pages.ts:457` | `firstLine` 三份，`slash` 三份，`pad` 三份 | Rule of Three 已到，建议抽共享文本工具

## 下一步

退回开发。先修两条实跑缺陷：Esc 时作废在途预热（或写盘前检查调用方 signal）；plan 跳过也计入 `state.skips`，让 `maxSkips` 真正放行原生压缩。修完补 AC13 的「请求在 abort 后成功」用例与 AC14 的 plan-skip 用例，再走 `skill://audit` 复审。
