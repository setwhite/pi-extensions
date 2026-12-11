# 0009-history-readback 验收

结论：通过

范围：工作区快照（非 HEAD），`git diff -- packages/pi-download-more-ram` 加未跟踪的 `docs/todos/0009-history-readback.md`。根 `docs/audit` 的既有删除不参与判定。全仓 `pnpm check` 与本包 `test:e2e` 由主会话另跑，本报告只覆盖 AC20/AC21 与相关范围。

基线实跑（本次独立执行，不采信开发记录）：

- `pnpm exec vitest run test/boundary.test.ts`：exit 0，`Tests 38 passed (38)`。本文件同时承载 0007 的索引搬运回归与新增 AC20/AC21 用例。
- `pnpm exec vitest run test/config/config.test.ts test/pages/pages.test.ts`：exit 0，`Tests 45 passed (45)`。
- 修前对照：把 `src` 整树复制到 `.tmp/prefix/src`，仅把 `config/defaults.ts`、`extension/prewarm.ts`、`prewarm/{assemble,types}.ts` 覆盖为 `git show HEAD:` 版本（仓库源码未改），跑 `.tmp/prefix/probe-prefix.test.ts`：`Tests 2 passed (2)`。两个用例断言的是缺陷仍在：AC20 第二次搬运摘要 `startsWith(NATIVE) === false` 且 `startsWith("## Pages") === true`；AC21 省略 `retentionDays` 时 8 天前的被引用页报 `ENOENT`。新增用例因此不是空转。

## 验收

- AC20 通过：`pnpm exec vitest run test/boundary.test.ts -t 'preserves the native summary'`，期望覆盖「第一次索引已提交」与「待提交」两态，实际 `Tests 2 passed | 36 skipped`（用例见 [test/boundary.test.ts:1108](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/test/boundary.test.ts)）。独立探针 `.tmp/probe-0009.test.ts` 另写宿主（`SessionManager` + `createWiring`，固定预热响应走真实预热与边界提交，未注入 `prepared`），8 例全过：
  - 已提交两轮搬运：原生摘要（多行且以换行结尾）逐字节出现在开头，全文出现 1 次，`summary.slice(NATIVE.length)` 不再含原生正文；`index-002.md` 组行为 `["First topic","Second topic"]`；摘要里最后一条指针与新索引路径逐字一致，`readFile(pointer)` 等于索引全文；摘要无 `index-001` 指针残留，新指针只 1 条。
  - 待提交两轮搬运：同上断言全部成立；首轮索引未落盘（分支目录里没有 `index-001.md`），`index-002.md` 同样含两轮组行。
  - 第三轮搬运（超出 AC20 两轮，加固）：`index-003.md` 组行为三轮全集，且 `index-003` 以 `index-002` 全文为前缀；原生前缀仍只 1 份。
  - 原生摘要无尾换行：前缀仍完整且只 1 份，索引两轮组行齐全。
  - 原生摘要里的 `- keep exit code 1` 未混进任何索引文件。
- AC21 通过：`pnpm exec vitest run test/boundary.test.ts -t 'cleans an old referenced page only with explicit retention'`，实际 `Tests 2 passed | 36 skipped`（用例见 [test/boundary.test.ts:1183](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/test/boundary.test.ts)）。独立探针：
  - 配置省略 `pages.retentionDays`：`loadConfig` 读到 `pages.retentionDays === 0`（[src/config/defaults.ts:10](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/src/config/defaults.ts)）。
  - 首轮压缩写出页后 `utimes` 回拨 8 天；第二轮压缩后从新摘要解析出的指针等于旧页路径，`readFile(pointer)` 等于原文，`stat().mtimeMs` 与回拨后完全一致，该指针只出现 1 条。
  - 显式 `retentionDays: 0`：旧页保留。
  - 显式 `retentionDays: 7`：旧页在第二轮提交时被删（`ENOENT`）。新目录仍保留该指针，与 spec「清理只按文件时间判断，可能删掉仍被引用的页」一致。
  - 清理门禁独立跑：`cleanExpiredPages({dir, sessionId}, 0)` 与 `-1` 均返回 0 且文件仍在；`7` 返回 1 且文件消失。
- 范围蔓延：无。diff 只覆盖 `src/config/defaults.ts`、`src/extension/prewarm.ts`、`src/prewarm/{assemble,types}.ts`、两份测试、`docs/specs/0001` 与 `docs/modules/{pages,prewarm}.md`。未改索引格式、`details` 落盘字段、压缩准入与用量统计。

## 实跑缺陷与安全前提

- 缺陷：无。对抗尝试如下：
  - 三轮搬运：无重复前缀，索引逐轮无损。
  - 原生摘要带尾换行、带 `- ` 行：前缀逐字节，未污染索引。
  - 待提交态磁盘已有半程 index：第二次搬运按磁盘编号取 `index-002`，未复用或覆盖 `index-001`。
  - 丢弃（未复现现实前提）：若「就绪预热产物」跨过一次原生压缩仍存活，`retainedForeignSummary` 匹配不到新原生摘要，会丢新前缀。真实宿主压缩后必发 `session_compact`，[src/extension/index.ts:50](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/src/extension/index.ts) 的 `abortAll()` 已清掉就绪产物；构造该场景必须跳过宿主事件，属伪造时序，按协议丢弃。
- 安全前提（已验证）：再次搬运是无损搬运，新索引以上一份索引内容为前缀，摘要里的绝对路径与新文件逐字一致且可直接 `read`。实跑 `.tmp/probe-0009.test.ts`：`index3.startsWith(index2) === true`、`pointer === indexRef.replaceAll("\\","/")`、`readFile(pointer) === index`。

## 探针构成（可复现）

- `.tmp/vitest.probe.config.ts`（`include: [".tmp/**/*.test.ts"]`）与 `.tmp/probe-0009.test.ts`：`pnpm exec vitest run --config .tmp/vitest.probe.config.ts`，8 passed。断言只读生成的摘要、磁盘索引与页文件、页 `mtime`。
- `.tmp/prefix/`：`cp -r src` 后覆盖上述 4 个文件为 HEAD 版本，跑 `.tmp/prefix/probe-prefix.test.ts`，2 passed，作为修前对照。
- 两个临时目录跑完已删除。

## 质量建议

- [src/extension/prewarm.ts:269](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/src/extension/prewarm.ts) | `retainedForeignSummary` 与 [src/directory/render.ts:111](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/src/directory/render.ts) 各自维护「前缀 + 换行分隔符」约定，换行判断写了两份 | skill://rules-design：同一约定应收在一处
- [src/prewarm/assemble.ts:66](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/src/prewarm/assemble.ts) | `previous.ours ? previous.foreignSummary : previous.summary` 一个表达式同时表达「是否本扩展」与「前缀取自哪个字段」 | Mysterious Name：先取名 `foreign` 再传 `inheritSummary` 更直白
- [test/boundary.test.ts:204](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/test/boundary.test.ts) | 用 `JSON.stringify` 丢弃 `undefined` 表达「省略 `retentionDays`」，测试意图隐式 | 隐式契约：显式写省略与显式两份配置更稳
- [test/boundary.test.ts:1184](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/test/boundary.test.ts) | `it.each([undefined, 7])` 的用例名渲染成 `retentionDays=undefined` | 命名可读性
