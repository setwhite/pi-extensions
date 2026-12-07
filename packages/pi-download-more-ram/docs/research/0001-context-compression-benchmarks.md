# 上下文压缩与观察遮罩评测

调研范围：Agent 轨迹的压缩、观察遮罩、子任务折叠、KV Cache 影响与可逆回查。Agent 记忆系统与 OS 化分页见 [0002-agent-memory-systems-benchmarks.md](0002-agent-memory-systems-benchmarks.md)。由这些评测推出的页表设计见 [0003-virtual-memory-page-table-design.md](0003-virtual-memory-page-table-design.md)。

## 结论

1. 简单观察遮罩与 LLM 摘要打平或略胜，成本减半。复杂摘要没有换来更高解题率，反而抹平了报错信号（[Complexity Trap](https://arxiv.org/abs/2508.21433)）。
2. 省 token 不等于省时间、省钱。改写历史会击穿 Prefix KV Cache，端到端可能反而变慢（[UT Austin](https://arxiv.org/abs/2609.32961)、[Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)）。
3. 有损摘要在精确状态上掉分最狠。Artifact 追踪是三家产品的共同短板，压缩后常把未解决问题写成已解决（[Factory.ai](https://factory.ai/news/evaluating-compression)、[CompAct-Bench](https://arxiv.org/abs/2611.25673)）。
4. 可逆、指针式、外部化回查成为长程 Coding Agent 的主流范式。原文留盘，按需回读，不靠摘要记精确值。
5. 传统 prompt 词元压缩不适合 Coding Agent 轨迹。词元丢弃破坏语法、标识符与报错行号，每轮重写还会击穿缓存。

## 依据

### 观察遮罩：Complexity Trap

JetBrains Research 在 SWE-agent + SWE-bench Verified 上对比五种模型配置，并初步验证到 OpenHands。SWE-agent 单轮上下文里，环境观测平均占约 84%（~83.9%）token。

LLM 摘要会平滑掉显式的失败与报错信号，轨迹平均拉长约 15%。混合策略在观察遮罩与 LLM 摘要之上再降 7% 与 11% 的成本。

https://arxiv.org/abs/2508.21433

### 子任务折叠：Context-Folding 与 AgentFold

ByteDance Seed 的 Context-Folding 允许 Agent 分支进入子轨迹处理子任务，完成后折叠，只留一条结果摘要。配套的 FoldGRPO 用过程奖励训练这一行为。

实测为 Seed-OSS-36B，Pass@1，32K 活跃上下文预算，最多 10 个分支：

| 基准 | FoldGRPO | ReAct 327K | ReAct 32K | Standard GRPO |
| --- | ---: | ---: | ---: | ---: |
| SWE-bench Verified | 58.0 | 55.2 | 43.6 | 56.4 |
| BrowseComp-Plus | 62.0 | 47.8 | 28.6 | 56.7 |

活跃工作窗口缩到 1/10，主线程长度常压在 8K–19K tokens。https://arxiv.org/abs/2510.11967

AgentFold（AgentFold-30B-A3B）在 BrowseComp 得 36.2%，BrowseComp-ZH 得 47.3%。100 轮交互内平均上下文从 3.5k 增至 7k tokens，呈亚线性增长；第 100 轮时比同等 ReAct Agent 少约 84k tokens（约 92% 缩减），单推理实例省约 7 GB 显存。https://arxiv.org/abs/2510.24699

### 渐进异步压缩：APEC / CompactionBench

Microsoft 与 UIUC 的 CompactionBench 基于 1,350 万次 GitHub Copilot 会话、7.6 亿次 LLM 调用。触发压缩的会话只占 7.8%，却消耗 44.2% 的总 token。

APEC 准确率 77.95%，领先 Sync-H 8.66 pt、Sync-L 4.91 pt、Async-L 7.25 pt。总成本较 Sync-H 降 25.3%，执行时间降 9.6%，单次压缩成本由 $2.68 降至 $0.70（-73.8%）。Prefix Cache 保留率 31.28%–33.01%，传统整段压缩为 7.4%–9.0%，提升 3.5×–4.2×。

https://www.preprints.org/manuscript/202611.0780/v1

### 摘要式压缩：收益与代价

ReSum 用摘要压缩已积累的搜索历史，再据此继续搜索（30B，Pass@1）：

| 基准 | ReAct | Training-free ReSum | ReSum-GRPO |
| --- | ---: | ---: | ---: |
| GAIA 纯文本验证子集 | 45.0 | 47.3 | 48.5 |
| BrowseComp-en | 12.8 | 16.0 | 18.3 |
| BrowseComp-zh | 23.9 | 24.1 | 33.3 |

Training-free ReSum 平均绝对提升 +4.5%，ReSum-GRPO 累计提升最高 +8.2%。https://arxiv.org/abs/2509.13313

ACON 在 AppWorld、OfficeBench、Multi-objective QA 上把峰值 token 占用减少 26%–54%，表现保持；蒸馏出的小压缩器保留 >95% 完整模型准确率；对小模型 Agent 最高带来 +46% 性能提升。https://arxiv.org/abs/2510.00615

FOCUS（Active Context Compression）在 SWE-bench Lite 上下文密集子集上把总 token 从 14.9M 降至 11.5M（-22.7%，单任务最高省 57%），准确率与无压缩基线持平，同为 60%（3/5）。同名的 FOCUS 论文把压缩建模为测试时因果决策保持问题。https://arxiv.org/abs/2601.07190 、https://arxiv.org/abs/2609.37590

Factory.ai 用 36,611 条生产消息做探针评测。压缩率：OpenAI 99.3%、Anthropic 98.7%、Factory 98.6%。综合质量分（满分 5.0）：Factory 3.70 > Anthropic 3.44 > OpenAI 3.35。Artifact Tracking 是全线最低项：Factory 2.45、Anthropic 2.33、OpenAI 2.19。https://factory.ai/news/evaluating-compression

CompAct-Bench 覆盖 200 个长程任务（BrowseComp、SWE-bench、CompanyBench）。对原本 100% 成功的轨迹在 25%/50%/75% 进度处插入压缩边界，12 个前沿模型平均续作成功率降至 56.7%，最强仅 68.5%。主因是任务状态扭曲：把未解决的问题错写成已解决，或忘掉先前结论。https://arxiv.org/abs/2611.25673

UT Austin 近 35,000 次 Agent 运行（3 个开源模型，SWE-bench Verified 与 Terminal-Bench 1.0）显示，Terminal-Bench 上用约 1/3 token 的压缩策略，墙钟时间反而慢 20%–80%；成功率相近的策略解出的题目集合却不同。https://arxiv.org/abs/2609.32961

### KV Cache 与追加式上下文

Manus 把 KV-cache hit rate 当第一指标，坚持 Append-only。Agent 的输入输出比约 100:1，单任务约 50 轮工具调用。Claude Sonnet 命中缓存 $0.30/MTok，未命中 $3.00/MTok，价差 10 倍。https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus

Anthropic 在 100 轮 Agentic Search 评测中，仅开启 Context Editing 让复杂任务提升 +29%、token 降 84%；Context Editing 加 Memory Tool 组合提升 +39%。https://www.anthropic.com/research/effective-context-engineering-for-ai-agents 、https://www.anthropic.com/news/context-management

### 可逆、指针与外部化回查

Manus 用文件系统作外部内存，做可逆压缩：丢掉正文，留下路径或 URL，需要时回读。https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus

RLM 把超长输入作为外部文件或变量交给 Python REPL 递归读取。GPT-5 的中位性能超文本压缩 +26%、超带子调用的 CodeAct +130%、超 Claude Code +13%；RLM-Qwen3-8B 较基础 Qwen3-8B 平均提升 +28.3%，可处理 10M+ tokens。https://arxiv.org/abs/2512.24601

LCM 用确定性分层摘要 DAG 压缩旧消息，同时保留指向每条原始消息的无损指针，原始消息永久可寻址回查。VOLT 代理在 OOLONG 基准（Claude Opus 4.6）上，从 32K 到 1M 的每个长度区间都胜过原生 Claude Code。https://arxiv.org/abs/2605.04050

### Prompt 词元与软向量压缩

| 方法 | 压缩比 | 关键结果 |
| --- | --- | --- |
| LLMLingua（EMNLP 2023） | 最高 20× | GSM8K 上 EM 仅降约 1.5%；BBH 在 3×–5× 影响小，7× 时骤降约 13 个百分点 |
| LongLLMLingua（ACL 2024） | 约 4× | NaturalQuestions 准确率最高提升 +17.1%，部分多文档 QA 达 +21.4% |
| LLMLingua-2（ACL 2024） | 常用 2×–5× | 压缩器比 LLMLingua 与 Selective Context 快 3×–6×，端到端推理加速 1.6×–2.9× |
| Selective Context（EMNLP 2023） | 0.5 | 显存降 36%，延迟降 32%，BERTScore 降 0.023，faithfulness 降 0.038 |
| ICAE（ICLR 2024） | 常见 4× / 8× | 约 1% LoRA 参数把长文本压进固定连续记忆槽，需绑定基座模型训练 |
| AutoCompressors（2023） | 4×–10× 以上 | 扩展至 30,720 tokens，多轮递归存在误差累积 |

https://arxiv.org/abs/2310.05736 、https://arxiv.org/abs/2310.06839 、https://arxiv.org/abs/2403.12968 、https://arxiv.org/abs/2310.06201 、https://arxiv.org/abs/2307.06945 、https://arxiv.org/abs/2305.14788

这些方法的收益集中在单轮长文档场景。搬到 Coding Agent 轨迹上有两处硬伤：词元丢弃与连续隐向量压缩会破坏代码语法、精确标识符与报错行号；每轮重写前缀则让 Prefix KV Cache 全部失效。

### 代码检索的上下文精度

ContextBench 用 66 个代码库、1,136 个 Issue 任务评测上下文检索过程：

| 配置 | Pass@1 | Recall | Context F1 | 平均成本 |
| --- | ---: | ---: | ---: | ---: |
| mini SWE-agent + Claude Sonnet 4.5 | 53.0% | 0.588 | 0.344 | $0.76 |
| mini SWE-agent + GPT-5 | 47.2% | 0.606 | 0.312 | $0.45 |
| CodeNib | 77.6% | 0.779 | 未报 | $0.68 |

结论：代码检索普遍重召回轻精度，脚手架带来的检索增益有限。https://arxiv.org/abs/2602.05892

### 五维横向对比

| 路线 | 代表工作 | Token 节省 | 任务成功率 | 信息丢失与幻觉风险 | KV Cache 友好度 | 适用场景 |
| --- | --- | --- | --- | --- | --- | --- |
| Prompt 词元与软向量压缩 | LLMLingua(-2)、Selective Context、ICAE、AutoCompressors | 50%–95%（2×–20×） | 静态 QA 与数学保持较好；高压缩下推理骤降 | 高，破坏代码语法与标识符 | 差，每轮改写前缀即击穿缓存 | 单轮长文档 RAG、非结构化文本摘要 |
| 观察遮罩 | JetBrains Complexity Trap、Anthropic Context Editing | 50%–84% | SWE-bench Verified 54.8%，略超摘要 | 中低，保留推理链与动作，丢弃历史观测原文 | 中，批量清理或只清尾部影响较轻 | 高噪声工具日志、Bash 与搜索输出清理 |
| 有损文本摘要与整段 Compaction | ReSum、Factory/OpenAI/Anthropic 摘要、CompAct-Bench | 单次压缩 98% 以上 | CompAct-Bench 降至 56.7%–68.5%；轨迹拉长 +15% | 高，Artifact 追踪仅 2.19–2.45/5，状态扭曲严重 | 极差，整段重写命中率跌至 7.4%–9.0% | 需配合外部真值或结构化锚点兜底 |
| 渐进异步与分支折叠 | Context-Folding（FoldGRPO）、AgentFold、APEC | 活跃窗口缩小 10×，或省 92% token；APEC 降总成本 25.3% | SWE-bench 58.0%，超 327K ReAct；APEC 77.95% | 中，以子任务为边界折叠，减少跨任务污染 | 较好，APEC 命中率 31.3%–33.0%，分支独立 | 深度研究、长程 SWE 子任务拆解 |
| 可逆指针与外部化回查 | Manus 文件系统、RLM、LCM（VOLT）、Anthropic Memory Tool | 90% 以上，或支持 10M+ 外部输入 | RLM 超 Compaction +26%；LCM 32K–1M 全胜 Claude Code；Anthropic 组合 +39% | 最低，原文留盘可逆寻址，不靠摘要记精确状态 | 极佳，Append-only 加按需外部读可保高前缀命中 | 长程 Coding Agent、高精度状态依赖任务 |

MemGPT 一类 OS 化分页记忆系统的同口径数据在 [0002-agent-memory-systems-benchmarks.md](0002-agent-memory-systems-benchmarks.md)，本文不重复。

## 未决

- 素材把 arXiv:2602.05892 记作 Context-Bench 并署名 Letta；arXiv 页面标题为 ContextBench: A Benchmark for Context Retrieval in Coding Agents，作者为 Han Li 等，本文按 arXiv 页面记录。
- CompactionBench 目前是预印本（DOI 10.20944/preprints202611.0780.v1），未经同行评审。
- 各论文正文表格的数值未逐格复算，本文按已核实的调研素材转抄，口径以原论文为准。
- 两篇 FOCUS 论文（2601.07190 与 2609.37590）的关系未确认，可能是同一工作的不同版本。
- 五条路线之间没有统一评测集与统一成本口径，横向对比只能看量级，不能看小数点。
- 观察遮罩在非 SWE 任务上的结论只有 OpenHands 的初步证据，覆盖不足。
- 素材给的 Anthropic 文章路径 managing-context-on-the-claude-developer-platform 已 404，正文现挂在 /news/context-management，本文改用后者。
- preprints.org 对自动检查返回 403，CompactionBench 链接只能人工打开。
