# 验收 · 0002 目录与压缩写入

结论：**退回开发**

- 待审 todo：`docs/todos/0002-directory-and-compaction-write.md`（`[~]` 待验收）
- 判定范围：AC1、AC4、AC5、AC6、AC7、AC8、AC10、AC11，逐条实跑；不采信测试名与 todo 转述
- 改动范围（`git status` 实查）：新增 `src/directory.ts`、`src/plan.ts`、`src/index.ts`、`test/directory.test.ts`、`test/plan.test.ts`、`test/boundary.test.ts`；修改 `src/pages.ts`、`test/pages.test.ts`、`docs/todos/0002-…md`。无其他文件变动
- 环境：Windows、Node v26.12.1、pnpm 12.3.4、分支 `main`，工作区未提交
- 判定纪律：只判上列 8 条 AC；spec 契约里未被 AC 覆盖的问题单列，不据此改判 AC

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
     Tests  85 passed (85)
```

审计脚本全部自写、跑在 `packages/pi-download-more-ram/.tmp/`，跑完已删除；关键片段内联在下面各条。

### AC1 低于水位线零改动：通过

命令：`node .tmp/ac1.ts`（水位线 1000、`contextWindow` 2000、`reserveTokens` 0，分别跑到 `水位线 - hotZone - 1 = 199` 与 999）

```text
tokens=199 {"result":[null],"preparedCalls":0,"usageRecords":0,"branchIdsUnchanged":true}
tokens=999 {"result":[null],"preparedCalls":0,"usageRecords":0,"branchIdsUnchanged":true}
```

- 会话无新增 entry：分支 entry id 数组与调用前逐项相同
- 预热未启动：注入的 `prepared` 计数 0
- 模型零调用：`rg -n "streamSimple|modelRegistry|fetch\(" src/` 命中 0 行，`src/index.ts` 无任何模型入口

### AC4 页清单：通过

命令：`node .tmp/ac4.ts`（按 spec 的两行式例子构造 p007~p010，外加截断与 `+N` 形态）

```text
"p007  t120-138  cont. p006 [实现落地]  tools: bash, read"
"p008  t139-158  cont. p006 [实现落地]"
"p009  t159-171  u: 配置校验怎么测  tools: bash"
"p010  t172-189  cont. p009 [实现落地]"
--truncate 50 CJK->40--
"p011  t190-195  u: 配配…（40 个）"
anchorLen= 40
--4 anchors-- "p012  t196-199  u: a; b; c +1"
```

页号、轮次范围、user 首句按码点截到 `index.maxAnchorChars`、无 user 页写 `cont. p<上一页>` 并带任务原话、工具名并列行尾、超 3 条折成 `+N`，逐项对上。`cont.` 指向哪一页由 `PageListEntry.previous` 决定，组装方是 0003 的预热，本 todo 只提供渲染，不判。

### AC5 前缀逐字节一致：通过

命令：`node .tmp/ac5.ts`（system + user + assistant(toolCall) 三条消息，含嵌套对象）

```text
prefixDeepEqual= true
sameRefs= true
inputUnchanged= true
length= 4 inputLength= 3
addedCount= 1
last= {"role":"user","content":"Pages:\np001  t1-2  u: x\n\nOutput groups only:\n<pages> <topic>\n> <when> -> <page>\nPages = single page or range.","timestamp":42}
```

前缀 JSON 深比较相等、元素引用同一、入参未被改动，末尾恰好多 1 条 `user`，内容等于 `buildTailInstruction` 的输出（头 + 页清单 + 空行 + 输出契约）。注：`withTailInstruction` 在 `src/` 内暂无调用方，属 0003 预热的接线范围（todo 前置明写）。

### AC6 输出解析：通过（附一条计数边界建议）

命令：`node .tmp/ac6.ts`，12 组形态逐条实跑

| 输入形态 | 期望 | 实际 |
|---|---|---|
| `p001-003 …` + 2 指针 + `p004 …` | 2 组，dropped 0 | 2 组，0 |
| `p009` 越界 | 该组丢弃并计数 | 剩 1 组，dropped 1 |
| 题头后无 `>` 行 | 丢弃并计数 | dropped 1 |
| `> 少了箭头 p002` | 丢弃并计数 | dropped 1 |
| 主题 61 字（`maxPointerChars`=60） | 丢弃并计数 | dropped 1 |
| 指针 when 61 字 | 丢弃并计数 | dropped 1 |
| 全篇散文 | 回填 1 行兜底组 | topic `task 1`，指针指向 p001 |
| 无页可归档 | 0 组 | `{groups:[],dropped:0}` |
| 两组各因不同原因不合格 | dropped 2 | dropped 2 |

越界与前缀不符的指针同组连坐（`current.valid=false`），全空才回填兜底组，符合 AC6。

### AC7 目录渲染：未通过（边界形态）

命令：`node .tmp/ac7.ts`（真写 3 页 → `readPageMeta` → `parseDirectory` → `renderDirectory`）

主路径全部成立：

```text
## Pages
- 实现落地
  When checking 看页, read `C:/Users/…/ac7-70XxQs/session0/leaf0001/p001-t120-120-04d838a9.md`
