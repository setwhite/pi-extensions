# 复审 · 0001 骨架、配置与页文件（AC2 缺陷 1 修复）

结论：**通过**

- 复审对象：上一份 [0001-skeleton-config-and-pages.md](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/docs/audit/0001-skeleton-config-and-pages.md) 判「退回开发」的缺陷 1（AC2 子句 c）
- 改动范围：仅 `src/pages.ts`、`test/pages.test.ts`（mtime 18:25；`src/config.ts`、`test/config.test.ts`、`scripts/import-graph.mjs` 停在 18:05~18:08，未动）
- 环境：Windows、Node v26.12.1、pnpm 12.3.4，工作区未提交
- 判定纪律：只判 AC2 子句 a/b/c、AC16、AC3；不采信修复摘要，全部实跑；子句 d 仍不在本 todo 范围

## 验收

### 基线 QA：通过

```
cd packages/pi-download-more-ram && pnpm check
```

``text
$ biome check --error-on-warnings .
Checked 7 files in 15ms. No fixes applied.
$ node ../../scripts/check-imports.mjs
ok: 2 files
$ tsc --noEmit          （无输出）
$ vitest run
Test Files  2 passed (2)   Tests  30 passed (30)
```

`pnpm vitest run test/pages.test.ts` → `Tests 16 passed (16)`（原 14 条 + 新增 2 条）。

### AC2 子句 c「单轮超限独立成页」：通过（原缺陷已消除）

命令：`node .tmp/audit2/defect1.mjs`，逐字复跑上一份报告的复现程序。

| 场景 | 期望 | 实际 |
|---|---|---|
| 1) 超限轮在页首 | `[[1,1,*],[2,2,*]]` | `[[1,1,1012],[2,2,14]]` |
| 2) 小 turn 在前，字节超限 turn 在后 | `[[1,1,*],[2,2,*]]` | `[[1,1,14],[2,2,1012]]`（原为 `[[1,2,1026]]`） |
| 3) 小 turn 在前，token 超限 turn 在后 | `[[1,1,*],[2,2,*]]` | `[[1,1,4],[2,2,1003]]`（原为 `[[1,2,1007]]`） |
| 4) spec 默认值 `16384/49152`：16000 汉字 + 60000 字节 | 两页 | `[{n:1,from:1,to:1,turns:1,tokens:16003,bytes:48012},{n:2,from:2,to:2,turns:1,tokens:15003,bytes:60012}]`（原为单页 108024 字节，2.2× `maxBytes`） |

超限页自身 60012 字节仍高于 `maxBytes`，符合 spec「单个 pi turn 本身超限时独立成页」——单轮无法再切。

补三项对抗形态，全部符合 AC2：

```text
小/超限/小        -> [[1,1],[2,2],[3,3]]
连续两个超限 turn -> [[1,1],[2,2],[3,3]]
firstPage=7 早封页 -> [[7,1,1],[8,2,2],[9,3,3]]   页号连续、仍从 firstPage 起
早封页后任务继承  -> [[1,2,"任务原话"],[3,3,"任务原话"],[4,4,"任务原话"]]
页内 tokens/bytes 与页内 turn 实测 -> 300 组随机表 0 处不符
```

### AC2 子句 a「边界只落在 pi turn 之后」：通过（回归）

命令：`node .tmp/audit2/ac2a.mjs`。

- 300 组随机表（1~8 turn、每 turn 1~3 条目、随机 `minTokens`/`maxBytes`）：`cases: 300 failures: 0`。校验项为页内 turn 逐引用相同（无劈、无丢、无重排）、`from`/`to` 与页内首末条目序号一致、页号从 1 连续、相邻页范围无空洞。
- 超限形态随机表（同为 300 组）：538 个自身越限 turn **全部**独占成页，`merged: 0`。
- 纯函数：`Object.freeze` 的三层入参跑完 `input unchanged: true`。
- 边界形态：空输入 `[]` → `[]`；全空 turn → `[]`；8MB 单轮 → 1 页 8388620 字节。

### AC2 子句 b「字节先到时按字节切」：通过（回归）

命令：`node .tmp/audit2/ac2b.mjs`，6 个 turn，每 turn 412 字节 / 103 token：

```text
只看字节 maxBytes=424       -> [[1,2],[3,4],[5,6]]
只看 token minTokens=1000   -> [[1,6]]
minTokens=1000 maxBytes=424 -> [[1,2],[3,4],[5,6]]   与只看字节一致
minTokens=150 maxBytes=1e5  -> [[1,2],[3,4],[5,6]]   与只看 token 一致
```

（本组 turn 为 412 字节，与上一份报告 424 字节的构造不同，故每页 2 turn，非每页 1 turn。）

### AC2 子句 d「边界全在 toolResult 或纯文本 assistant 之后」：无法判定（维持上一份结论）

`src/` 仅有 `config.ts`、`pages.ts`，无 `src/plan.ts`。`planPages` 入参是 `PageTurn`（只剩 `entries`），拿不到 `assistant(toolCall)` 与 `toolResult` 的配对信息，无法断言。本 todo 不含 turn 组装，不要求本次修。

### AC16 配置校验：通过（回归）

命令：`pnpm vitest run test/config.test.ts` → `Tests 14 passed (14)`；独立探针 `node .tmp/audit2/ac16.mjs` 逐条实跑：

| 用例 | 期望 | 实际 |
|---|---|---|
| 8 分组各塞错 + 根级拼错 | 一次报全，每条带字段路径 | 一次 throw 28 条，缺路径 0 条（`topLevelTypo`、`watermark.typo` 均在列） |
| `{watermark:1,pages:[],index:null,...}` | 8 条分组类型错 | 8 条，形如 `pages: expected an object, got array` |
| 根 `[]` / `"x"` / `null` | 1 条 `<root>` | `<root>: expected an object, got array/string/null` |
| 坏 JSON `{` | 带 `<root>` 的 JSON 错 | `<root>: invalid JSON: Expected property name or '}' ...` |
| `{"hotZone":{"token":1}}` | 未知字段带路径 | `hotZone.token: unknown field` |
| 缺文件 | 全默认 | 与 `DEFAULTS` 深比较 true |
| 只读 + 返回副本 | 文件不变、不复用共享常量 | 文件字节相同 true；改返回值后再次加载 `100`，`DEFAULTS.pages.minTokens` 仍 `16384` |
| `PI_CODING_AGENT_DIR` | 路径正确、空串退回 home | `D:\agent\pi-download-more-ram\config.json`；`C:\Users\<user>\.pi\agent\pi-download-more-ram\config.json` |

### AC3 页文件格式：通过（回归）

命令 1：`pnpm vitest run test/pages.test.ts` → 16 passed（含标题行与同路径二维写入）。
命令 2：`node .tmp/audit2/ac3.mjs` 实写后逐字节比对：

```text
路径：<tmp>/session-/leaf-abc/p001-t140-142-97659e72.md
第 1 行："# p001"
第 2 行："task: 开始写代码"
全文："# p001\ntask: 开始写代码\n\n## t140  user\n开始写代码\n\n## t142  bash  pnpm test  exit=1\nboom\n"
标题数：2      readPageMeta：{"number":1,"from":140,"to":142,"task":"开始写代码"}
同路径二次写入：same path true / mtime 不变 true / 目录 1 文件
4 并发写同路径：4 fulfilled / 目录 1 文件 / 内容完整
```

### 范围蔓延

无。修复只改 `src/pages.ts` 与 `test/pages.test.ts`，`docs/todos` 保持 `[~]` 未动，未新增导出 API、未改 spec 契约。

## 实跑缺陷与安全前提

**实跑缺陷：0 条。** 上一份报告的缺陷 1 已消除；本次主动打崩的方向（超限轮在首/在尾/连续/夹在小 turn 之间、`firstPage` 非 1、`minTokens=1`、阈值恰好等于上界、8MB 单轮、随机 300+138+500 组）均未复现新缺陷。

**安全前提 1：修复只新增边界，不改其他切片。** 用修复前的贪心实现做对照（`node .tmp/audit2/fix-surgical2.mjs`），500 组随机表里 165 组切片不同，逐组验证：

```text
random cases: 500, diff vs pre-fix greedy: 165 | 合法增量: 165 | 非法: 0
```

「合法」= 原有边界一条不少 + 每条新边界处的 turn 自身越限 + 每条新边界只把某个参考页切成两段，不跨页。据此可判定修复未过度切页。

**安全前提 2：新增的两条测试真能挡住缺陷 1。** 把修复块（`src/pages.ts:117-123`）从副本里删掉后重跑两条测试的数据形态：

```text
seals the pending prefix before an over-limit byte turn  -> [[1,2]]   期望 [[1,1],[2,2]]
seals the pending prefix before an over-limit token turn -> [[1,2]]   期望 [[1,1],[2,2]]
```

即变异后这两条测试必然失败，测试与 AC2 子句 c 已对齐。

**安全前提 3：原件不可变由文件系统判定。** 复跑二次写 + 4 并发写，结果 `true/true/true`、目录 1 文件（见 AC3），与上一份报告一致。

**安全前提 4：turn 组装绝不劈开 `assistant(toolCall)` 与其 `toolResult`。** unproven，`src/plan.ts` 未实现，本包无法证明；AC2 子句 d 因此仍无法判定。

## 质量建议

- `src/pages.ts:119`–`:129` | 越限判定写了两遍（加入前 `turnTokens >= minTokens || turnBytes >= maxBytes`，封页后 `tokens >= ... || bytes >= ...`），阈值表达式改动要同步两处 | Repeated Switches / Shotgun Surgery；可提一个 `overLimit(tokens, bytes)` 局部谓词
- `src/pages.ts:115`–`:116` | 每个 turn 都要 `renderTurn` 一次只为量体积，渲染结果随即丢弃，封页时再渲染一次写盘 | 预热路径会跑满冷区；可让 `measure` 与 `renderTurn` 共享一次渲染，或只算长度不建串
- `src/pages.ts:113` | 空 turn 用 `continue` 跳过，但 `PagePlan.turns` 用的是可变的 `current` 数组引用，封页后继续 push 到新数组，语义安全；仅提示 `pages[].turns` 对外是 `readonly` 声明、内里可变 | 若后续有人在 seal 后改 `turns`，已封页会被串改
- `test/pages.test.ts:111`、`:128` | 两条新测试只断言 `[from,to]`，未断言 `bytes`/`tokens` 未把前缀页计数带过去 | 早期封页清计数是这次改动的隐含前提，建议补一条 `page.bytes` 断言

验证脚本均在仓库 `.tmp/audit2/` 下临跑（`defect1.mjs`、`ac2a.mjs`、`ac2b.mjs`、`ac3.mjs`、`ac16.mjs`、`fix-surgical.mjs`、`fix-surgical2.mjs`、`mutant-pages.ts`、`mutant-probe.mjs`、`edge.mjs`），已删除；关键片段已内联进本报告。
