# 审计 · 0001 骨架、配置与页文件

结论：**退回开发**

- 审计对象：`docs/todos/0001-skeleton-config-and-pages.md`（`[~]` 待验收），绑定 AC16、AC2、AC3
- 改动范围：`src/config.ts`、`src/pages.ts`、`scripts/import-graph.mjs`、`test/config.test.ts`、`test/pages.test.ts`（untracked）
- 环境：Windows、Node v26.12.1、pnpm 12.3.4，工作区未提交
- 判定纪律：只判 AC16、AC2、AC3；未采信实现摘要，全部实跑

## 验收

### 基线 QA

```
cd packages/pi-download-more-ram && pnpm check
```

实际（通过）：

```text
$ biome check --error-on-warnings .
Checked 7 files in 15ms. No fixes applied.
$ node ../../scripts/check-imports.mjs
ok: 2 files
$ tsc --noEmit            （无输出）
$ vitest run
Test Files  2 passed (2)   Tests  28 passed (28)
```

`ok: 2 files` 只覆盖现存的 `src/config.ts`、`src/pages.ts`。为确认白名单不是空表，我在 `.tmp/import-graph-probe/` 复制本包 `scripts/import-graph.mjs` 并造 3 处违规，根检查器报错退出：

```text
cd .tmp/import-graph-probe && node ../../scripts/check-imports.mjs
import 图违反 docs/ARCHITECTURE.md「模块」一节：
  src/config.ts: node:fs/promises is only allowed in src/pages.ts
  src/pages.ts: depends on plan/ (not allowed from pages/)
  src/stray.ts: 未登记的模块——新增文件要同时改 edges 与 docs/ARCHITECTURE.md
exit=1
```

### AC16 配置校验：通过

命令 1：`pnpm vitest run test/config.test.ts` → `Tests 14 passed (14)`。

命令 2（独立探针，不依赖仓库测试）：构造 10 组配置跑 `loadConfig`，逐条看报错。

| 用例 | 期望 | 实际 |
|---|---|---|
| 8 个分组各塞 1~3 个错 + 根级拼错字段 | 一次报全，每条带字段路径 | 一次 throw 29 条，缺字段路径 **0** 条 |
| `{"watermark":1,"pages":[],"index":null,...}` | 8 条分组类型错 | 8 条，形如 `pages: expected an object, got array` |
| 根是 `[]` / `"x"` / `null` | 1 条 `<root>` 错 | `<root>: expected an object, got array/string/null` |
| 坏 JSON `{` | 带 `<root>` 的 JSON 错 | `<root>: invalid JSON: Expected property name or '}' ...` |
| `{"watermark":{"tokens":1e400}}` | 越界/类型错 | `watermark.tokens: expected an integer` |
| `{"prewarm":{"retries":-1}}` | 越界 | `prewarm.retries: expected a non-negative integer` |
| `{"index":{"maxAnchorChars":0}}` | 越界 | `index.maxAnchorChars: expected an integer >= 1` |
| `{"prompt":{"pointer":"x","pageHeading":"# p"}}` | 缺占位符 | `prompt.pointer: must contain {topic}` + `... {path}`，`prompt.pageHeading: must contain {id}` |
| `{"log":{"level":"INFO"}}` | 枚举越界 | `log.level: expected "silent", "warn" or "debug"` |
| 缺文件 | 全默认 | `loadConfig(...) === DEFAULTS` 深比较 true |

补三项实跑：

- 未知字段示例逐字：`{"hotZone":{"token":1}}` → `hotZone.token: unknown field`；根级拼错 → `topLevelTypo: unknown field`
- 返回副本不复用共享常量：改返回值后二次加载仍是 `16384`，`DEFAULTS.pages.minTokens` 仍 `16384`
- 只读：坏配置抛错后文件字节与写入前逐字节相同

`resolveConfigPath({env:{PI_CODING_AGENT_DIR:"D:/agent"}})` → `D:\agent\pi-download-more-ram\config.json`；空串环境变量退回 `C:\Users\<user>\.pi\agent\pi-download-more-ram\config.json`。

### AC2 页边界：未通过

命令 1：`pnpm vitest run test/pages.test.ts` → `Tests 14 passed (14)`。测试全绿，但覆盖不到下面的形态。

命令 2（独立探针）按 AC2 的三个子句分别跑。

**子句 a「边界只落在 pi turn 之后」：通过。** 300 组随机表驱动（1~8 turn、每 turn 1~3 条目、随机 `minTokens`/`maxBytes`）：页内 turn 序列与输入逐引用相同（无劈 turn、无丢、无重排），`from`/`to` 与页内首末条目序号一致，页号连续。`Object.freeze` 过的输入跑完内容不变，纯函数不改入参。空输入 `[]`、全空 turn `[]`、8MB 单轮 → 单页，均符合预期。

**子句 b「字节先到时按字节切」：通过。** 6 个 turn，每 turn 106 token / 424 字节：

