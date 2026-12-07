# pi-blackhole 工程分析

调研对象：[k0valik/pi-blackhole](https://github.com/k0valik/pi-blackhole)，v0.5.20，HEAD `72f1d64`（2026-11-29）。
源码克隆：[pi-blackhole](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/_repos/pi-blackhole)。
下文路径都相对克隆根目录，`:行号` 指该行。

一句话：它把 pi 的 LLM 压缩换成"正则拼装的结构化摘要"，再叠一层后台记忆工人。压缩不调模型，记忆调。

## 结论

1. 它解决的问题：pi 原生 `/compact` 每轮都用 LLM 重写摘要，细节会一轮轮掉。pi-blackhole 用确定性抽取替换这一步，压缩本身零模型调用，再叠后台记忆补"为什么这么决定"。
2. 架构是两半拼的。VCC 那半（`src/core/`、`src/extract/`）负责压缩，OM 那半（`src/om/`）负责记忆。两半的合并点只有一个：`session_before_compact` 钩子。
3. 接入 pi 只靠事件，不碰 pi 核心。`pi.on` 注册 20 处，覆盖 8 个事件，另加 `session_compact_failed`。真正改上下文的只有两个：`session_before_compact` 自己写摘要，`context` 把已落盘的分段重放成消息。
4. 保前缀缓存的招法是"只追加"。平时 `context` 返回 undefined，pi 收到的消息列表不变；append 模式把摘要拆成不可变分段，新一轮压缩只在末尾加一段，前面字节不动。
5. 它不另存原件。原件永远在 pi 的会话 JSONL 里。自己只在 `~/.pi/agent/pi-blackhole/` 写配置、debug 日志、manual 模式的 pending 文件。检索工具直接扫会话文件。
6. 水位线按窗口算，128k 窗口约 10.3 万 token 触发。每个事件现算，中途换模型会立刻跟上。
7. 热区默认只留最后一条 user 消息，没有 token 预算。要 token 预算得另开 `contextPressureFallback: "vcc"` 或 `tailBehavior: "unobserved"`。
8. 摘要不用模型，记忆用。三个工人各有主模型、回退链、持久冷却。失败就跳过等下次触发，不阻塞主会话。
9. `/tree` 没有专门的钩子。它靠每次 `context` 现读当前分支来天然对齐分支。代价是不接管分支摘要，也没有切分支时的显式处理。
10. 维护面：单作者加大量 agent 产出。741 次提交、3188 个测试用例、CI 七步校验、2 个 open issue。功能面已经很大，mid-run 压缩要靠 patch pi 内部方法实现，是脆弱区。

## 依据

### 1. 定位与架构

主入口是一个默认导出工厂，注册钩子、命令、工具，并预装宿主适配器（`index.ts:30-104`；`index.ts:34` 的 preload 是启动耗时大头）。
两个上游合流的历史写在注释里：pi-vcc 提供 `compile()` 管线和召回核心，pi-observational-memory 提供 session ledger 与记忆工人（`index.ts:1-8`；`docs/architecture.md:222-228`）。
设计声明五根柱子：确定性压缩、观察记忆、统一配置、每工人模型回退、优雅降级（`docs/architecture.md:28-34`）。
核心类型是 `NormalizedBlock`（六种块：user、assistant、tool_call、tool_result、bash、thinking）与 `SectionData`（目标、文件、提交、偏好、决定、简要 transcript）（`docs/architecture.md:149-177`）。
本仓 git 数据：741 次提交，首个提交 2026-05-24，最后提交 2026-11-29（`git rev-list --count HEAD`；`git log --reverse`）。
作者自述这是实验品，"vibeslop"、"没人做过像样的评测"，记忆层可能白花钱（`README.md:7-11`）。

### 2. 接进 pi 的钩子清单

`pi.on` 共 20 处调用，去重后 8 个事件名；`session_compact_failed` 走 `onAny` 单独注册（`src/hooks/compact-failed.ts:56-67`）。

| 事件 | 注册位置 | 干什么 |
| --- | --- | --- |
| `agent_start` | `index.ts:53` | 抓自定义 provider 的 stream 函数，重置通知门 |
| `agent_start` | `src/om/consolidation.ts:727` | 判断记忆工人是否到期 |
| `agent_start` | `src/om/compaction-trigger.ts:133` | 取消上一轮还没跑的压缩、读配置 |
| `turn_end` | `src/om/consolidation.ts:728` | 同上，每轮都判一次 |
| `turn_end` | `src/om/compaction-trigger.ts:185` | mid-run 压缩入口，默认关闭 |
| `agent_end` | `src/om/compaction-trigger.ts:171` | 主压缩入口，判水位线后延后执行 |
| `context` | `src/hooks/compaction-context.ts:13` | 重放 append 链和工具输出投影 |
| `session_before_compact` | `src/hooks/before-compact.ts:443` | 定切点、写摘要、注入记忆 |
| `session_compact` | `src/hooks/before-compact.ts:1303` | 统计提示 |
| `session_compact` | `src/hooks/cosmetic-output.ts:199` | 存一条只显示、不进上下文的副本 |
| `session_compact_failed` | `src/hooks/compact-failed.ts:60` | 失败可见性，清 in-flight 标记 |
| `session_start` | `index.ts:71`、`src/om/consolidation.ts:696`、`src/om/status-bar.ts:355` | 配置、迁移提示、状态栏 |
| `session_shutdown` | `src/om/consolidation.ts:708`、`src/om/status-bar.ts:404` | 收尾，可选关机前补观察 |

外加 4 组命令和 1 个无头参数（`index.ts:97-101`），以及 1 个自定义工具 `recall`（`index.ts:104`；`src/tools/recall.ts:422`）。
没有 `session_before_tree`、`session_tree`、`session_before_fork` 的注册。这点后面单独说。

### 3. 一次压缩到底发生什么

1. 配置守卫：按 provider 跳过、按 `compaction`/`compactionEngine` 模式放行或让位（`src/hooks/before-compact.ts:451-530`）。
2. 自己定切点，不用 pi 的 `firstKeptEntryId`。默认 `tailBehavior: "minimal"`，切在最后一条 user 消息上（`src/hooks/before-compact.ts:545-550`、`:352-382`；默认值见 `src/core/unified-config.ts:324`）。
3. 切点不合法就返回 `{ cancel: true }` 并提示，交回 pi（`src/hooks/before-compact.ts:620-626`）。
4. 把选中消息转成 LLM 消息，同时记录每条在全会话里的序号，供 `#N` 召回引用（`src/hooks/before-compact.ts:801-849`）。
5. 跑确定性抽取 `compile()`（`src/hooks/before-compact.ts:914-922`；`src/core/summarize.ts:486-502`）。
6. append 模式再跑一次 `compileSegment()` 生成"这一段"的独立摘要（`src/hooks/before-compact.ts:923-933`；`src/core/summarize.ts:476-484`）。
7. 拼上记忆投影和召回说明，得到最终摘要文本（`src/hooks/before-compact.ts:1047-1081`）。
8. 如果摘要和记忆都空，不硬写空上下文，直接 `return` 让 pi 自己用 LLM 摘要（`src/hooks/before-compact.ts:1138-1146`）。
9. 返回 `{ compaction: { summary, details, tokensBefore, firstKeptEntryId } }`（`src/hooks/before-compact.ts:1285-1298`）。pi 存成一条 compaction 条目。
10. 下一次请求前，`context` 钩子把那条摘要消息替换成整条不可变分段链（`src/hooks/compaction-context.ts:21-23`；`src/core/compaction-chain.ts:560-606`）。

pi 侧的语义没被改：仍是"摘要 + `firstKeptEntryId` 之后的消息"进模型（本地 pi 1.8.0 `docs/compaction.md:43-78`）。

### 4. 落盘设计

| 内容 | 位置 | 证据 |
| --- | --- | --- |
| 配置 | `~/.pi/agent/pi-blackhole/pi-blackhole-config.json` | `src/core/unified-config.ts:44-60` |
| 项目级覆盖 | `<cwd>/.pi/pi-blackhole-config.json` | `src/core/unified-config.ts:855`、`:1011` |
| debug 日志 | `~/.pi/agent/pi-blackhole/debug.ndjson`，10MB 轮转 | `src/om/debug-log.ts:16-17`、`:66`、`:124` |
| manual 模式记忆缓冲 | `<agentDir>/pi-blackhole/<sessionId>-pending.json` | `src/om/pending.ts:104-116` |
| 压缩分段与细节 | 写在 pi 会话条目的 `details` 字段，不另开文件 | `src/details.ts:9-58`；`src/hooks/before-compact.ts:1286-1294` |
| 记忆记录 | pi 分支上的 custom 条目（`om.observations.recorded` 等 6 种） | `src/om/ledger/types.ts:9-14`；`src/om/consolidation.ts:241-249` |
| 原件 | pi 自己的会话 JSONL，扩展不复制 | `src/tools/recall.ts:107`、`:467-473` |

不可变靠约定加校验，不靠文件系统只读：分段结构体上直接写 `Never rewrite this after creation`（`src/details.ts:33-41`），读取时逐字段校验版本和序号，坏掉就整条链作废（`src/details.ts:66-128`；`src/core/compaction-chain.ts:318-366`）。
召回走会话文件：`loadAllMessages()` 解析 JSONL，带 mtime + LRU 缓存，单条上限 64MB，总量 128MB（`src/core/load-messages.ts:13-45`）。
只显示的内容用 `pi.appendEntry` 存 custom 条目，不进 LLM 上下文（`src/hooks/cosmetic-output.ts:224`；pi 文档同结论，本地 `docs/extensions.md:1685`）。

### 5. 前缀缓存：靠不可变分段加只追加

平时零改动。没有可投影的链、也没记工具输出省略时，`context` 返回 undefined，pi 原样发消息（`src/hooks/compaction-context.ts:32-34`、`:51`）。工具输出投影是逐字节重放的，不会每次调用都重新裁剪（`tests/compaction-context-hook.test.ts:244`；契约注释 `src/core/tool-output-budget.ts:95-100`）。

append 模式的拼接规则：
- 找到唯一一条 `summary` 等于最新压缩摘要的 `compactionSummary` 消息。找不到或找到多条，就放弃投影（`src/core/compaction-chain.ts:571-577`）。
- 在该位置插入 N 条分段消息，再插一条 `custom` 类型的当前尾部消息，后面接原样保留的尾部（`src/core/compaction-chain.ts:579-605`）。
- 分段内容创建后不再变，序号从 1 递增，靠 `sequence` 从最新往回数校验整条链（`src/core/compaction-chain.ts:445-459`、`:523-535`、`:336-363`）。
- 记忆内容和召回说明只放在可变尾部，不冻进分段（`docs/APPEND_COMPACTION.md:20`、`:36`；`tests/append-before-compact.test.ts:556`）。

什么时候退化成"重写成一段"（rebase）：链本身超过 `window/8`，或估算总上下文超过 `window/2`，且能省下够多的 token。阈值写死在 `decideChainRebase`（`src/core/compaction-chain.ts:244-249`、`:257-288`），策略说明见 `docs/APPEND_COMPACTION.md:28-32`。
显式 `/blackhole` 强制 rebase（`src/core/compaction-chain.ts:268-270`；`src/hooks/before-compact.ts:1181`）。

它自己承认的边界：append 只保证前缀字节更长，不保证 provider 命中缓存，也不减少逻辑上下文（`docs/APPEND_COMPACTION.md:28`）。
测试把这条件钉死：连续三次压缩后 provider 看到的前缀完全一致（`tests/append-before-compact.test.ts:310`），并且自动压缩追加、显式命令重写（`:255`）。

### 6. 触发策略与预算

阈值解析有明确优先级，每层只在自己有效时生效（`src/om/model-budget.ts:91-117`）：
1. `compactAfterTokens` 固定值
2. `compactAfterRatio` × 窗口
3. 窗口减 `compactReserveTokens`
4. 预设曲线（默认档位）

预设曲线是分段线性的锚点表：32k 窗口取 0.9，131k 取 0.8，262k 取 0.7，1M 取 0.4（`src/om/model-budget.ts:32-39`）。128k 窗口插值后约 0.803，即约 10.3 万 token 触发。
窗口来源依次是配置覆盖、模型注册表、128000 兜底（`src/om/model-budget.ts:203-217`）。
触发时机有两条路：`agent_end`（跑完再压）和 `turn_end`（跑一半就压，默认关）（`src/om/compaction-trigger.ts:171-192`；`docs/mid-run-compaction.md:17-20`）。
`agent_end` 那条要等真正空闲才调 `ctx.compact()`，因为该 API 内部会 abort 当前运行。实现是 setTimeout(0) 后每 200ms 轮询 `ctx.isIdle()`（`src/om/compaction-trigger.ts:524-575`）。新的一轮 `agent_start` 会取消等待（`src/om/compaction-trigger.ts:146-150`）。

token 怎么算：优先用最近一条可信 assistant 消息里的真实 usage，再加上它之后条目的估算值；失败或没有 usage 才退回纯估算（`src/om/ledger/progress.ts:305-328`；`src/om/tokens.ts:38-53`）。CJK 按 1 字 1 token 修正，避免 `chars/4` 低估三倍（`src/om/tokens.ts:18-21`）。

热区策略差别很大。`tailBehavior` 有三档，外加一个独立压力开关：

| 配置 | 保留什么 | 有 token 预算吗 | 证据 |
| --- | --- | --- | --- |
| `minimal`（默认） | 最后一条 user 消息起的整段 | 没有 | `src/hooks/before-compact.ts:352-382` |
| `pi-default` | pi 自己按 `keepRecentTokens` 切的点 | 有，pi 给 | `src/hooks/before-compact.ts:279-291` |
| `unobserved` | 已观察覆盖之后的原始消息，回退到完整 user 轮边界 | 有，容量校验 | `src/hooks/before-compact.ts:192-238` |
| `contextPressureFallback: "vcc"` | 往前推切点，直到尾部满足 `keepRecentTokens` 且摘要加尾部不超容量 | 有 | `src/core/context-pressure.ts:34-58` |

工具输出预算：保留区里超预算的工具输出被替换成一句 `recall #N` 指针，指针和省略清单冻结进压缩 `details`（`src/core/tool-output-budget.ts:33-34`、`:96-118`；`src/hooks/before-compact.ts:1000-1007`）。默认预算是 20000 token（`src/core/unified-config.ts:327`）。这个裁剪只在压缩时定一次，平时不改（`tests/compaction-context-hook.test.ts:184`）。

### 7. 摘要与模型调用

压缩摘要完全确定性，没有模型调用。`compile()` 把新窗口抽出的段落和上一份摘要合并，再去掉旧的记忆段和召回说明，最后加一句召回提示（`src/core/summarize.ts:486-502`）。召回提示是写死的文案，指向 `recall` 工具（`src/core/format.ts:51-54`）。
记忆工人才调模型，而且是自己发请求，不走子代理扩展：
- 每个工人用 pi-agent-core 的 `agentLoop`，带自己的工具 schema（`src/om/agents/observer/agent.ts:17`、`:31-32`）。
- 模型按"阶段主模型 → 阶段回退列表 → 基础配置模型 → 会话模型"顺序挑（`src/om/runtime.ts:730-738`、`:745-765`）。会话模型默认不参与，因为会烧主模型 token 并打断它的缓存（`src/core/unified-config.ts:312-316`；`README.md:191`）。
- 触发阈值：观察 15000 token，反思 25000 token（`src/core/unified-config.ts:331-332`）。
- 自定义 provider 通过 `Symbol.for` 全局 Map 桥接，因为工人是 jiti 加载的另一份 pi-ai 实例（`index.ts:35-47`；`docs/architecture.md:211-220`）。

失败兜底分三层：
1. 压缩层：摘要和记忆都空、或链结构坏了，就让位给 pi 的 LLM 摘要器，或退回 v1 全量摘要格式（`src/hooks/before-compact.ts:1138-1146`、`:1211-1215`、`:1157`）。
2. 失败可见性：`session_compact_failed` 里清 in-flight、提示 overflow 重试、区分是谁的失败（`src/hooks/compact-failed.ts:105-158`）。
3. 工人层：任一阶段失败就跳过后续阶段，下次 `agent_start`/`turn_end` 整体重试，30 秒内不重复打同一堵墙（`README.md:236`；`docs/architecture.md:34`）。

没有"专门摘要模型"这个设置。文档明确说 pi 侧不存在，上游提案被拒（`docs/CONFIG.md:133`）。我核对了本机 pi 1.8.0：compaction 设置只有 `enabled`、`reserveTokens`、`keepRecentTokens`、`modelOverrides`，没有模型字段（本机 `node_modules/@earendil-works/pi-coding-agent/dist/core/settings-schema.d.ts:6-17`）。所以后台模型写摘要这件事，扩展必须自己发请求。

### 8. 和 /tree 的关系

它没有注册 `session_before_tree` 和 `session_tree`。20 处注册里没有这两个事件。
对齐分支靠的是每次现读：`context` 钩子拿 `ctx.sessionManager.getBranch()`，只在当前分支上找最新 compaction 条目并重建链（`src/hooks/compaction-context.ts:21-23`；`src/core/compaction-chain.ts:318-366`）。分支换了，链自然跟着换，不需要额外状态。
状态存在分支里，不存进程内存：分段细节写在 compaction 条目上，记忆写在 custom 条目上，所以重启、resume、切分支都能重建（`src/details.ts:1-6`；`src/om/ledger/types.ts:9-14`）。
召回有分支范围的概念：默认只搜当前 lineage，`scope:"all"` 才查整个会话（`src/core/lineage.ts:10-27`；`src/tools/recall.ts:475-477`；`docs/recall.md:82`）。
局限：记忆投影只读当前分支的条目（`src/hooks/before-compact.ts:1039`），切到别的分支后看不到别处的记忆；分支摘要完全交给 pi，它不接管。

### 9. 维护状态与工程坑点

活跃度：310 star、56 fork、2 个 open issue、63 个已关闭 issue。提交按月的分布是 5 月 86、6 月 44、7 月 39、8 月 138、9 月 202、10 月 148、11 月 84。主要作者 1 人（629 次提交），其余是零星贡献和 dependabot。
测试：189 个 `tests/` 文件加 14 个同目录测试，静态统计 3188 个 `it`/`test` 用例。CI 依次跑 install、build、tarball 检查、typecheck、lint、test、format check（`.github/workflows/ci.yml:23-30`）。
近期 issue 集中在压缩正确性：#215 未观察尾导致摘要翻倍直到爆窗、#216 无表头摘要丢 transcript、#219 单用户提示的自主长跑无操作压缩循环，三个都在 0.5.20 修掉（`CHANGELOG.md:14-20`）。
其他真实踩坑：状态栏定时器读失效 ctx 直接崩掉 pi（#193）、测试套件删真实 `~/.pi/agent`（#202）、RPC 客户端把 mid-run 压缩当手动从而提前结束回合（#150）。
功能面过大的代价写在代码里：mid-run 压缩要识别并 patch 宿主的 `compact()` 内部形状，pi 一改就得跟（`docs/mid-run-compaction.md:48-56`），默认值也被作者翻回 `off` 两次（`docs/mid-run-compaction.md:42`；`src/core/unified-config.ts:329`）。
文档和代码有对不上的地方：`docs/architecture.md:137` 说"注册 5 个钩子"，实测 20 处注册、9 个事件。
启动成本：作者自己的基准里这个扩展 import 444ms 加 factory 554ms，接近 1 秒（`docs/FACTORY_HANDOVER.md:38-50`，实测行在 `:43`）。
它会改系统提示词：注册 `recall` 工具时带了 `promptSnippet` 和 `promptGuidelines`（`src/tools/recall.ts:429-434`），这两项按 pi 文档会进系统提示词的 tools 段和 rules 段（本地 `docs/extensions.md:1590`、`:2201-2205`）。也就是说它的提示词不是零改动。

### 10. 对照 pi-download-more-ram 的 4 条需求

| 我们的需求 | blackhole 现状 | 能借的 | 必须自己做的 |
| --- | --- | --- | --- |
| 只在 128K 水位线触发，平时完全不改会话 | 事件驱动，128k 窗口约 10.3 万触发；没有可投影内容时 `context` 返回 undefined | "无内容就不返回"的零改动契约；阈值每次现算，换模型自动跟 | 用固定 128K 而不是比例曲线 |
| 压缩只含消息、思考、工具调用，系统提示词不动 | 压缩层只换 messages，确实不碰系统提示词；但 `recall` 工具的 snippet/guidelines 进了提示词 | 用 `context` 改消息、用 `session_before_compact` 定切点，都不必动提示词 | 复用 pi 自带 `read` 读本地原件，就不加工具声明，提示词真正零改动 |
| 热区 token 预算 + 轮次预算；大工具调用和早期小阶段交后台大模型写总结，附本地原件路径 | 默认轮次=1、无 token 预算；token 预算要另开 `contextPressureFallback`；摘要不用模型；原件不落本地；召回复用自定义工具 | 不可变分段 + 可变尾部的三段结构；工具输出替换成 `#N` 指针的思路；只在压缩时冻结预算 | 后台模型调用、本地原件落盘、提示词模板、失败降级都要自己写 |
| 适配 `/tree` | 没有 tree 钩子；靠每次 `getBranch()` 现算 + 分支内持久化对齐 | 状态存分支条目（compaction details、custom entry），不存进程内存 | pi 1.8.0 有 `session_before_tree`/`session_tree`，要不要接、怎么处理跨分支原件目录，得自己定 |

## 未决

1. 没跑它的测试套件。克隆里没有 `node_modules`，装依赖超出本次改动范围。3188 是静态计数，不是通过数。
2. `_repos` 忽略规则已确认：根 `.gitignore:17` 的 `_repos/` 命中克隆目录（`git check-ignore -v` 输出 `.gitignore:17:_repos/`）。本轮 `git status --porcelain` 只有 `.tmp/` 和 `packages/pi-download-more-ram/` 两条未跟踪项，没有已跟踪文件被改。`packages/pi-download-more-ram/` 在本次调研前就已是未跟踪状态。
3. append 模式的真实缓存命中率没有公开数据。作者只承诺前缀字节可保，不承诺 provider 命中（`docs/APPEND_COMPACTION.md:28`）。要证实得在真 provider 上比 `cache_read` 数字，这需要真实会话和配额。
4. "后台大模型写摘要 + 本地原件 + pi 自带 read"这条路线在 blackhole 里没有对应实现，不能直接抄。摘要提示词、失败重试、和当前回合的并发关系都没实测数据。
5. pi 1.8.0 有 `context_edit` 条目，可以对单条消息做省略或替换并持久化（本机 `docs/session-format.md:235`、`docs/extensions.md:733`），blackhole 完全没用。我们的"改写历史消息"要不要改用它，得先做小实验对比。
6. 后台摘要模型的选型、计费、并发和超时策略都没定。pi 1.8.0 的 compaction 设置里没有摘要模型字段，跨 provider 的调用只能扩展自己负责（本机 `dist/core/settings-schema.d.ts:6-17`）。
7. 记忆层到底值不值，作者自己说没评测过，issue #197 里也有人怀疑（`README.md:9-11`；`k0valik/pi-blackhole#197`）。我们设计时不要把"这样更聪明"当既定事实。
