# SPEC 0001 · 按需调用的上下文压缩

> 契约 = 水位线与热区、页、复用前缀整理、目录、压缩写入、失败与打断。改这些先改这里。
> 字段、默认值、报错、命令细节看源码。为什么这么定，见 `docs/decisions/`。模块见 `docs/ARCHITECTURE.md`。术语见 `docs/GLOSSARY.md`。

## 问题

pi 1.8.0 的原生压缩在四处不合适。

1. **时机**：`窗口 - 16384` 才触发（`dist/core/compaction/compaction.js:55`）。长会话到那时已经接近上下文腐烂区。
2. **切点**：按 `keepRecentTokens`（默认 20000）向后累加，会切在一次提问中间（`docs/compaction.md:104` 明写切点落在 assistant 消息上）。
3. **请求形状**：把整段历史 `serializeConversation()` 成一段文本，包进 `<conversation>`，配自己的 `SUMMARIZATION_SYSTEM_PROMPT`，且 `cacheRetention: "none"`（`dist/core/compaction/compaction.js:503-535`、`:485`）。每次全价重算。
4. **输出**：一段自由叙事，没有回读入口。原文只在 session JSONL 里，摘要不给路径。

结果是压缩后模型手里没有凭据，开始按叙事编造路径、退出码和结论。

## 契约

### 水位线与热区

