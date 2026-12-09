# 复审 · 0003 预热与两级目录

结论：通过

- 待审 todo：`docs/todos/0003-prewarm-and-two-level-directory.md`（`[~]`，待用户确认后改 `[x]`）
- 判定范围：AC9、AC12、AC13、AC14、AC15、AC17
- 环境：Windows、Node v26.12.1、pnpm 12.3.4，工作区未提交
- 纪律：逐条实跑；AC13 用上一轮的报告探针复跑；临时探针位于 `packages/pi-download-more-ram/.tmp/`，跑完删除

## 基线

```text
pnpm --filter pi-download-more-ram check
biome check --error-on-warnings .  通过
node ../../scripts/check-imports.mjs  ok: 6 files
tsc --noEmit                       通过
vitest run                         7 files / 114 tests passed

cd packages/pi-download-more-ram && npx vitest run --config vitest.e2e.config.ts
1 file / 1 test passed
```

## 验收

### AC9 两层目录：通过

- `npx vitest run test/index-file.test.ts` → 3 passed
- `npx vitest run test/boundary.test.ts -t "moves the directory into index-001"` → 1 passed

超预算写出 `index-001.md`，目录换成指针；`index-002.md` 以 `index-001.md` 全文为前缀，原行不丢。旧 index 缺失时不搬，保留旧行。

### AC12 预热失败与等待：通过

- `npx vitest run test/prewarm.test.ts -t "retries 429"` → 1 passed，4 次调用，退避 `[10,20,40]`，最终 failed
- `npx vitest run test/boundary.test.ts -t "times out at the boundary"` → 1 passed，超时跳过，只有 1 条 warning

### AC13 打断：通过

- `npx vitest run test/boundary.test.ts -t "discards a prewarm that resolves after Esc"` → 1 passed
- `npx vitest run test/prewarm.test.ts -t "leaves no files when a ready result races"` → 1 passed
- 复跑上一轮探针 A1/A2/A3：

```text
A1 unit: abort during wait, request resolves 40ms later
  wait=aborted, hasInflightAfter=false, filesImmediate=[], filesLater=[]
A2 wiring: Esc during wait, request resolves 40ms later
  settle=[null], notifications=[], branchUnchanged=true,
  filesImmediate=[], filesLater=[]
A3 unit: abort 0ms after wait starts, 1 pages pending
  wait=ready, fileCount=0
A3 unit: abort 0ms after wait starts, 40 pages pending
  wait=ready, fileCount=0
```

修复方式：预热模型成功后只生成待提交产物，不再写页；`agent_before_settle` / `session_before_compact` 在确认本轮会压缩且 signal 未 abort 后才调用 `commitPrewarm`。`wait` 收到调用方 abort 时同时 abort 并丢弃在途请求。等待被打断时页、index、`.next-page` 都不写。

### AC14 连续跳过上限：通过

- `npx vitest run test/boundary.test.ts -t "maxSkips"` → 1 passed，4 次调用结果为 `[true,true,true,undefined]`
- `npx vitest run test/boundary.test.ts -t "counts plan skips"` → 1 passed，6 次调用结果为 `[true,true,true,undefined,undefined,undefined]`

修复方式：`planCompaction` 返回 `skip` 也走 `skipCompaction` 计数；计数达 `compaction.maxSkips` 后返回 `undefined`，放行 pi 原生压缩。`agent_before_settle` 的 plan skip 同样计数。

### AC15 分支切换：通过

- `npx vitest run test/boundary.test.ts -t "drops the in-flight prewarm on branch switch"` → 1 passed

`session_before_switch` 作废在途与就绪产物；旧页留在旧叶子目录；新分支 settle 跳过并提示，不认领旧产物。

### AC17 请求形状：通过

- `npx vitest run --config vitest.e2e.config.ts` → 1 passed
- `npx vitest run test/prewarm.test.ts -t "keeps main messages byte-identical"` → 1 passed

fetch 级断言：`context` 只有 `messages`；主会话消息逐字节相同且只追加一条 user；`sessionId` 相同；未传 `cacheRetention`、`systemPrompt`、`tools`。

## 实跑缺陷与安全前提

- 上一轮缺陷 1（Esc 后仍落盘）：未复现。A1/A2/A3 均零文件，`agent_before_settle` 返回 `[null]`。
- 上一轮缺陷 2（plan skip 不计数）：未复现。6 次 compact 在第 4 次放行原生压缩。
- 安全前提 1：预热前缀可直接复用主会话缓存桶。`keeps main messages byte-identical` + e2e 通过，前缀逐条深比较相等且只多一条 user。
- 安全前提 2：页不可变、重复提交不写第二份。`reuses the ready artifact and writes its page once at settle` 通过，同一 leaf 两次 turn_end 只调模型 1 次，settle 后只有 1 个页文件。

## 质量建议

- `src/prewarm.ts:retryable` | 未知错误仍按可重试处理，可能拖满 `waitMs` | 失败分类表只规定 4xx 鉴权类不重试；未知错误建议记 debug 后不重试
- `src/prewarm.ts` 的搬运指针主题随搬迁次数线性增长 | 极端情况下指针行自身可能超预算 | SPEC 未决的「粗化」项
- `firstLine` / `slash` / `pad` 在 `src/index.ts`、`src/directory.ts`、`src/pages.ts` 各有一份 | Rule of Three 已到，可抽共享文本工具

## 范围与下一步

- 范围蔓延：无。预热产物延迟到边界提交是 AC13「零落盘」的实现前提；`docs/ARCHITECTURE.md` 已同步该时序。
- 下一步：用户确认后将 todo 改为 `[x]`，再走 `skill://docs-commit`。
