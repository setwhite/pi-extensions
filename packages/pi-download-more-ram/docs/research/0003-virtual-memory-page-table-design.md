# 虚拟内存模型到 LLM 页表设计

本文把 OS 虚拟内存模型推到 LLM 上下文的页表数据结构。压缩路线的实测数据见 [0001-context-compression-benchmarks.md](0001-context-compression-benchmarks.md)，记忆系统的同口径原表见 [0002-agent-memory-systems-benchmarks.md](0002-agent-memory-systems-benchmarks.md)。本文只借用这两篇的结论，不重复数值。

## 结论

1. 五个 OS 概念能一一对应到 LLM 上下文管理：物理内存、磁盘、页表、常驻页、缺页与抖动。
2. 四个裂缝决定页表不能照抄 OS：寻址靠意图而非地址、上下文只追加不易改写、状态不止两态、缺页会装作记得。
3. 设计要落成四条硬约束：存储层与提示词视图分离、双层页表防膨胀、三态温页、程序写死的硬锚点加显式缺失清单。
4. 前缀冻结、尾部追加优先，到水位线再分段整理，以此保护 Prefix KV Cache。
5. 冷页检索用三视图混合索引：精确符号、词法全文、语义向量。

## 依据

### 相通的 5 个概念

| OS 机制 | LLM 对应 | 对设计的约束 |
| --- | --- | --- |
| 物理内存 RAM | 活跃上下文窗口 | 窗口内 token 才是当轮可见集，同样受局部性支配 |
| 磁盘 Swap | 完整无损的历史存储 | 换出不销毁，避免有损压缩丢掉精确行号或配置值 |
| 页表 Page Table | 常驻目录索引 | 记录每页在窗口还是在磁盘，页表自身必须极薄 |
| 常驻页 Pin / mlock | 永不换出的核心上下文 | 系统指令、用户硬性约束、当前任务状态常驻 |
| 缺页中断与抖动 | 工具换入与反复搬运 | 缺细节时调用工具换入；高频页刚换入又换出会抖动 |

### 4 个本质裂缝

| 裂缝 | OS 的做法 | LLM 的处境 | 设计对策 |
| --- | --- | --- | --- |
| 寻址方式 | CPU 靠精确地址找页 | 模型靠模糊意图找页 | 页表带语义提示，让模型一眼看出现在缺哪页 |
| 可改写性 | RAM 可原地改 | 上下文像带缓存的只追加磁带，改中间历史会让后续 Prefix KV Cache 全部失效 | 冻结旧分段前缀，改动追加尾部，到水位线再分段整理 |
| 状态数 | 在窗口或在磁盘，两态 | 可以看半压缩的温页继续干活 | 分成原文热页、提炼温页、磁盘冷页三态 |
| 缺页后果 | 缺页一定停下来要 | 缺页会装作记得，编造变量名、版本号或报错原因 | 页表要醒目，并用显式清单列出被换出的精确细节 |

裂缝 4 的代价在压缩评测里有直接对应：把未解决问题写成已解决这类状态扭曲，是压缩后续作失败的主因，见 [0001-context-compression-benchmarks.md](0001-context-compression-benchmarks.md)。

### 双层页表

L1 是段目录，按子任务或阶段归组，常驻一行。每行只放段 id、标题、页数、活跃标记与 token 预算。

L2 是页表项，只展开当前活跃段。旧段折叠回 L1，需要时再展开。

单层页表会随会话线性膨胀，最终吃掉窗口预算。分层后，页表自身的开销由段数决定，不再由页数决定。

### PageTableEntry 字段

#### 寻址与层级

| 字段 | 取值示例 | 作用 |
| --- | --- | --- |
| id | p014 | 页的稳定标识，供模型与工具共同引用 |
| segmentId | seg03 | 归属段，决定折叠与展开粒度 |
| swapRef | storePath, turnRange, tokens | 冷页在外部存储的位置、轮次区间与原 token 数，用于按需回读 |

