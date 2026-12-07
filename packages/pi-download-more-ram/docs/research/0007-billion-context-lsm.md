# billion-context 的 LSM 分层压缩调研

调研对象：[ranxianglei/billion-context](https://github.com/ranxianglei/billion-context)，v0.1.219，HEAD `a87b70e`（2026-12-07），内核 `acp-kernel` 0.0.226，论文 Preprint v0.2（2026-09-07）。
源码克隆：[billion-context](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/_repos/billion-context)。
论文：[paper/model-driven-incremental-hierarchical-compression-...md](file:///C:/Users/Charles%20Liu/Desktop/pi-extensions/packages/pi-download-more-ram/_repos/billion-context/paper/model-driven-incremental-hierarchical-compression-training-free-multi-generational-context-management-for-long-lived-coding-agents.md)，下文简称 `paper`。
路径都相对克隆根，`:行号` 指该行。

本文只补 0001–0006 没覆盖的外部事实。页表与三态页设计见 [0003](0003-virtual-memory-page-table-design.md)，pi 的压缩写入面见 [0006](0006-pi-runtime-capabilities.md)，追加式分段见 [0005](0005-pi-blackhole-engineering.md)。

## 结论

1. 主体是一个人加一群 agent，不是机构。作者 ranxianglei（冉祥磊），2026-08-06 建仓，4 个月 10,562 次提交、4,251 个 PR。论文是仓库里的 markdown，没上 arXiv，没有同行评审。

2. 跟 LSM 树只有比喻关系。代码里没有 MemTable、WAL、SSTable、层容量比例、压缩调度器、tombstone 表。`kernel/README.md:7` 自称 "3-tier LSM-tree context compression"，实际结构是：原始消息留在宿主 append-only 会话日志，摘要是状态里的 JSON 块，tier 1/2/3 是三档手写保真度。

3. 它回应"压缩 1、压缩 2、压缩 3"的办法只有一个：每轮只压增量，旧摘要不重写。信息保留率因此恒为 ρ₁≈1/8，不随轮次衰减。一次性压缩按 ρ^k 几何衰减。这一条最值得抄。

4. 分层是逐级、同类、模型执行。tier N+1 只能吃 tier N 的块，区间里混进的高 tier 块会被自动拆出并保持可见。consumed 块只置 inactive，不删除，谱系留在 `directBlockIds`，任何块都能单独 restore。

5. 防传话失真靠提示词四件套：高层尺寸目标（T2 每源块 50–150 token，T3 30–60）、`Open objectives` 逐字携带、`[SUPERSEDED]`/`[OBSOLETE]` 单行标记、跨块同主题合并。全是提示词约束，没有代码不变量兜底。

6. 冲突与推翻没有数据结构。只有四种删除语义：consumed 块置 inactive、`retired` 不渲染但仍可 restore、`deadRefs` 标记不可达引用（消息重现自动解除）、`acp_rewrite` 改写摘要并留一步回滚。"旧结论被推翻"只能靠摘要里的一行标记。

7. 读路径没有页表。索引就是渲染进上下文的摘要块，加每条消息的 `<acp>` ref。找回靠 `search_context`（BM25/hybrid，扫摘要与原文）→ `decompress(blockId)`，或 `decompress({toFile})` 写盘再读。

8. 论文说"压缩不失效前缀"，代码注释里有反例。一次真实回归是：锚点按 `effectiveMessageIds` 算会把摘要插到很早的位置，折叠后前缀命中塌到约 11K 的不变头。修法是按 `directMessageIds` 锚定，并钉死首条用户消息。

9. 实测数据有，要按口径读。18.76B 累计输入、174,327 次调用、4.5 个月、204,800 窗口零越界，是观测。"省 31–54% token"只来自 qwen3.8-27b、65,536 窗口、3 个种子的对照实验，而且那一轮从未触发 tier-2。

10. "第三方评测"不成立。1,500 题报告放在作者自己仓库，没写评测人，没写日期，full 基线在 1.48M 题上 199/199 崩掉。数字本身有用：长文逐字检索 bc 是 27.00%，full 是 69.00%。这就是能力边界。

11. 社区反馈集中在三条：压缩太频繁、缓存命中率下降、模型反复回读导致任务跑不完。三条都打在我们的假设上。

12. 对我们最硬的反证在论文里：作者自己写 "models at this scale do not spontaneously use recovery tools"，restore 只在被明确要求时发生。V1 假设"模型按路径自己回读"，目前没有证据支持。

13. V2 该抄追加式摘要链与稀有 tier-2，不该抄 LSM 存储引擎。具体见依据第 12 节。

## 依据

### 1. 主体、时间线与维护状态

| 项 | 值 | 来源 |
|---|---|---|
| 仓库 | `ranxianglei/billion-context` | https://github.com/ranxianglei/billion-context |
| 建仓 | 2026-08-06T08:27:34Z | GitHub API |
| 最新版本 | v0.1.219，2026-12-06 | Releases API |
| 提交 / PR | 10,562 / 4,251 | Commits Link 头、Search API |
| Star / Fork | 9,138 / 739 | 仓库 API，2026-12-07 |
| Issue | 打开 1,110，已关 2,952 | Search API，2026-12-07 |
| npm 下载 | 近 30 天 3,876,687，近 7 天 1,024,215 | npm registry API |
| 许可 | 仓库字段 NOASSERTION；内核 MIT 加一条署名要求 | 仓库 API；`kernel/README.md:323` |
| 作者 | 冉祥磊（Xianglei Ran），单作者 | 论文首部 |

发布节奏极快。可查到的最近 100 个 release 里，最早是 v0.1.120（2026-09-18），最新是 v0.1.219（2026-12-06）。3 个月至少 100 个版本。
npm 下载量被这个节奏放大。linux.do 上有用户点破："实际上是一天发好几个版本，每个版本叠加下载量才这么高"（[话题 3070178](https://linux.do/t/topic/3070178) 第 19 楼）。

Issue 数是开发日志，不是故障数。作者习惯给每个 PR 配一个同名 issue（2026-12-07 的前 15 条里成对出现），所以 1,110 个打开项里大部分是待办与追踪。真实用户报的 bug 也有，例如 2026-12-07 的 `[Bug][pi][0.1.218] 编址标签 ref 写成占位符 p 且未闭合`（keveon）与 `pi: 新会话首个请求被误判为 anthropic lane`（flyhigao）。

近似项目逐一核过，不存在张冠李戴：

| 名字 | 是什么 | 关系 |
|---|---|---|
| [ranxianglei/billion-context-pi](https://github.com/ranxianglei/billion-context-pi) | 2026-07-31 建仓，297 star | 前身，pi 原生插件。仓库描述写 "稳定可用 Use billion-context instead" |
| [ranxianglei/acp-kernel](https://github.com/ranxianglei/acp-kernel) | 2026-07-31 建仓，58 star，最后推送 2026-11-15 | 独立内核仓。主仓 `kernel/` 同源 |
| The Road to a Billion-Token Context | ACM 论文 + [HN 讨论](https://news.ycombinator.com/item?id=47981227) | 无关。讲长窗口模型，不讲压缩插件 |
| Disco / BVLSM 等 | 数据库 LSM 索引与写优化论文 | 无关。没提 LLM 上下文 |

论文性质要看清。标题是 *Model-Driven Incremental Hierarchical Compression*，标注 "Preprint v0.2 — 2026-09-07"，没有 arXiv 编号，检索不到投稿记录。作者自己给每条断言打了 `[V]`（生产日志验证）/ `[A]`（分析或模拟）/ `[P]`（计划中）标记，附录 B 是完整的 claims register（`paper:311`）。这套自我标注比多数项目诚实，但它仍然是作者自评。

### 2. 工程形态：不是扩展，是代理

它默认不是 pi 扩展。README 的定位句是 "sits between any agent and its model API, rewriting Anthropic/OpenAI streams"。pi 车道也要拉起代理：插件启动时 spawn 自己的 proxy，再 patch `globalThis.fetch`，把模型请求改写到 `<proxy>/bili/<upstream>`（`src/agent/pi-native.ts:1-16`）。

代价写在 README 里：证书 MITM（`README.md:261`），默认无鉴权（`README.md:525`），需要往系统提示词常驻一段 doctrine，还要注入 4 个工具（compress / decompress / search_context / acp_status），可选再加 acp_retrieve、acp_retire、acp_restore、acp_rewrite。

这跟我们的两条不变量正面冲突：系统提示词零改动、不注册工具（见 [ARCHITECTURE](../ARCHITECTURE.md) 第 4 节、[ADR 0002](../adr/0002-local-cold-pages-without-custom-tools.md)）。它必须改提示词才能工作，我们不打算改。

### 3. 数据模型，与 LSM 词汇的逐项对照

`CompressionBlock` 的字段（`kernel/src/types.ts:68-108`）：

| 字段 | 含义 |
|---|---|
| `tier` | 1 / 2 / 3，手写三档 |
| `summary` | 模型写的摘要，唯一进上下文的部分 |
| `directMessageIds` | 本块直接折掉的消息 |
| `effectiveMessageIds` | 传递闭包，覆盖所有祖先折过的消息 |
| `directBlockIds` | 本块消费掉的块，谱系 |
| `survivedCount` / `generation` | 活过几轮，young/old 标签 |
| `active` / `retired` | 是否渲染；是否退出常驻视图 |
| `previousSummary` | 上一次 rewrite 的旧文本，只留一步 |

对照 LSM 词汇，能对上的只有形状：

| LSM 概念 | 这里的对应物 | 差在哪 |
|---|---|---|
| WAL | 宿主 append-only 会话日志（pi session log、代理的 SQLite） | 不是它自己的，不重放、不校验 |
| MemTable | 最近没压的原始消息，留在渲染视图尾部 | 没有内存索引，没有刷盘动作 |
| SSTable | 状态里的 block 数组（JSON），持久化交给宿主 | 不可变的是摘要文本，不是文件 |
| Level | tier 1/2/3 | 固定三档，没有容量比例、没有 fan-out |
| Compaction | 模型调 `compress` 折 bN..bM | 不是后台调度，不按大小触发 |
| Tombstone | `retired` / `deadRefs` | 只在引用层，不在事实层 |
| Key | `mNNNNN` ref | 单调分配，永不复用 |

所以准确说法是"形似 LSM 的分层摘要"，不是 LSM 引擎。`paper:29` 自己写的是 "an LSM tree over summaries"，谈的是写放大式的分层思路。

### 4. 触发：需求侧门控，不是填充比

常规 nudge 要过两道门，tier 质量路径不受填充门约束：

| 门 | 默认值 | 位置 |
|---|---|---|
| 最低填充 | `minContextLimitPct: 0.45`，只管常规 nudge | `kernel/src/config.ts:11` |
| 增量门槛 | `growthFloor: 50000`，有待处理 nudge 时减半 | `kernel/src/config.ts:16`；`kernel/src/compress.ts:2357-2380` |
| 有效下限 | `max(minGrowthFloor 20000, 0.45 × 门槛) ≈ 22.5K` | `kernel/src/config.ts:18-19` |

tier 触发走 token 质量，`kernel/README.md:271` 明写 "no usage gate"：tier-2 要求待压质量达到增长门槛的 1.5 倍（默认约 75K），且要压过下层。块计数路径默认等于关（`tier2Trigger: 1000`、`tier3Trigger: 2000`），`kernel/README.md:271` 明说 "Block COUNT is not a need signal"。

紧急档在 0.95 注入，硬截断阈值也是 0.95（`kernel/src/config.ts:31`）。

nudge 文本只给候选区间的条数、token 数和 tool/text 构成，不给上下文填充百分比（`kernel/src/nudge-text.ts:220`）。论文的第四条机制专门解释这一点：告诉模型"用了 20%"，它会觉得还很健康而拒绝压缩（`paper:124`）。

压缩成功后清空增长基线，否则下一轮立刻再触发（`kernel/src/compress.ts:987-991`）。模型可以拒绝压缩，生产日志里 22% 的有效压缩发生在没有 nudge 的回合（`paper:110`）。

### 5. 分层合并的代码路径

升层规则只有一行：

```ts
const outputTier = isBlockBoundary
  ? (Math.min(3, targetTier + 1) as CompressionTier)
  : 1;
```

见 `kernel/src/unit-projection.ts:248-250`。意思是：折消息区间产出 tier-1；折块区间才升一层，且封顶 3。

同层才合并。consumed 集合过滤条件是 `block.active && block.tier === targetTier`（`kernel/src/unit-projection.ts:262-266`）。区间里混进更高 tier 的块不会被一起吃，而是自动拆出、保持 active，并给出一条警告（`:278-293`）。

消费不删除。新块记下 `directBlockIds`，被消费的块只置 `active = false`（`kernel/src/compress.ts:2042-2064`）。能否恢复要先看有没有活跃祖先压着，检查沿 `directBlockIds` 向上走（`kernel/src/decompress.ts:35-58`）。retired 块拒绝被再次消费（`kernel/src/compress.ts:1880-1896`）。

所以"压实"发生地在模型的 tool call 里，不在引擎里。引擎只做三件事：算 outputTier、校验区间、维护血缘。nudge 到点时会提示一句"现在可以把 b3–b9 折成一层"（`kernel/src/compress.ts:305-320`），仅此而已。

实际频率很低。Pi 宿主 1,711 个块里，tier-2 只碰过 60 个，3.5%（`paper:200`）。对照实验从头到尾没有触发过 tier-2（`paper:242` 明写 "No round exercised tier-2+ compression"）。

文档与代码已经漂移。`kernel/DESIGN.md:115` 与 `kernel/README.md:211` 都写有一个 `merge-blocks` 节点，负责把 old 世代块批量合并；实际 pipeline 的节点清单里没有它（`kernel/src/compress.ts:1215-1649` 的 `name:` 列表），仓里也搜不到 `mergeMarkedBlocks` / `collectOldGenBlocks` 的实现。自动批量合并只存在于文档和论文里。

### 6. 防传话失真：四条提示词规则

高层压缩最容易把细节磨掉。它的对策全写在提示词里（`kernel/src/compression-rules.ts`）：

| 规则 | 位置 | 作用 |
|---|---|---|
| 记录的是过去，不是当前指令。标题写 `TASK AS OF THIS BLOCK` | `:46` | 防止后续模型把历史任务当新指令重跑 |
| `Open objectives` 逐字携带原始 ref | `:58` | 未完成项是最后丢、最先恢复的东西 |
| 被取代的内容只留一行 `[SUPERSEDED by ...]` 或 `[OBSOLETE: ...]` | `:97` | 删细节，留墓碑与理由 |
| T2 每源块 50–150 token；T3 每源块 30–60 token，只留 subject + outcome | `:116`、`:152` | 用尺寸上限强制丢弃过程 |

还有一条工程约束值得单独记：MEDIA REFS 由程序追加，不交给模型（`kernel/src/compress.ts:2005-2015`）。理由写在注释里，"never model discretion"，模型在 wire 上看不到 URL part，让它写就会丢。同理，被消费块的媒体引用会随血缘一路带上去。

规则能被遵守多少，有生产抽查：KEEP 类标记的出现率是精确值 93%、消息 ref 47%、带行号路径 39%、函数签名 16%（`paper:200`）。行号路径只有四成，说明提示词约束确实会漏。

### 7. 冲突、推翻与删除语义

它没有事实层的 tombstone。有的只是四种"看不见"：

| 机制 | 语义 | 位置 | 可逆 |
|---|---|---|---|
| `active = false` | 被上层消费，不再渲染，仍可 decompress | `kernel/src/types.ts:80-82` | 是，沿血缘 |
| `retired` | 退出常驻视图，不进 nudge 目标，不能被折 | `kernel/src/types.ts:96-103` | 是，`acp_restore` |
| `deadRefs` | 引用已被宿主改写或丢弃，compress 拒绝该区间；消息重现自动解除 | `kernel/src/types.ts:418-427`；`kernel/src/compress.ts:470-495` | 是，自动 |
| `previousSummary` | rewrite 前的旧摘要，只留一步 | `kernel/src/types.ts:104-108`；`kernel/src/compress-tools.ts:419-425` | 一步 |

"新结论推翻旧结论"不在这套机制里。它靠提示词要求模型在被取代的条目上写一行 `[SUPERSEDED]`，然后靠下一次 T2/T3 蒸馏把细节丢掉、只留标记。没有程序校验，也没有冲突检测。

`src/conflict-watch.ts:1-10` 那个"冲突账本"是另一回事：它记录别的压缩器（第三方插件、宿主原生压缩）动过这段对话，用于诊断双重压缩，不处理事实矛盾。

### 8. 读路径

没有页表。索引就是上下文本身：每条消息文本上带 `<acp>m00123</acp>`，每个活跃块的摘要渲染成一条消息。模型要找回，只能靠这两个句柄。

三条找回通道：

| 通道 | 做什么 | 位置 |
|---|---|---|
| `search_context` | 对块摘要与原始消息做 BM25 / hybrid 检索，带 role 权重（user 1.5、tool 0.6），命中给出 ref 与所属 blockId | `kernel/src/search/SEARCH.md:1-40` |
| `decompress({blockId})` | 原文回到上下文，块置 inactive | `kernel/src/decompress.ts` |
| `decompress({blockId, toFile})` | 原文写到磁盘路径，上下文不动，模型自己读文件 | `src/decompress-shared.ts:114-150` |

第三通道跟我们最像：写盘、给路径、让模型读。差别是它按需写，我们在压缩时就把原件写好。

原文不丢还有一层保障：CCR content store 按 sha256 内容寻址，append-only，first write wins，ref 永不复用（`kernel/src/content-store.ts:1-45`）。大工具输出折掉时，原文进 store，占位符里留 head 与 `acp_retrieve` 句柄。

### 9. 前缀缓存与成本

代码里有三处专门为前缀稳定做的妥协：

1. 首条用户消息永久钉住，摘要不得插到它前面。注释直说这条钉住的是 "provider prefix-cache head"（`kernel/src/prune.ts:488-517`，契约写在 `kernel/DESIGN.md:263`）。
2. 锚点找不到对应消息时，停在最新一条 user 消息之前，不停在列表尾部（`kernel/src/prune.ts:123-165`）。
3. 锚点按 `directMessageIds` 算，不按 `effectiveMessageIds`。注释记录了事故现场：按闭包算会把新摘要插到很早的位置，"post-fold prefix match collapsing to the ~11K immutable head on every re-fold"（`kernel/src/prune.ts:300-310`）。

载体也为此让过步：摘要渲染成 system 会被 SGLang 拒，所以改渲染成 user 消息，位置不变，保住 head system 的字节稳定（`docs/technical-notes.md:195-215`）。

数字要对齐口径：

| 口径 | 值 | 来源 |
|---|---|---|
| 健康会话前缀命中 | 96–99%，压缩本身成本 ≤2% | `README.md:48` |
| 间隔 <2 分钟的读取份额 | 94.2%（占流量 89%） | `paper:204` |
| 主宿主混合读取份额 | 90.7% | `paper:204` |
| 第三宿主混合份额 | 88.3% | `paper:204` |
| miss 归因到新增后缀 | 16% | `paper:204` |

它明确反对异步压缩。理由是 in-band 压缩读的几乎全是缓存前缀，输出中位数只有 185 token，边际成本已接近地板；另起一个异步压缩器最多打平，还会带来过期与插入位置问题（`paper:204` 及其脚注 issue #80）。

这条论证不适用于我们的预热。预热是独立请求，不共享主会话的缓存前缀，按 fresh token 计价。我们用预热买的是"到线不阻塞"，不是省钱。两者约束不同，不能拿它的结论否掉我们的设计，但也不能假装预热免费。

### 10. 评测

生产观测（OpenCode 主宿主，2026-04-23 到 09-07）：

| 指标 | 值 |
|---|---|
| 会话 / 调用 | 4,843（917 有用量记录）/ 174,327 |
| 累计输入 | 18.76B（1.75B fresh + 17.01B 缓存读） |
| 204,800 窗口模型 | 42,986 次调用，零越界，峰值 198,628 |
| 单次压缩输出 | 中位数 185 token，97.5% ≤2K |
| 单次压缩折掉 | 中位数 2.6K token |
| 块压缩比 | 全体中位 7.9×；工具主导块 24×（p75 45×） |
| 常驻摘要 | 重载会话中位 13 块，约 70× 宏观折叠 |

来源：`paper:160-169`、`:192`、`:198-200`。这些是观测，不是对照实验。作者自己在 `:41` 划了边界：审计、合规、取证这类需要逐字历史的场景不在支持范围内。

对照实验（pilot）规模很小：qwen3.8-27b、温度 0、65,536 窗口、3 个工作顺序种子、18 个任务 × 6 轮。

| 臂 | billed token | 探针分 | 执行错误 |
|---|---|---|---|
| sliding | 9.40M ± 1.47M | 80.9% | 0 |
| deterministic | 5.07M ± 2.12M | 80.3% | 1 |
| BC-default | 4.67M ± 0.12M | 81.6% | 1 |
| BC-extreme | 5.15M ± 0.89M | 75.7% | 3 |

来源 `paper:256`。极端调优在阶段型任务上掉分 5.9 个百分点，作者据此把默认档定为稳健点。

第三方 1,500 题（`benchmarks/third-party-1500/README.md`）：

| 基准 | bc | full | 最好的 RAG 臂 |
|---|---|---|---|
| LongMemEval-S 总准确率 | 79.20% | 83.20% | 62.60% |
| ContextBench Utilized F1 | 0.3097 | 0.2928 | 0.2894 |
| MemoryAgentBench 宏平均 | 43.54% | 51.11% | 55.21% |
| MAB 逐字检索 AR | 27.00% | 69.00% | 66.33% |
| MAB 1.48M 长文 TTL | 18.58%，100% 存活 | 0.00%，199/199 崩 | 21.19% |

口径问题必须写下来："independent third-party" 只是这份 README 的自称。目录在作者自己仓库，没写评测人，没写日期，只写被测版本 v0.1.202。独立报道直接点破这一点（[The Terminal](https://theterminal.space/ai/billion-context-compression-proxy-third-party-benchmark)，2026-11-08），并指出 full 基线在 1.48M 题上必然越窗，199/199 崩不能算 bc 的胜利。

真正有价值的是逐字检索那一行。长文逐字检索从 69.00% 掉到 27.00%，这是有损摘要的结构性代价，也是我们坚持"原件落盘 + 回读"的直接理由。

### 11. 社区反馈

linux.do 三个高热度帖（2026-10 到 11）比论文更接近日常使用：

| 反馈 | 原话 | 链接 |
|---|---|---|
| 缓存率下降 | "压缩很强，我使用场景上下文长度基本保持在100k左右，但是感觉并没有节省token，因为他的压缩导致缓存率比较低" | [3242457](https://linux.do/t/topic/3242457) 第 2 楼 |
| 压缩太频繁 | "压缩过于频繁 及其浪费时间，并没有节省token" | 同帖第 7 楼 |
| 阈值看不懂 | "设置 400k 压缩，但是总是 20% 就压缩了" | 同帖第 6 楼 |
| 反复回读拖死任务 | "连续挂着跑了 3 天左右文档都没写出来，让 AI 分析了下说是一直在不断的回朔查压缩内容做 decompose" | [3070178](https://linux.do/t/topic/3070178) 第 13 楼 |
| 压缩后失忆 | "中途自动压缩过后会失忆，又要重新找回压缩的内容，这个过程中工作时间会被拉长" | [3117684](https://linux.do/t/topic/3117684) 第 2 楼 |
| 失败会撑爆 | "压缩要是出问题了会全量塞入上下文直接撑爆，导致会话不可用（遇到过几次）" | 同帖第 9 楼 |
| 卸载留残 | "卸载了dsh本身的预设全没了，压缩命令也用不了了" | 同帖第 11 楼 |

也有稳定的正面样本。dsh 用户报缓存 95–96%、上下文压在 10 万内、总消耗几亿 token（3070178 第 6 楼）；内网 128K 模型用户报缓存约 90%（第 5 楼），与论文的 88–91% 对得上。

"20% 就压缩"这条不是 bug，是设计。主力触发是增量与 token 质量，填充比只是下限门，tier 质量路径还能绕过它。用户按填充比理解配置，自然觉得它乱来。

### 12. 对照 pi-download-more-ram

先把事实摆成一张表，再谈抄不抄。

| 它的事实 | 对我们的含义 | 落点 | 结论 |
|---|---|---|---|
| 只压增量，旧摘要不重写（ρ₁ 恒定） | 我们现在每次 compaction 都把旧摘要再摘要一遍，正是 ρ^k 衰减 | V2 | 抄 |
| tier-2 只占 3.5%，pilot 从未触发 | 分层是安全阀，不是常驻流程 | V2 | 抄判断，不抄调度器 |
| 逐级、同层合并 | 跨层合并会让血缘断掉、无法逐块回滚 | V2 | 抄规则 |
| 血缘 + 可 restore | 我们的原件 + 摘要 JSON 已是等价物 | V1 已有 | 不新增 |
| `Open objectives` / `[SUPERSEDED]` 靠提示词 | 我们现在交给摘要提示词自由发挥，没有字段 | V2 | 抄成结构化字段 |
| 程序追加 MEDIA REFS，不交模型 | 我们的 `When checking {topic}, read {path}` 也该程序生成 | V1 | 抄 |
| ref + search/decompress 工具 | 我们不注册工具（ADR 0002） | 不适用 | 不抄 |
| 模型驱动触发 + nudge 注入 | 我们水位线驱动，没有额外模型回合 | 不适用 | 保持现状 |
| 锚点选近不选远，钉住缓存头 | 我们的 compaction 必然重写切点之后，只有头部可保 | V2 待测 | 部分适用 |
| in-band 压缩近乎免费 | 预热是独立请求，按 fresh 计价 | 不适用 | 另测成本 |
| 模型不主动回读，restore 只在被要求时发生 | 我们的路径指针可能没人读 | V1 风险 | 需要缓解 |

前三行是核心。它们的组合效果是：每次压缩的代价只与增量有关，与历史长度无关；每段内容一生只被折一次；早期内容的保留率停在 1/8，不会随压缩次数掉到零。我们现在的做法是把历史整体重写，第 3 次压缩之后，第 1 次压缩里的细节已经过两遍转述。

一个可以直接落地的 V2 草案，等 ADR 定稿：

1. 摘要改成追加式段链。第 N 次 compaction 的 `summary` = 前 N-1 段原文拼接 + 新段，旧段字节不动。这样连续两次 compaction 之间，摘要是共享前缀的。段头带 `generation`、时间、覆盖的 entryId 区间、页路径列表。
2. 段链只在 token 超阈值时做一次 tier-2：把最早的 K 段合成一段，写一行 `superseded` 记录，其余段不动。阈值按 token，不按段数（他们按块计数默认等于关，等于没做）。
3. 三个字段由程序生成，不交给模型：`openObjectives`（从上一版原样搬，模型只允许标记完成）、`superseded`（一条一行，旧结论 + 指向新结论）、`pages`（路径 + 主题 + token，来自落盘结果）。用他们的中位数 185 token/次估算，10 次压缩约 1.8K；到 8K 才需要一次 tier-2，约 40 次压缩。128K 水位下这是很长的会话。
4. 不建：调度器、层比例、bloom filter、WAL/MemTable 模拟、tombstone 表。他们没有，我们也不需要。

以下是过度类比，别抄：

| 说法 | 为什么不成立 |
|---|---|
| "LSM 写放大" | 他们没有写放大的问题：tier-2 只碰 3.5% 的块。抄比例是给自己造问题 |
| "用 tombstone 处理推翻" | 他们的 `retired`/`deadRefs` 只管引用不可达，不管事实矛盾。事实矛盾靠一行提示词标记 |
| "MemTable 刷盘" | 宿主日志就是 WAL，没有第二层写入缓冲 |
| "自动批量合并老块" | 文档写了，代码里没有。别按论文实现 |

## 未决

1. 追加式段链在 pi 的 compaction 语义下能不能真保住前缀。需要实测：同一会话连续两次 compaction，第二次的请求前缀能命中多少。provider 的缓存粒度未知。
2. 预热成本没有数。需要测一次 prewarm 的 fresh token 账单，与它省下的阻塞时间对比。它的"in-band 免费"论证不能替我们回答。
3. `openObjectives` / `superseded` / `pages` 的字段形状与写入者（程序还是模型）没有定。要写 ADR。
4. tier-2 阈值在我们的规模下是否需要。按 185 token/次估算 40 次压缩才碰到 8K，但真实摘要长度可能远大于中位数。
5. "模型不主动回读"是否对 pi 的默认模型成立。他们测的是 qwen3.8-27b，不是 pi 的常用模型。这条决定 V1 的指针是否有效。
6. 他们的生产数字无法复核。原始数据未公开，论文自标 [A] 与 [P] 的部分占了不少，包括 28.6B 这个招牌数字。
