# 复审 · 0002 目录与压缩写入

结论：**通过**

- 待审 todo：`docs/todos/0002-directory-and-compaction-write.md`（`[~]` 待验收）
- 判定范围：AC1、AC4、AC5、AC6、AC7、AC8、AC10、AC11，逐条实跑；另按本轮要求独立复跑上轮失败项（AC7 空 task 兜底、跨压缩页号）与 maxSkips 移除
- 改动范围（`git status` 实查）：新增 `src/directory.ts`、`src/plan.ts`、`src/index.ts`、`test/directory.test.ts`、`test/plan.test.ts`、`test/boundary.test.ts`；修改 `src/pages.ts`、`test/pages.test.ts`、`docs/todos/0002-…md`、`docs/todos/0003-…md`。与上轮报告相比，`src/index.ts` 的 maxSkips 放行闸已删除，`src/pages.ts` 新增页号续接
- 环境：Windows、Node v26.12.1、pnpm 12.3.4、分支 `main`，工作区未提交
- 判定纪律：只判上列 8 条 AC；不采信修复说明与测试名，全部自写脚本、跑在 `packages/pi-download-more-ram/.tmp/`，跑完已删除；关键片段内联在各条

## 验收

### 基线 QA：通过

```text
pnpm --filter pi-download-more-ram check
$ biome check --error-on-warnings .
Checked 13 files in 26ms. No fixes applied.
$ node ../../scripts/check-imports.mjs
ok: 5 files
$ tsc --noEmit                （无输出）
$ vitest run
Test Files  5 passed (5)
     Tests  87 passed (87)     （上轮 85，新增 2 条）
```

### AC1 低于水位线零改动：通过

命令：`node .tmp/ac-rest.ts`（水位线 1000、`contextWindow` 2000、`reserveTokens` 0）

```text
AC1 tokens=199 {"result":[null],"preparedCalls":0,"usageRecords":0,"branchIdsUnchanged":true}
AC1 tokens=999 {"result":[null],"preparedCalls":0,"usageRecords":0,"branchIdsUnchanged":true}
```

会话分支 entry id 数组逐项不变，注入的 `prepared` 计数 0，`appendUsage` 0 次。

### AC4 页清单：通过

同一脚本按 spec 例子构造 p007~p010，外加截断与 `+N`：

```text
p007  t120-138  u: 实现落地  tools: bash, read
p008  t139-158  cont. p007 [实现落地]
p009  t159-171  u: 配置校验怎么测  tools: bash
p010  t172-189  cont. p009 [实现落地]
p011  t190-195  u: 配配…（40 个码点，无省略号）
p012  t196-199  u: a; b; c +1
```

页号、轮次范围、user 首句按码点截、无 user 页写 `cont. p<上一页>` 并带任务原话、工具名并列行尾、超 3 条折成 `+N`，逐项对上。截断不留省略号，spec 只说「截断 `index.maxAnchorChars`」，不判。

### AC5 前缀逐字节一致：通过

```text
AC5 {"prefixDeepEqual":true,"inputUnchanged":true,"sameRefs":true,"addedCount":1,
     "instructionMatchesTail":true,
     "last":{"role":"user","content":"Pages:\np001  t1-2  u: x\n\nOutput groups only:\n<pages> <topic>\n> <when> -> <page>\nPages = single page or range.","timestamp":42}}
```

前缀 JSON 深比较相等、元素引用同一、入参未被改动，末尾恰好多 1 条 `user`，内容等于 `buildTailInstruction` 输出。

### AC6 输出解析：通过（另记一条计数空档）

```text
正常两组        groups 2（p001-003 甲 2 指针 / p004 乙 1 指针）  dropped 0
越界 p009       groups 1  dropped 1
缺 > 行         groups 1  dropped 1
指针少箭头      groups 1  dropped 1
主题 61 字      groups 1  dropped 1
指针 when 61 字 groups 1  dropped 1
全散文          groups 1（兜底）  dropped 0
无页可归档      groups 0  dropped 0
两组各不合格    groups 1  dropped 2
```

越界、缺 `>`、主题超长、指针超长均整组丢弃并计数；整份输出无合规组时回填一行兜底组；无页时不回填。AC6 通过。

### AC7 目录渲染：通过（上轮失败项已修）

命令：`node .tmp/ac7.ts`（真写 3 页 → `readPageMeta` → `parseDirectory` → `renderDirectory`），并在同一脚本里复跑上轮的空 task 页。

主路径：