- 实现落地
  When checking 看页, read `C:/Users/…/p002-t121-121-257cdc4c.md`
- 实现落地
  When checking 看页, read `C:/Users/…/p003-t122-122-22fd1d7b.md`
groupLines: [ '- 实现落地', '- 实现落地', '- 实现落地' ]
allAbsolute= true   allFilesExist= true   noBackslash= true
groupHasPageNumber= false   pointerCount= 3
```

失败形态（缺陷 1，见下）：页的 `task` 为空时，兜底组把页号当主题写进组行：

```text
## Pages
- p003
  When checking p003, read `C:/Users/…/p003-t9-9-5f6055bb.md`
groupLineHasPageNumber= true
```

`- p003` 命中 AC7 的检查项「组行不含页号」。

### AC8 旧行逐字节继承：通过

命令：`node .tmp/ac8.ts`（真走两轮 boundary：第一轮 draft 落进 `SessionManager` 后再开第二轮），`node .tmp/ac8b.ts`（外来 summary 与尾部换行形态）

```text
round1 summary= "## Pages\n- 第一轮\n  When checking 第一轮的页, read `…p001-t1-2-aaaa1111.md`"
round2 summary= "## Pages\n- 第一轮\n  When checking 第一轮的页, read `…p001-t1-2-aaaa1111.md`\n- 第二轮\n  When checking 第二轮的页, read `…p002-t9-10-bbbb2222.md`"
AC8 prefixByteEqual= true
round2 pagesHeaderCount= 1
round2 details.groups= ["第一轮","第二轮"]
foreign prefix kept= true
foreign summary= "Native summary line one.\n\nSecond paragraph.\n\n## Pages\n- 外来后\n  When checking 外来后的页, read `…`"
trailing-newline case= "## Pages\n- old\n- 新\n  When checking 新, read `/n/p002.md`"
empty-previous= "## Pages\n- 新\n  When checking 新, read `/n/p002.md`"
```

后缀直接接在旧 `summary` 原文之后，`## Pages` 不重复；`details.kind` 不匹配时旧摘要当前缀加空行、再另起目录。

### AC10 压缩写入：通过

命令：`node .tmp/ac10.ts`（1 条 300 token 工具结果，阈值 200）、`node .tmp/two-offload.ts`（2 条超阈值结果）

```text
draftTypes= ["context_edit","compaction"]
editTargets= ["12ac590b"]            （= 那一条 toolResult 的分支 id）
firstKeptEntryId= 660c021e  inBranch= true
details= {"kind":"pi-download-more-ram","version":1,"pages":[…],"groups":[…]}
usage= true    usageRecords= 1
summary= "## Pages\n- 实现落地\n  When checking 页文件怎么写, read `…/p001-t1-2-abcd1234.md`"
类型序列= ["context_edit","context_edit","compaction"]   compactionCount= 1
pageNumbers= [1,2,3]    firstKeptEntryId == 热区首条 (ids[2]) -> true
```

到线一次只写 1 条 `compaction`，前面是 N 条 `context_edit`，`firstKeptEntryId` 落在分支里热区首条上，`details.kind`/`version` 正确，`usage` 取自预热产物。

失败路径（`node .tmp/write-failure.ts`，`pages.dir` 指向普通文件）：