```text
只看字节 maxBytes=424      -> [[1,1],[2,2],[3,3],[4,4],[5,5],[6,6]]
只看 token minTokens=1000  -> [[1,6]]
minTokens=1000 maxBytes=424 -> [[1,1],[2,2],[3,3],[4,4],[5,5],[6,6]]   与只看字节一致
minTokens=150 maxBytes=1e5  -> [[1,2],[3,4],[5,6]]                     与只看 token 一致
```

**子句 c「单轮超限独立成页」：未通过。** 超限轮在页首时才独立成页；前面有未达阈值的 turn 时被合并进同一页。

复现程序（`planPages` 的公开 API，无 mock）：

```js
import { planPages } from "./packages/pi-download-more-ram/src/pages.ts";
const entry = (index, role, content) => ({ index, role, content });
const turn = (...entries) => ({ entries });

// 1) 超限轮在页首（现有测试唯一覆盖的形态）
console.log(planPages([turn(entry(1, "bash", "x".repeat(1000))), turn(entry(2, "user", "ok"))],
  { minTokens: 1e6, maxBytes: 100 }).map(p => [p.from, p.to, p.bytes]));
// 2) 同样两个 turn，顺序换成「小 turn 在前」
console.log(planPages([turn(entry(1, "user", "ok")), turn(entry(2, "bash", "x".repeat(1000)))],
  { minTokens: 1e6, maxBytes: 100 }).map(p => [p.from, p.to, p.bytes]));
// 3) 换成 token 上限，同样顺序
console.log(planPages([turn(entry(1, "user", "a")), turn(entry(2, "user", "x".repeat(4000)))],
  { minTokens: 100, maxBytes: 1e9 }).map(p => [p.from, p.to, p.tokens]));
```

实际输出：

```text
1) [[1,1,1012],[2,2,14]]           超限轮独立成页
2) [[1,2,1026]]                    期望 [[1,1,*],[2,2,*]]，实际两轮并进一页
3) [[1,2,1007]]                    期望 [[1,1,*],[2,2,*]]，实际两轮并进一页
```

用 spec 默认值（`pages.minTokens=16384`、`pages.maxBytes=49152`）贴近真实数据重跑：前缀一轮 16000 汉字（16000 token / 48000 字节，自身未越界），后接一轮 60000 字节工具结果（自身已越 `maxBytes`）。

```text
期望（AC2）：[[1,1],[2,2]]，超限轮独立成页
实际：      [{ n:1, from:1, to:2, turns:2, tokens:31006, bytes:108024 }]
            单页 108024 字节，是 maxBytes 的 2.2 倍
```

根因在 `src/pages.ts:112-120`：先 `current.push(turn)` 累加，再判阈值封页。超限轮只有恰好在累计器为空时才会独占一页；累计器里已有不到阈值的 turn 时，超限轮与它们同页封出。

现有测试没挡住：`test/pages.test.ts:94` 的 `isolates a single turn that is already over the limit` 只把超限轮放在首位，正是唯一能通过的形状。

**子句 d「边界全在 toolResult 或纯文本 assistant 之后」：无法判定。** `planPages` 入参是 `PageTurn`（只剩 `entries`），没有 `assistant(toolCall)` 与 `toolResult` 的配对信息，也没有任何断言；turn 组装归 `src/plan.ts`，不在本 todo 交付物内。实测把未闭合的 toolCall 条目放在 turn 末尾，`planPages` 照样在该 turn 之后封页（`[[1,2],[3,3]]`），它无从判断。

### AC3 页文件格式：通过

命令 1：`pnpm vitest run test/pages.test.ts` → 14 passed（含 `writes the two-line header and one heading per entry`、`skips the second write and keeps the mtime`）。

命令 2（独立探针）实写 p001 后逐字节比对：

```text
路径：<tmp>/session-/leaf-abc/p001-t140-142-97659e72.md
第 1 行："# p001"
第 2 行："task: 开始写代码"
全文："# p001\ntask: 开始写代码\n\n## t140  user\n开始写代码\n\n## t142  bash  pnpm test  exit=1\nboom\n"
标题数：2
readPageMeta：{"number":1,"from":140,"to":142,"task":"开始写代码"}
```

同路径二次写入：

```text
同路径: true   mtime 不变: true   内容不变: true   目录文件数: 1
```

对抗复现（全部未打崩）：

- 4 个并发 `Promise.allSettled([writePage, writePage, writePage, writePage])` → 4 个 fulfilled、目录 1 个文件、内容完整
- 原子性：写 8MB 页期间轮询目录 91 次，页文件命中 1 次且内容完整（部分内容 0 次），写完后无残留临时文件
- 内容变更后写同一页号同范围：不覆盖原件（`p001-t5-5-af640646.md` 与 `p001-t5-5-bc8557c4.md` 并存），"原件不可变" 成立
- 恶意 id：`sessionId="../../escape"`、`branchLeafId="..\\..\\x"` 被白名单化成 8 字符段，路径未逃出 `pages.dir`