```text
## Pages
- 检查与实现
  When checking 看页怎么写, read `C:/Users/…/session-/leaf0001/p001-t120-120-9a732055.md`
  When checking 看配置校验, read `C:/Users/…/p002-t121-121-f29c43fe.md`
{"dropped":0,"groupCount":1,"pointerCount":2,"allAbsolute":true,"allFilesExist":true,"noBackslash":true,
 "groupLinesHavePageNumber":false,"groupLinesHaveTokenCount":false,"twoLineShape":true}
```

空 task（按上一轮同样构造：页面由本扩展自己的卸载路径写出）：

```text
FALLBACK offloadPageMeta= {"number":2,"from":5,"to":5,"task":""}
FALLBACK rendered:
## Pages
- 实现落地
  When checking 实现落地, read `…/pages/fake-p001.md`
FALLBACK groupLines= ["- 实现落地"]
```

兜底组首页就是空 task 页的形态（把 artifact 首页换成 task 为空的页）：

```text
EMPTY-FIRST rendered:
## Pages
- 工具结果
  When checking 工具结果, read `C:/Users/…/s-empty/leaf-a/p007-t140-141-8d9e4fa5.md`
{"emptyFirstGroupLine":"- 工具结果","emptyFirstHasPageNumber":false}
```

组行不含页号、不含 token 数，路径绝对、正斜杠、文件存在，两行式成立。上轮缺陷 1 不再复现。

### AC8 旧行逐字节继承：通过

命令：`.tmp/ac-rest.ts` 连跑两轮 boundary，第一轮 draft 落进 `SessionManager` 后再开第二轮。

```text
AC8 {"prefixByteEqual":true,"pagesHeaderCount":1,"first":["## Pages","- 第一轮"]}
```

第二轮 `summary` 以第一轮原文为前缀，`## Pages` 不重复。

### AC10 压缩写入：通过

同一脚本（含 `usage` 时另有 `.tmp/usage.ts`）：

```text
AC10 round一 {"draftTypes":["context_edit","compaction"],"editTargetIsBranchEntry":true,
              "firstKeptEntryIdInBranch":true,"detailsKind":"pi-download-more-ram","detailsVersion":1,
              "summary":"## Pages / - 第一轮"}
AC10 round二 {"draftTypes":["context_edit","compaction"],"editTargetIsBranchEntry":true,
              "firstKeptEntryIdInBranch":true,"detailsKind":"pi-download-more-ram","detailsVersion":1}
usage {"usageEqualsArtifact":true,"usageRecords":1,"records":[{"kind":"pi-download-more-ram","provider":"fake","note":"prewarm"}]}
```

到线一次写 1 条 `compaction` 与 N 条 `context_edit`，`firstKeptEntryId` 落在分支里，`details.kind`/`version` 正确，`usage` 等于预热产物用量，`appendUsage` 只记 1 次（同一 artifact 连发两次仍 1 次）。

### AC11 热区卸载：通过

```text
AC11 round一 {"replacementLines":1,"noBackslash":true,"pointerFileExists":true,"pageHasFullOutput":true,
              "pageHead":["# p002","task: ",""]}
AC11 round二 {"replacementLines":1,"noBackslash":true,"pointerFileExists":true,"pageHasFullOutput":true,
              "pageHead":["# p003","task: ",""]}
AC11 secondDraft {"types":["compaction"]}
```

替换文本只有一行指针，路径正斜杠，目标页存在且含完整原文（1200 字符全在）；分支里已有 `context_edit` 指向同一条时不再生成编辑。

### 范围蔓延

- `src/pages.ts`（及其测试）不在 0002 交付物清单里，但本轮任务要求修跨压缩页号，改动落在这里是必要代价；`docs/todos/0002` 的交付物列表应补 `src/pages.ts` 与 `.next-page`，否则追溯断链。
- `docs/todos/0003-…md:9` 新增一行「保留 `.next-page`」：越出 0002 交付物，但正是新计数器的存活前提（下面实跑证明），记在 0003 合理。
- 上轮指出的 maxSkips 前移已撤除：`rg -n "maxSkips|allowNative"` 在 `src/` 只剩 `src/config.ts:25/48/152/225` 的配置定义，读配置的代码与测试（原 `test/boundary.test.ts:497`）都已删除。

## 实跑缺陷与安全前提

本轮未发现可复现缺陷。上轮两条已修，逐条给出复跑证据。

### 上轮缺陷 1（AC7 空 task 兜底把页号当主题）：已修

`src/directory.ts:216` 改成 `task === "" ? "工具结果" : task`。同一构造（真卸载页 `task: ""` 作兜底首页）现在输出 `- 工具结果`，无 `p\d{3}`。见 AC7 三组输出。