```text
result= [null]
notifications= [{"message":"pi-download-more-ram: failed to write a page: ENOTDIR: not a directory, mkdir '…\not-a-dir'","type":"error"}]
```

写页失败不落 compaction、不抛给宿主，只提示一行并计一次跳过。

### AC11 热区卸载：通过

同 AC10 两个脚本，逐项核对：

```text
replacement= "When checking pnpm test, read `C:/Users/…/p002-t5-5-0f4dfa29.md`"
replacementLines= 1
pointerFileExists= true
pageHasFullOutput= true
pageHead= ["# p002","task: ","","## t5  bash  pnpm test"]
secondDraftTypes= ["compaction"]      newEditTargets= []
```

替换文本只有一行指针、路径正斜杠、目标页存在且含完整原文（1200 个字符全在）。分支里已有 `context_edit` 指向同一条时，再跑一轮不再生成编辑（`src/index.ts:283` 的 `offloaded` 标记生效）。

### 范围蔓延

- `src/index.ts:234`（`allowNative` 放行闸）与 `test/boundary.test.ts:497`（`lets native compaction run after maxSkips`）：连续跳过放行原生压缩是 todo 0003 的交付物（0003 验收列含 AC14），本次前移到 0002 实现并测试。功能本身不错，但属越界前移，建议在 0003 里复核这套计数语义。
- 除上一条外无越界：未新增工具、未注册 `context` 钩子、未碰 `systemPrompt` / `promptSnippet`，未改 spec 与 `docs/todos` 其他条目。

## 实跑缺陷与安全前提

### 缺陷 1（AC7 边界，可复现）：兜底组把页号当主题

复现（页面由本次改动自己的 `src/index.ts` 写出，`task` 为空）：

```ts
const [draft]: any = await host.fire("agent_before_settle", { outcome: "completed" });
const written = draft.entries.find((e) => e.type === "compaction").details.pages.at(-1);
const meta = await readPageMeta(written.path);            // {"number":3,"from":9,"to":9,"task":""}
const parsed = parseDirectory("模型只写了散文", [{ ...meta, path: written.path }], 60);
renderDirectory(parsed.groups, PROMPTS);
```

实际输出：

```text
offloadPageMeta= {"number":3,"from":9,"to":9,"task":""}
fallbackGroups= [{"from":3,"to":3,"topic":"p003","pointers":[{"when":"p003",…}]}]
fallbackDirectory= "## Pages\n- p003\n  When checking p003, read `…/p003-t9-9-5f6055bb.md`"
groupLineHasPageNumber= true
```

期望：组行只有主题，不带页号。根因在 `src/directory.ts:216-219`：`task === "" ? \`p${pad(first.number)}\` : task`。而 `task` 为空不是假想状态——`src/index.ts` 的卸载页恒为空任务（上面 `pageHead` 的 `task: ` 即证据），只要这类页成为兜底组的首页就会复现。

### 缺陷 2（spec 契约，不在本次 8 条 AC 内，可复现）：页号跨压缩复用

spec 契约：页号「跨压缩递增，永不复用，永不改名」。复现：连跑两轮 boundary，每轮把 draft 按序落进 `SessionManager`（`appendContextEdit` → `appendCompaction`）。

```text
after round1: leaf= 12256411 pages in leaf= [] written= 2
before round2: leaf= 742d5748 pages in leaf= []
round2 wrote page number= 2 path= …\742d5748\p002-t13-13-03645465.md
numbersReused= true
```

两轮都写出 `p002`，只是落进不同叶子目录。原因有两层，都在本次改动里：

- `src/pages.ts:194-214`：`listPageNumbers` 只扫当前`<session8>/<leaf8>`目录。
- `src/index.ts:428-434`：写页时用当时 `getLeafId()` 作目录，落盘后宿主再追加 `context_edit`/`compaction`，叶子立刻前移；下一次压缩读的是新叶子目录，恒为空。

于是「续号」实际只靠`artifact.pages`里带的页号，`listPageNumbers`跨压缩一次也用不上。`docs/audit/0001` 判过 AC3「页号」单轮内连续，这一条是跨轮形态，属新暴露。