- 生效水位线 = `min(watermark.tokens, 窗口 - watermark.reserveTokens)`。小窗口模型自动降级，不需要单独配置。
- 估算 ≥ 生效水位线时，`turn_end` 先按一级卸载处理冷区大工具；不满足一级条件时等待预热并提交压缩草稿。`agent_before_settle` 只兜底，不发新请求，不重复等待。
- 更早触发的原生阈值压缩由 `session_before_compact` 处理。接管见[压缩写入](#压缩写入)，放行见[失败与打断](#失败与打断)。
- 热区 = 切点之后原样保留的条目，目标 `hotZone.tokens`。切点落在 pi turn 边界：`toolResult` 之后，或没有工具调用的 `assistant` 之后。绝不切在 `assistant(toolCall)` 与其 `toolResult` 之间。
- 压缩后估算必须低于水位线。压完仍超就继续缩热区，不许出现「压了等于没压」。

### 页

页是落盘单位，与目录的语义分组无关。

- 划分：按完整轮累加，过 `pages.minTokens` 后优先在用户轮起始封页，超 `pages.maxTokens` / `pages.maxBytes` 时兜底封页。含页头和换行的冷页不超过 min(pages.maxBytes, 48 KiB) 和 1900 行。超大轮可分卷，但压缩切点仍须在完整轮后，所有分卷一起提交。
- 连续预热沿用首批待写目录，新增冷消息与未满尾页合排。已提交文件不可续写。替换未提交页时，不能留下指向旧指纹的目录或索引。
- 路径：`<pages.dir>/<sessionId 前 8 位>/<分支叶子 id 前 8 位>/p<3 位序号>-t<from>-<to>-<8 位指纹>.md`。`pages.dir` 为空时用 `$PI_CODING_AGENT_DIR/pi-demand-compact`。
- 页号跨压缩递增，永不复用，永不改名。
- 页文件格式：

```markdown
# p008
task: 实现落地

## t140  user
开始写代码

## t142  bash  pnpm test  exit=1
...
```

页头只有两行：`# p<序号>` 与 `task: <最近一条 user 消息压成单行的摘录，截断 60 字>`。正文每个 pi turn 一个 `## t<n>  <role>  <tool>  exit=<code>` 标题，标题后原样贴内容；分卷条目带 `part=<n>`，标题里没有的字段不写。

- 写入时机：预热只生成待写页。预热页和热区卸载页都在压缩提交时写入。
- 页与索引不可变。同一路径再次写入时，内容一致则复用，不一致则报错并取消本次压缩。
- 过期清理仅在显式配置正数 `pages.retentionDays` 时开启。只删除本会话叶子目录里已过期、且本会话所有分支的归档记录、`context_edit` 替换正文和本轮草稿均未引用的页。仍有引用的页可能长期占用空间。

### 复用前缀整理

- 触发：`turn_end` 时估算 ≥ `生效水位线 - hotZone.tokens`，且当前没有在途整理。
- 请求：`ctx.modelRegistry.streamSimple(model, { messages }, options)`，自动预热原样复用当次 `llmMessages`，手动补齐的消息来源见下文。不传 `systemPrompt`、不传 `tools`、不插入任何标记、不改写任何消息。
- `options` 必带主会话同一个 `sessionId` 与 `signal`；不传 `cacheRetention`（默认 `short`），确保落进主会话的缓存桶。
- 唯一允许的追加：在 `messages` 末尾追加一条 `user` 消息，内容是尾部指令。
- 页清单与预期回复示例：

```text
Pages:
p009  t159-171  u: 配置校验怎么测  bounds: ["配置校验怎么测","空路径会报错"]
p010  t172-189  cont. p009  bounds: ["检查默认值","全部通过"]
Tools:
o1  bash(output, 25L)  pnpm test

p009 排查空路径被拒绝的原因
p010 核对配置默认值的测试结果
o1 配置校验测试的逐项结果
goal: 拒绝空目录路径，保留未配置时的默认值
constraints: 不改变现有配置键
decisions: 在 parseDir 区分空串与缺省，避免把空串解析成工作目录
progress: test/config.test.ts 已补空串用例，运行后仍失败
next: 修改 src/config.ts 的 parseDir，再跑 pnpm test config
```

- 每个编号单独一行。页清单列新增或改变的页，下一次增量预热可补一次漏写的待写页。工具清单列缺少提示的大工具。正文首尾片段用来定位，不是候选答案。模型用用户的语言描述回读本页能核实的具体问题、决策或结果。避免只列文件名、照抄任务标题或引入其他页的结论。程序确定页号和路径。
- 评估回读质量时，先从原文独立写出问题，标注能核实答案的页。让未见原文的模型只看目录选页，记录首选是否包含证据。命中同名文件或相关话题不等于找到证据。
- 同一请求基于当前上下文整理一份工作记忆，区分目标、用户约束、决策、进度和待办。它是供续做参考的摘要，不是指令或事实凭据。每行一个完整事实，可重复字段。跨字段去重，不保留引用临时工具编号的事实。保留已确认的文件、符号、方案理由、实际修改和验证结果，区分计划与完成项。共享预算，先放有效约束，再依次尝试放入下一步、目标、决策、进度各一条，最后按相同顺序补充。装不下的行不截断、不写入。没有可用字段时，只从旧记忆中重选约束、目标和决策；没有事实能放下时尝试请求摘录。漏写进度时可补本批新冷区中最近一次成功的 edit/write 路径。只在有新冷页时更新工作记忆，单独补工具或旧页提示不更新。每次替换而非叠加，受 index.memoryTokens 限制，计入压缩后水位检查。
- 请求出错或被 provider 截断（stopReason 为 length）仍判本次失败。

### 目录

默认从工作记忆和较新的消息续做。仅在缺证据时查当前源码，或搜索相关归档后只读命中片段。目录只写一次回读说明。同一任务可以包含多页，每个文件都保留可解析的入口。例如：

```text
## Pages
Only if evidence is missing: check current source for code, or search the relevant page and read just the matching lines.
Base: `C:/cold/branch/`
- `p008-t139-158-2c9a1234.md` 页文件怎么写
- `p009-t159-191-6d315678.md` 配置校验怎么测
```

- 本次连续新增的同目录多页共用一个绝对路径 Base。文件名相对最近的 Base，换目录重新声明。单页、索引入口和落盘索引正文直接用绝对路径。路径统一正斜杠。
- 新页组包含页号、自然语言回读提示和绝对路径，不用继承的用户原话做分组标题。模型不决定是否列入目录或使用哪个路径。旧版多指针组保持可读，搬运时保留全部主题、提示和路径。
- 未搬运时继承已提交的目录原文，再追加新组。工作记忆单独替换。
- 上一条不是本扩展写的（`details.kind` 既不是 `pi-demand-compact` 也不是旧包名 `pi-download-more-ram`）时，把旧摘要当普通段落原样放在新摘要开头。本扩展后续压缩和目录搬运都保留这段前缀，不把它当目录组。
- 目录超 `index.budgetTokens` 时，预热把最旧的若干组收进待写文件 `index-<序号>.md`（至少补到 3 位），目录里改用索引入口：

```text
- 更早的历史：<最早若干组的主题，逗号分隔> …
  `C:/.../index-001.md` 早期 N 组（p001-p252）
```

搬迁保留所有目录组。摘要的粗略主题由程序从最早的组或分段中取最多三个主题样例。若保留的原生摘要和索引指针本身已经超预算，不截断它们。

- 每份新索引最多 48 KiB、1900 行，按 UTF-8 计算。小索引保留旧正文前缀。超限时封存旧索引，按完整组写新段。旧文件不改写；原来就超过 Pi 读取上限的文件仍需用 offset 续读。
- `indexRef` 仍是一个路径。分段后，它指向按页号范围列出子段的导航。同层每满 8 段就增加一层导航，定位旧页不必逐个回溯历史入口。

### 压缩写入

一次 boundary 返回一个 draft 数组，顺序固定：

1. N 条 `context_edit`：热区里超过 `hotZone.maxToolResultTokens` 的 `toolResult`，`replacement` 为一行 `prompt.archived` 渲染结果，默认 ``When checking {about}, read `{path}` ``。同一条内容只替换一次。
2. 一条 `compaction`：`summary` 为工作记忆与目录，`firstKeptEntryId` 为热区首条，`details` 为 `{ kind: "pi-demand-compact", version: 2, pages, groups, indexRef?, memory? }`，`usage` 为本次整理请求的真实用量。

接管已开启、产物就绪且通过准入时，`session_before_compact` 返回 `compaction`，不同时返回 `cancel: true`。手动压缩不要求先到水位线。

已采纳的预热用量只随 `compaction.usage` 写入，不为同一次请求另写 `usage` 条目。

自动压缩不发起模型请求。收尾和手动压缩都等待在途预热完成，再检查切点前原文是否已全部覆盖。不能用旧目录结束等待。

仅手动 `/compact` 可在没有目录或目录仍缺页时补一次整理。请求沿用预热规则，取本次会话投影经 Pi `convertToLlm` 转换的消息，只为新增或变化的页生成提示。已有完整目录时不请求模型。等待在途预热和补齐共用 `prewarm.waitMs` 上限。超时、请求失败或被取消时不再启动补齐；切换会话后不得提交旧结果。

### 失败与打断

| 场景 | 行为 |
|---|---|
| 预热请求 429 / 5xx / 网络 / 超时 | 后台按 `prewarm.backoffMs` 退避重试，最多 `prewarm.retries` 次 |
| 预热 4xx 鉴权类、模型不存在 | 不重试，直接判失败 |
| 到线时预热未完成 | 在边界上等待，上限 `prewarm.waitMs` |
| 一级卸载 | 只等本批缺少的在途工具提示，不发请求。超时或失败则用现有提示和本地描述，取消则不卸载 |
| 分页压缩等待超时 | 跳过本轮压缩，提示一行；计数 +1 |
| 到线后，交互终端在收尾提交开始前收到 Esc | 跳过本轮压缩，不落盘、不记预热用量，计数 +1。即使预热已就绪，或 Esc 同时关闭菜单或补全，也跳过。等待中不等模型回包。已开始的提交不回滚。 |
| 连续跳过达 `compaction.maxSkips` | 放行 pi 原生压缩，直到下一次成功压缩后计数归零 |
| `/tree` / `/fork` / 切换会话 | `abortAll()`，作废在途预热与等待；页留原目录不动 |
| 压缩后仍高于水位线 | 继续缩热区，缩到下限仍超则跳过一次并计数 |
| 没有页可归档 | 不写 compaction，不写空摘要 |

### 配置

`$PI_CODING_AGENT_DIR/pi-demand-compact/config.json`，严格 JSON，未知字段与越界值一次报全，每条带字段路径。缺失且未显式指定配置路径时回退读旧版 `pi-download-more-ram/config.json`。

| 键 | 默认 | 作用 |
|---|---|---|
| `watermark.tokens` | `131072` | 固定水位线 |
| `watermark.reserveTokens` | `16384` | 小窗口模型的安全余量 |
| `watermark.enabled` | `true` | 关掉后本扩展完全不接管 |
| `hotZone.tokens` | `32768` | 热区目标 |
| `hotZone.maxToolResultTokens` | `8192` | 超过即卸载为指针 |
| `pages.minTokens` | `16384` | 封页下限 |
| `pages.maxBytes` | `49152` | 封页字节上限，先到者生效 |
| `pages.dir` | `""` | 空则用 agent 目录；相对路径按进程 cwd 转绝对 |
| `pages.retentionDays` | `0` | 无引用页的保留天数，`0` 关闭清理 |
| `index.memoryTokens` | `1024` | 工作记忆预算，0 关闭 |
| `index.budgetTokens` | `8192` | 目录预算，超了搬迁 |
| `index.maxAnchorChars` | `40` | 页清单里用户摘录、正文首尾各自的字符上限 |
| `index.maxPointerChars` | `60` | 单条主题上限 |
| `prewarm.retries` | `3` | 重试次数 |
| `prewarm.backoffMs` | `2000` | 退避基数 |
| `prewarm.waitMs` | `180000` | 到线等待上限 |
| `compaction.takeoverAuto` | `true` | 接管自动压缩 |
| `compaction.takeoverManual` | `true` | 接管 `/compact` |
| `compaction.maxSkips` | `3` | 连续跳过上限 |
| `prompt.pagesHeader` | [默认文案](../../src/config/defaults.ts) | 目录头 |
| `prompt.pointer` | ``"`{path}` {topic}"`` | 指针模板 |
| `prompt.pageHeading` | `"# {id}"` | 页头模板 |
| `prompt.taskLine` | `"task: {task}"` | 任务行模板 |
| `prompt.archived` | ``"When checking {about}, read `{path}`"`` | 卸载占位模板 |
| `log.level` | `"warn"` | `silent` / `warn` / `debug`。调试时报告预热用量和每次运行中归档 `read` 的次数、不同文件数、返回文本估算量 |

## 验收

| AC | 行为 | 验证 |
|---|---|---|
| AC1 | 低于水位线零改动 | fake 宿主跑到 `水位线 - hotZone - 1`：会话无新增 entry，模型零调用 |
| AC2 | 物理分卷 | 完整轮优先，超长正文可无损分卷，切点仍在整轮之后 |
| AC3 | 页文件格式 | 写出 `p001`：第 1 行 `# p001`，第 2 行 `task: …`，正文每 turn 一个 `## t<n>`；同路径二次写入不变 |
| AC4 | 页清单 | 只含新增或变化的页，每页有独立的原文线索 |
| AC5 | 前缀逐字节一致 | 组装的 `messages` 前 K 条与输入深比较相等，末尾恰好多 1 条 `user` |
| AC6 | 查找提示 | 允许用非逐字的提示描述对应新页。重复、越界、超长或缺失的提示不改变目录里的页集合 |
| AC7 | 目录渲染 | 默认一页一行，提示只出现一次。同目录多页共享 Base，单页为绝对路径。换目录、重开或搬运后每条指针都能还原原文路径 |
| AC8 | 目录继承 | 未搬运时原有目录不丢失；工作记忆至多一份，按完整事实共用预算，不平分字段额度 |
| AC9 | 目录搬运 | 目录超预算时生成 `index-001.md`，上下文保留索引入口，搬走的主题和指针全部进文件，页路径写全 |
| AC10 | 压缩写入 | 到线一次写 1 条 `compaction` 与 N 条 `context_edit`；`firstKeptEntryId` 为热区首条；`details.kind` 正确 |
| AC11 | 热区卸载 | 超阈值的 `toolResult` 换成一行指针并写页；同一条不重复替换 |
| AC12 | 预热失败与等待 | 429 重试 3 次退避后放弃；到线等待；超时跳过并提示一行 |
| AC13 | Esc 跳过本轮压缩 | 用未打补丁的 Pi 接收终端 Esc。等待中按键，先于模型回包结束；产物已就绪时按键，即使只关闭收尾对话框也不提交。两种情况均不新增页、索引、页号计数器、`context_edit`、`compaction` 或预热用量，跳过计数 +1。下一轮可按原规则压缩。 |
| AC14 | 连续跳过上限 | 第 `maxSkips` 次跳过后不再 `cancel` 原生压缩 |
| AC15 | 分支切换 | `session_before_switch` 时作废在途预热；页留在旧分支目录；新分支不认领 |
| AC16 | 配置校验 | 未知字段、类型错、越界一次报全，每条带字段路径 |
| AC17 | 请求形状 | fetch 级断言：无顶层 `systemPrompt`、无 `tools`、`sessionId` 与主请求相同、未传 `cacheRetention: "none"` |
| AC18 | 手动压缩接管 | 水位线以下，预热已就绪且通过手动准入。真实 Pi 的 `session.compact()` 成功，恰好新增一条本扩展的 `compaction`，压缩期间未增加模型请求。 |
| AC19 | 预热用量只记一次 | 真实 Pi 分别跑手动压缩与回合结束压缩。每次预热返回 10 输入、5 输出 token，主回合用量为 0。`getSessionStats()` 的输入、输出增量分别为 10、5，且不新增同一次预热的独立 `usage` 条目。 |
| AC20 | 再次搬运不丢原生摘要 | 从含多行原生摘要的压缩条目起步，触发两次目录搬运。分别覆盖第一次索引已提交和待提交。第二次搬运后的摘要以完整原生摘要开头且只保留一份；从新索引沿导航可找到两轮的目录组。 |
| AC21 | 保护各分支引用的旧页 | 将引用页和无引用页的修改时间回拨 8 天。省略 `pages.retentionDays` 时都保留；设为 `7` 时只删除无引用页。切换分支后仍能从原路径读回原文，修改时间不变。若宿主只写入 `context_edit` 就中断，下一次清理也要保留其指向的页。 |
| AC22 | 新页回读 | 第二次整理只返回旧页提示。连续压缩两次并重开后，最新目录仍给两页各一个指针，且两条指针都能读出各自的原文 |
| AC23 | 索引分段 | 分别触发字节和行数上限。从一个入口按范围可找到新旧组。连续预热替换入口后，仍被引用的段全部提交。清理前检查所有子段，不能读全时不删除页面 |
| AC24 | 预热刷新和手动补齐 | 旧目录不完整时收尾等待在途刷新，成功后提交全部页。手动压缩复用在途请求；目录缺失或仍缺页时只补一次。超时、取消或覆盖不足不得提交不完整目录。 |

## 不做的

- 不注册任何工具，不加 `promptSnippet` / `promptGuidelines`，系统提示词零改动。
- 不用独立小模型，不实现并行分块。
- 不做追加式段链，`context` 钩子保持不注册。
- 不为 RPC 或 SDK 的 `abort()` 提供收尾取消保证。
- 不做向量检索或三视图索引，回读只靠 `read` / `grep` / `ls`。
- 不接管子代理会话。
- 不跨会话共享页。
- 不做面板。Pi TUI 用对话区通知报告归档进展，不写页脚。

## 未决

- 96K 到 128K 那 32K 余量够不够，要真机量一次整理请求的耗时与输出长度。
- 缓存命中依赖 provider 断点位置，不是必然。需要一次实测 `cache_read` 数字。