### 上轮缺陷 2（页号跨压缩复用）：已修

命令：`node .tmp/pageno.ts`（连跑三轮 boundary，每轮把 draft 按序 `appendContextEdit` → `appendCompaction`，叶子每次都前移）

```text
{"round":"r1","leafBefore":"db9fb1c5","writtenPage":"p002-t5-5-d948b00c.md","allPages":[1,2]}
{"round":"r1","leafAfter":"f58b06ec"}
{"round":"r2","leafBefore":"604e87d5","writtenPage":"p003-t13-13-4039969b.md","allPages":[1,3]}
{"round":"r3","leafBefore":"85b629ae","writtenPage":"p004-t21-21-af619b06.md","allPages":[1,4]}
PAGE_BASENAMES= ["p002-…","p003-…","p004-…"]
DISTINCT_PAGE_NUMBERS= 3 of 3 numbers= [2,3,4]
COUNTER_EXISTS= true VALUE= "5"
COUNTER_MISSING nextPageNumber= 5
```

三轮叶子各不相同，页号 2/3/4 不重复；`.next-page` 推进到 5；把计数器删掉后只靠扫描仍得 5。

跨分支（`manager.branch(ids[0])` 后再压一轮，`node .tmp/compact-and-races.ts`）：

```text
BRANCH numbering {"leafAfterRound1":"b65648d4","leafAfterBranch":"3ad170e7",
                  "round1Page":"p002-t5-5-d948b00c.md","round2Page":"p003-t6-6-a24f5405.md",
                  "samePageNumber":false}
```

清理过期页后不复用（`node .tmp/retention.ts`，删掉全部叶子目录、保留 `.next-page`）：

```text
round1 page= p002-t5-5-d948b00c.md
after cleanup leaves= [ '.next-page' ] counter= 3
round2 page= p003-t13-13-4039969b.md reused= false
```

### maxSkips 移出 0002：`session_before_compact` 仍按 spec cancel

命令：`.tmp/compact-and-races.ts`

```text
COMPACT threshold  {"cancel":true,"hasCompaction":true,"firstKeptIsBranchEntry":true,"detailsPages":1,
                    "usagePresent":true,"tokensBefore":800,"usageRecords":1}
COMPACT no-prewarm {"result":{"cancel":true}}
COMPACT five-skips {"cancels":[true,true,true,true,true],"nativeLetThrough":false}
COMPACT takeover-off {}
```

预热未就绪连跳 5 次仍然每次都 `cancel: true`，原生压缩一次也没放行，符合 0002 范围（放行属 0003 AC14）；`takeoverAuto: false` 时返回 `undefined` 让原生压缩自己跑，符合配置语义。

### 新缺陷排查：无可复现缺陷

| 探针 | 命令 | 实际 |
|---|---|---|
| 计数器缺失、页仍在 | `.tmp/pageno.ts` | 扫描得到 5（不回退到 1） |
| 计数器内容损坏（`garbage`/`""`/`0`/`-4`/`2\n`/21 位大数） | 同上 | 全部返回 5：坏值被忽略，退回扫描 |
| 计数器是目录 | `.tmp/compact-and-races.ts` | `EISDIR` 在写页之前抛出，`result: null`，一条 error 通知，零 compaction、零页 |
| 跨分支编号 | 同上 | p002 → p003，不复用 |
| 同一 settle 并发两次 | 同上 | 两份 draft 都指向同一路径 `p002-t5-5-d948b00c.md`（内容相同→指纹相同→同一文件），未产生两个同号页 |
| 写页失败（`pages.dir` 是普通文件） | `.tmp/ac-rest.ts` | `result: null` + `failed to write a page: ENOTDIR…`，零 compaction |
| 计数器与页文件同时消失 | `node .tmp/corrupt.ts` | `corrupt counter + pages gone -> 1`（唯一失守路径，实跑记录在此） |

最后一行是本轮唯一能复现的「页号复用」形态：需要外部把 `.next-page` 写成非数字，并且同时删掉全部页文件。0002 里没有任何代码删页，页仍在时坏计数器会被扫描救回；0003 的清理一旦上马，这条就靠 `docs/todos/0003` 新加的「保留 `.next-page`」兜住。当前不判缺陷，判 0003 的前置约束。

### 安全前提 1（成立）：`firstKeptEntryId` 必在 active branch