### 安全前提 1（成立）：`firstKeptEntryId` 必在 active branch

实跑两种形态，`firstKeptEntryId` 都取自投影里的 `sourceEntry.id`（分支 entry id），且等于热区首条：

```text
firstKeptEntryId= 660c021e  inBranch= true          （单条卸载）
firstKeptEntryId= 9bd3e226  hotZoneHeadBranchId= 9bd3e226  match= true   （两条卸载）
```

宿主侧 `SessionManager.appendCompaction` 直接写入该 id，`buildContextEntries` 靠它截断历史；id 不在分支会让历史被整段丢弃。这条前提本次成立，但 `src/index.ts` 没有任何校验兜底，建议在 0003 加固（id 不在分支时跳过）。

### 安全前提 2（成立）：写页失败不产生半份压缩

`pages.dir` 指向普通文件时，实跑得到 `result= [null]`、一条 `error` 通知、零 compaction entry（见 AC10 失败路径）。原件不可变与「没有页可归档就不写 compaction」这条底线守住了。

### 安全前提 3（unproven）：草稿顺序必须 `context_edit` 先于 `compaction`

宿主按数组顺序 `_appendEntry`，`context_edit` 落在 `firstKeptEntryId` 与 `compaction` 之间才会被 `buildContextEntries` 保留。代码顺序正确（`src/index.ts:196-215`），但反向顺序的后果只能靠读宿主实现推断，本次未构造出可判定的实跑断言，标 unproven。

## 质量建议

- `src/directory.ts:216-219` | 兜底主题优先取页号，与 `renderDirectory`「组行不带页号」自相矛盾；建议换成不含 `p\d{3}` 的措辞（如页内首条工具名 + `output`），或让卸载页写出非空 `task` | 缺陷 1；spec「组行只有主题，不带页号、不带 token 数」
- `src/directory.ts:54`、`:173` | 题头缺主题（如 `p002` 单独一行）时 `HEADER` 不匹配，整行忽略、其 `>` 行也静默丢弃，且不进 `dropped`；实跑 `p002\n> x -> p002` → `dropped: 0` | AC6 只列了越界/缺 `>`/主题超长三种丢弃计数，主题缺失落空档；模型输出缺主题时静默丢组，无从观察
- `src/pages.ts:194-214` | `listPageNumbers` 用 `^p(\d+)-` 宽匹配，任何 `pN-` 前缀文件都占页号（`test/pages.test.ts:292` 主动造 `p009-t1-1-ffffffff.md` 当「外来文件」还断言计入） | 与 `readPageMeta` 的完整名正则不一致；建议统一成 `^p(\d+)-t\d+-\d+-[0-9a-f]{8}\.md$`
- `src/index.ts:432-434` | 续号依赖叶子目录，跨压缩恒为空（缺陷 2）；建议把已用页号记进 `details.pages` 或会话级 registry，不要靠目录扫描 | 见安全前提/缺陷 2
- `src/plan.ts:58` | `DEFAULT_POINTER_TOKENS = 64` 无调用方会用到，`src/index.ts:178`/`:258` 恒传 `pointerTokens(config)` | YAGNI；删默认值改成必填，或让 index 不传
- `src/index.ts:234`、`test/boundary.test.ts:497` | maxSkips 放行是 0003 的 AC14 交付物，已在 0002 落地并测试 | 范围蔓延，见上
- `src/directory.ts:291`/`:307`、`src/pages.ts:245`、`src/index.ts:551`/`:555` | `firstLine` 三份、`slash` 两份、`pad` 两份 | Rule of Three 已到；建议抽一个 `src/text.ts`
- `src/index.ts:451-459` | 为了写一条页去构造单 turn 再调 `planPages(minTokens:1, maxBytes:MAX_SAFE_INTEGER)`，两个哨兵值掩盖意图 | Primitive Obsession；直接构造 `PagePlan` 或给 `planPages` 一个 `singlePage()` 入口

## 下一步

缺陷 1 是 `src/directory.ts` 一行取值的修正（加一条 AC7 用例覆盖 `task === ""`）；缺陷 2 需要先定页号续接的数据来源，属设计决定，建议先进 `skill://plan` 拆前置，再回 `skill://coding`。