#### 驻留状态与防抖动

| 字段 | 取值 | 作用 |
| --- | --- | --- |
| tier | pinned, hot, warm, cold | 对应常驻、原文热页、提炼温页、磁盘冷页 |
| status | open, verified, failed, superseded | 页内结论的当前状态 |
| supersededBy | p021 | 指向替代页，防状态扭曲与冲突污染 |
| faultCount | 3 | 该页被换入的次数 |
| lastFaultTurn | 42 | 最近一次换入的轮次，高频换入的页自动升级以防抖动 |

#### 程序确定的硬锚点

| 字段 | 取值 | 作用 |
| --- | --- | --- |
| kind | tool_out, file_read, diff, error, decision, rule | 页的来源类型 |
| anchors | files, symbols, command, exitCode | 精确路径、符号、命令与退出码，供检索与校验 |

锚点由程序写入，不交给模型改写。交给模型改写会漂移，而 Artifact 追踪正是压缩类方案的共同短板，见 [0001-context-compression-benchmarks.md](0001-context-compression-benchmarks.md)。

#### 语义线索与缺页触发器

| 字段 | 约束 | 作用 |
| --- | --- | --- |
| gist | 不超过 25 词的一句话结论 | 温页的最小可读表示，让模型判断当下是否够用 |
| omittedOnDisk | 显式列出被换出的精确细节，如 420 行堆栈、完整 diff、环境变量值 | 对抗缺页幻觉，让模型知道该回读什么 |

### 文本目录渲染

内部存储保留完整元数据与冷页引用；渲染给模型的是极薄文本目录，只含 id、gist、anchors 摘要、状态与回读入口。

示例：

```text
[seg03] 修复 ci 缓存键冲突 (pinned, 3 pages, 1.2k tok)
  p014 hot    open      gist: 缓存键缺 lockfile hash，已改 workflow
            anchors: files=.github/workflows/ci.yml symbols=setup-pnpm
  p015 warm   verified  gist: 本地复现通过，exitCode=0
            anchors: command=pnpm build exitCode=0
  p016 cold   open      gist: 全量日志，未读完
            omittedOnDisk: 420 行构建堆栈, 完整体检输出 8.4k tok
            swapRef: store/sess-7b/seg03/p016.jsonl turns 118-131
```

目录不渲染全文。需要细节时，模型按 id 回读或调工具重取。

### KV Cache 保护

三条规则：

1. 旧分段前缀冻结，新增内容追加尾部。
2. 到达水位线才做一次分段整理，把最旧整段压成 L1 的一行加磁盘引用。
3. 整理动作与正常对话轮次分开，避免每轮重写前缀。

缓存失效的代价见 [0001-context-compression-benchmarks.md](0001-context-compression-benchmarks.md) 的 KV Cache 小节。

### 三视图检索

冷页检索走三路混合：精确符号与路径匹配、词法全文搜索、语义向量检索。三路结果融合后取 top-k，回填为 warm 页。

三视图的做法参考 SimpleMem 的混合索引，见 [0002-agent-memory-systems-benchmarks.md](0002-agent-memory-systems-benchmarks.md)。

### 页表预算

页表本身也占窗口。它的 token 预算必须单独记账，并与正文预算分开。记忆系统横评里各方法的每查询 token 列可作为量级参考，见 [0002-agent-memory-systems-benchmarks.md](0002-agent-memory-systems-benchmarks.md)。

## 未决

- status 的四个取值是否够用，是否需要 stale 或 blocked。
- supersededBy 的链深上限与折叠阈值没有实测数据。
- gist 的 25 词上限只是经验值，未验证更短或更长是否更好。
- 三视图的融合权重与是否加 rerank 未定。
- 页表的 token 预算上限未定，缺少与任务成功率的权衡数据。
- 以上全部为设计推导，没有端到端原型与对照实验。