一处措辞记录（不影响本条结论）：AC3 写「正文每 turn 一个 `## t<n>`」，而 spec 页格式示例与交付说明是「每条目一个标题」。实测按条目渲染：一个 turn 含 user + assistant 两条目时输出 `["## t1  user","## t2  assistant"]`。本报告按 spec 示例判通过。

页号 1000 时写出 `p1000-t1-1-0ddd463d.md`（首行 `# p1000`），越出 3 位宽度，记入质量建议。

### 范围蔓延

无。5 个改动文件与 todo 交付物一一对应，未见超出规格的行为。

## 实跑缺陷与安全前提

**缺陷 1（阻塞 AC2）**：`src/pages.ts:112-120` 先累加后判阈值，单轮超限前已有未达阈值 turn 时，超限轮不独立成页，页体积可超 `pages.maxBytes` 2.2 倍。复现与期望/实际见 AC2 子句 c。修法二选一：加入 turn 前先判该 turn 是否自身越界并先封前缀页；或改 spec 明确「超限轮允许并入前一页」。

**安全前提 1：原件不可变由文件系统判定，不靠内存标志。** 实跑证明：二次写返回同路径、mtime 与内容不变（`true/true/true`）、目录 1 文件；4 并发写同路径仍只有 1 文件且内容完整。依据是 `src/pages.ts:271-280` 的「写临时文件 + `link()` 吃 EEXIST」。

**安全前提 2：import 白名单真被根检查器消费。** 实跑证明：`.tmp/import-graph-probe` 里造 3 处违规 → `exit=1` 并逐条报出。开关 `requireListed`/`flat`/`singleImport` 均生效。

**安全前提 3：turn 组装绝不劈开 `assistant(toolCall)` 与其 `toolResult`。** unproven。`src/plan.ts` 未实现，`src/pages.ts` 无断言，本包无法证明；AC2 子句 d 因此无法判定。

**安全前提 4：会话/分支 id 不可穿越出 `pages.dir`。** 已证（恶意 id 探针 + `test/pages.test.ts` 的 `keeps hostile ids inside the pages directory`）。

## 质量建议

- `src/pages.ts:224` | `pad()` 只保证 3 位，页号 ≥1000 写出 `p1000-t1-1-*.md`，字典序把 p1000 排到 p999 之前 | spec「p<3 位序号>」，目录列举与过期清理依赖文件名排序
- `src/pages.ts:261` | 临时文件 `<页名>.md.<pid>.<n>.<rand>.tmp` 与页文件同目录且不以点开头，写盘期间可被 readdir 扫到（8MB 页轮询命中 49 次） | 后续 inventory/expiry 会扫目录；`readPageMeta` 虽因名字不匹配返回 undefined，但列举结果被污染
- `src/pages.ts:239` | 指纹只取 SHA-256 前 8 位十六进制（32 bit），且同号同范围内容变化即另存新文件（`p001-t5-5-af640646.md` 与 `p001-t5-5-bc8557c4.md` 并存） | 与「页号跨压缩递增，永不复用」冲突；同一页号会出现两份原件
- `src/pages.ts:132` | `pagePath` 直接用 `target.dir`，不 resolve 成绝对路径，绝对性靠调用方保证 | spec「路径一律绝对路径」；本文件是唯一碰 fs 的模块，却没有断言
- `src/config.ts:112` | 只把 ENOENT 当缺文件；空文件 `""` 与带 UTF-8 BOM 的文件整体判 invalid JSON | 记事本另存的 config.json 会直接报错而不是回落默认值；todo 只规定「缺文件全默认」
- `src/config.ts:119` | 报错只列 `路径: 说明`，不含合法取值上限；同一模板缺两个占位符会出两行 | AC16 已通过，仅提示报错可读性
- `src/config.ts:70`–`:86` | `agentDir`/`dataDir`/`resolveConfigPath` 全为导出 API，本包无生产调用方（仅 `loadConfig` 内部与测试） | AGENTS.md YAGNI「不加无调用方的 API」
- `src/pages.ts:197` | `latestUserLine` 先截断 60 字再写入 `previousTask` 供后续页继承，继承链传的是截断后的串 | todo 未规定截断与继承的先后；后续页想继承任务原话时拿不到
- `test/pages.test.ts:94` | 超限轮只在页首的数据，覆盖不到缺陷 1 的形态 | 测试与 AC2「单轮超限独立成页」脱节，所以缺陷未被挡住

验证脚本均在仓库 `.tmp/` 下临跑（`audit-ac2.mjs`、`audit-ac2b/c/d.mjs`、`audit-ac2-defaults.mjs`、`audit-ac3.mjs`、`audit-ac16.mjs`、`audit-atomic.mjs`、`audit-atomic2.mjs`、`import-graph-probe/`），已删除；关键片段已内联进本报告。