两轮实跑都取自投影里的 `sourceEntry.id`，且 `inBranch: true`（AC10 输出）。宿主侧 `appendCompaction` 直接写入该 id，`buildContextEntries` 靠它截断历史；id 不在分支会让历史被整段丢弃。这条前提本轮仍成立，但 `src/index.ts` 没有校验兜底，建议 0003 加固。

### 安全前提 2（成立）：页一定先于计数器落盘

`src/pages.ts:171-172` 先 `writeImmutable` 再 `rememberNextPage`。实跑：三轮写完 `counter=5` 而磁盘最大页号 4，计数器只会指向下一个空号，不会超前跳过未写的号；计数器写失败时页已落盘，下一轮靠扫描仍能续号。反向顺序会丢号，当前顺序安全。

### 安全前提 3（unproven）：草稿顺序必须 `context_edit` 先于 `compaction`

宿主按数组顺序 `_appendEntry`，`context_edit` 落在 `firstKeptEntryId` 与 `compaction` 之间才会被 `buildContextEntries` 保留。代码顺序正确（`src/index.ts:196-215`），反向后果只能靠读宿主实现推断，本次未构造出可判定断言，标 unproven。

### 安全前提 4（成立）：目录出现页号只能来自模型或任务文本

`renderDirectory` 只写 `group.topic` 与指针模板，程序生成的组行不含页号；实跑主路径与兜底路径都无 `p\d{3}`（AC7 输出）。

## 质量建议

跳过 QA 已覆盖项；每条 `文件:行号 | 观察 | 依据`。

- `src/index.ts:469` | `details.pages` 只拼 `[...artifact.pages, ...written]`，不接上一条 compaction 的 pages，而 `groups` 是累积的（`groupsOf(previous)`）。实跑第二轮 `details.pages=[1,3]`，第一轮写出的 p002 从 details 里消失 | 与 AC8 的「继承」语义不一致；0003 预热要按页清单重建目录时会缺页，建议改成 `[...previousPages, ...artifact.pages, ...written]`
- `src/pages.ts:221-229` | `readNextPage` 只把 `ENOENT` 当缺失，其余读错（EACCES/EISDIR）直接抛，整轮压缩中止；而值损坏却能自愈。实跑 `.next-page` 是目录时整轮放弃 | 两种失败应同档处理：读错退回扫描并记 debug，只有写错才抛
- `src/pages.ts:171-172` | 页先落盘、计数器后写，两步任一失败都被上层统一报成 `failed to write a page`，无法区分「页没写成」与「页写成但号没推进」 | 失败文案分开，便于事后核对孤儿页
- `src/directory.ts:54`、`:173` | 题头缺主题时（`p002` 单独一行）`HEADER` 不匹配，整组连同其 `>` 行静默丢弃，不进 `dropped`；实跑 `p002\n> x -> p002` → `dropped: 0` | AC6 只列了越界/缺 `>`/超长三种计数，主题缺失落空档；模型漏写主题时无从观察
- `src/directory.ts:216` | 兜底主题硬编码中文「工具结果」，与可配置的 `prompt.*` 模板风格不一致 | 若将来要换语言，这里得跟着改；可考虑放进 prompts
- `src/plan.ts:58` | `DEFAULT_POINTER_TOKENS` 仍无调用方用到（`src/index.ts:178`/`:258` 恒传 `pointerTokens(config)`） | YAGNI；删默认值改必填，或让 index 不传
- `src/config.ts:225`、`test/boundary.test.ts:164` | `compaction.maxSkips` 现在解析、校验，但 `src/` 内零消费者；测试配置里也还留着 | 0003 AC14 接线前的死配置，属预期欠账，删测试里的残留即可
- `src/directory.ts:291`/`:307`、`src/pages.ts:245`、`src/index.ts:551`/`:555` | `firstLine` 三份、`slash` 两份、`pad` 两份 | Rule of Three 已到，建议抽 `src/text.ts`
- `src/index.ts:451-459` | 为写一条页先构造单 turn 再调 `planPages(minTokens:1, maxBytes:MAX_SAFE_INTEGER)`，两个哨兵值掩盖意图 | Primitive Obsession；给 `planPages` 一个 `singlePage()` 入口或直接构造 `PagePlan`

## 下一步

8 条 AC 全部通过，无实跑缺陷，结论记通过。主代理经用户确认后把 `docs/todos/0002-directory-and-compaction-write.md` 改为 `[x]`，再提示 `skill://docs-commit`。进 0003 前先补 `docs/todos/0002` 的交付物列表（`src/pages.ts`、`.next-page`），并把上面 `details.pages` 累积、`readNextPage` 错误分档两条拆成 0003 的前置项。
