# Agent 记忆系统与分页调度评测

调研范围：Agent 记忆架构、OS 化分页与分层调度、知识图谱、RL 恒定内存，以及 LoCoMo / LongMemEval / MemoryAgentBench / BABILong 的原始数据。压缩与折叠路线见 [0001-context-compression-benchmarks.md](0001-context-compression-benchmarks.md)。页表设计见 [0003-virtual-memory-page-table-design.md](0003-virtual-memory-page-table-design.md)。

## 结论

1. 两级分页仍是基线。固定窗口换成自主换入换出，对话记忆准确率能翻倍（[MemGPT](https://arxiv.org/abs/2310.08560)）。
2. OS 化调度把明文、KV-Cache、参数化三类记忆统一纳管，报出高分。但各家底座、Judge Prompt 与 top-k 不同，绝对分不可直接比。
3. 图谱加双时间模型在长对话上稳定胜过全上下文，同时把延迟降一个数量级（[Zep](https://arxiv.org/abs/2501.13956)）。
4. 卡片盒式原子笔记与增量更新把每查询 token 压到千级（[A-MEM](https://arxiv.org/abs/2502.12110)、[Mem0](https://arxiv.org/abs/2504.19413)）。
5. RL 训练出的恒定内存可以外推到远超训练长度（[MEM1](https://arxiv.org/abs/2506.15841)、[MemAgent](https://arxiv.org/abs/2507.02259)）。
6. 四个 benchmark 各测一件事。全行业短板集中在多跳冲突消解与长上下文有效利用。

## 依据

### 两级虚拟上下文与交互式分页

MemGPT 分两级：RAM 侧是系统提示、工作记忆与 FIFO 队列；Disk 侧是 Recall 日志与 Archival 向量库。模型通过函数调用自主 page-in / page-out。

Deep Memory Retrieval（DMR）上，GPT-4 固定窗口 32.1%，MemGPT 92.5%；GPT-4 Turbo 固定窗口 35.3%，MemGPT 93.4%。A-MEM 统计其 LoCoMo 单次查询约耗 16,977 tokens。https://arxiv.org/abs/2310.08560

MemWalker 建分层记忆树，沿路径维护 Working Memory，支持 revert 回退。在 SCROLLS 的 QuALITY、SummScreenFD、GovReport 上只处理原文的 63%–69%；移除 Working Memory 后准确率降 5%–13%；revert 触发率 15%–20%，纠错恢复成功率 59.6%–79.0%。https://arxiv.org/abs/2310.05029

ReadAgent 分三阶段：Episode Pagination、Gist Memory、Interactive Look-up，后者分并行 -P 与串行 -S。QuALITY 准确率：Full-Context 85.83%，GistMem 无回查 77.52%，ReadAgent-P 86.16%，ReadAgent-S 87.17%；有效上下文扩 3.5×，词数省 20.4%。NarrativeQA 有效上下文扩约 20×，较最优 RAG 基线 ROUGE-L 升 +31.98%、LLM-Rater 升 +12.97%。https://arxiv.org/abs/2402.09727

### OS 化记忆调度

MemOS 用 MemCube 统一纳管 Plaintext、Activation（KV-Cache）、Parametric 三类记忆，外加 Memory Scheduler。原论文报 LoCoMo 总体 73.3%–80.76%，较 OpenAI 原生记忆升 +38.97%，时间推理升 +159%，token 降 60.95%。https://arxiv.org/abs/2505.22101 、https://arxiv.org/abs/2507.03724

MemoryOS 做短、中、长三层分页存储。原论文在 LoCoMo（GPT-4o-mini）上较对比基线平均 F1 升 49.11%、BLEU-1 升 46.18%。https://arxiv.org/abs/2506.06326

EverMemOS 把原子轨迹聚成 MemCell，再聚成主题 MemScene，召回时由 Agent 重构。数据见下方表 B 与表 C。https://arxiv.org/abs/2601.02163

### 图谱、卡片盒与语义压缩

Zep 用 Graphiti 三层知识图谱：Episode Subgraph、Semantic Entity Subgraph、Community Subgraph，配双时间模型（Valid Time 与 Transaction Time，支持过期失效标记）。DMR 上 Zep 94.8%，MemGPT 93.4%。LongMemEval-S 上 Zep 71.2%（约 1.6k tokens，约 2.58s），全上下文 60.2%，相对准确率升 +18.5%，延迟降约 90%。https://arxiv.org/abs/2501.13956

A-MEM 仿 Zettelkasten 建自演化原子笔记网络，做 Link Generation 与 Memory Evolution。LoCoMo（GPT-4o-mini）上 Multi-Hop F1 27.02 对 MemGPT 26.65，Temporal F1 45.85 对 25.52；每查询约 1,200–2,520 tokens。https://arxiv.org/abs/2502.12110

Mem0 先抽候选事实，再按 ADD / UPDATE / DELETE / NOOP 增量更新；Mem0g 叠加实体关系图。相对全上下文省 90% 以上 token，降 91% 的 p95 延迟，较 OpenAI 记忆的 LLM-Judge 相对升 +26%。https://arxiv.org/abs/2504.19413

HippoRAG 借海马体索引理论，用知识图谱加 Personalized PageRank 做检索。HippoRAG 2 把原始段落节点直接并入图谱，并结合致密检索，解决初代图 RAG 基础召回弱的问题。数据见下方表 D。https://arxiv.org/abs/2405.14831 、https://arxiv.org/abs/2502.14802

SimpleMem 做语义结构化压缩（熵过滤、共指消解、绝对时间戳）、在线语义合成，以及意图感知的检索规划，索引为致密向量、稀疏词法、符号元数据三视图混合。LoCoMo（GPT-4.1-mini）平均 F1 43.24，Temporal F1 58.62，每查询约 531–550 tokens，总耗时 388.3s；对比 Mem0 34.20（约 980–985 tokens，583.4s）、全上下文 18.70（约 16,900 tokens），实现约 30× 缩减。https://arxiv.org/abs/2601.02553

### RL 恒定内存

MEM1 让模型在每轮覆写整合共享的内部状态，端到端用 RL 训练出恒定内存。MEM1-7B 对 Qwen2.5-14B 全上下文性能提升 3.5×，内存 token 降 3.7×。https://arxiv.org/abs/2506.15841

MemAgent 用固定长度的辅助文本面板加分段覆写，复杂度 O(N)，配 Multi-Conv DAPO 训练。RULER 512K 上保持 >95%；只用 8K / 32K 训练的 7B / 14B 可外推到 3.5M tokens，衰减 <5%。https://arxiv.org/abs/2507.02259

### 四个核心 benchmark

| Benchmark | 规模与形式 | 测什么 | 关键结论 |
| --- | --- | --- | --- |
| [LoCoMo](https://arxiv.org/abs/2402.17753)（ACL 2024） | 最长 32–35 个会话，约 9K–26K tokens | Single-Hop、Multi-Hop、Temporal、Open-Domain、Adversarial | 人类基线 87.9% F1 |
| [LongMemEval](https://arxiv.org/abs/2410.10813)（ICLR 2025） | 500 题，-S 版约 115K tokens，可扩至 1.5M | 长期交互记忆 | 商业长窗口模型准确率普遍暴跌约 30% |
| [MemoryAgentBench](https://arxiv.org/abs/2507.05257)（ICLR 2026） | 增量多轮交互 | Accurate Retrieval、Test-Time Learning、Long-Range Understanding、Conflict Resolution | 全行业短板是多跳冲突消解，准确率常 <=7% |
| [BABILong](https://arxiv.org/abs/2406.10149)（NeurIPS 2024） | 20 类推理嵌入 PG19 | 长上下文推理 | 主流长上下文 LLM 仅有效利用标称窗口的 10%–20%；RAG 在 QA1 止步约 60%，QA2–QA5 严重失败 |

### 同口径横评原表

表 A：LoCoMo 性能、Token 与延迟，出自 Mem0 论文 Table 2（[arXiv:2504.19413](https://arxiv.org/abs/2504.19413)）。

| 方法 | Memory/Chunk Tokens | Search p50 (s) | Search p95 (s) | Total p50 (s) | Total p95 (s) | Overall LLM-Judge |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full-Context | 26,031 | 无 | 无 | 9.87 | 17.12 | 72.90% |
| Mem0g（图记忆） | 3,616 | 0.48 | 0.66 | 1.09 | 2.59 | 68.44% |
| Mem0（基础） | 1,764 | 0.15 | 0.20 | 0.71 | 1.44 | 66.88% |
| Zep | 3,911 | 0.51 | 0.78 | 1.29 | 2.10 | 65.99% |
| LangMem | 127 | 17.99 | 59.82 | 18.00 | 60.40 | 58.00% |
| OpenAI（原生记忆） | 4,437 | 无 | 无 | 0.45 | 0.82 | 52.00% |

表 B：LoCoMo 准确率与 Token，出自 EverMemOS Table 1（[arXiv:2601.02163](https://arxiv.org/abs/2601.02163)）。GPT-4o-mini，准确率单位为 %。

| 方法 | Avg. Tokens | Single Hop | Multi Hop | Temporal | Open Domain | Overall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| MemoryOS | 5.2k | 62.43 | 56.50 | 37.18 | 40.28 | 54.70 |
| Mem0 | 1.0k | 66.71 | 58.16 | 55.45 | 40.62 | 61.00 |
| MemU | 4.0k | 72.77 | 62.41 | 33.96 | 46.88 | 61.15 |
| MemOS | 2.5k | 81.45 | 69.15 | 72.27 | 60.42 | 75.87 |
| Zep | 1.4k | 88.11 | 71.99 | 74.45 | 66.67 | 81.06 |
| EverMemOS | 2.5k | 91.08 | 86.17 | 81.93 | 66.67 | 86.76 |

表 B 续：GPT-4.1-mini，列定义同上，准确率单位为 %。

| 方法 | Avg. Tokens | Single Hop | Multi Hop | Temporal | Open Domain | Overall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| MemoryOS | 5.5k | 67.30 | 59.34 | 42.26 | 59.03 | 60.11 |
| Mem0 | 1.0k | 68.97 | 61.70 | 58.26 | 50.00 | 64.20 |
| MemU | 4.0k | 74.91 | 72.34 | 43.61 | 54.17 | 66.67 |
| MemOS | 2.5k | 85.37 | 79.43 | 75.08 | 64.58 | 80.76 |
| Zep | 1.4k | 90.84 | 81.91 | 77.26 | 75.00 | 85.22 |
| EverMemOS | 2.3k | 96.67 | 91.84 | 89.72 | 76.04 | 93.05 |

表 C：LongMemEval 分维度准确率，出自 EverMemOS Table 2（[arXiv:2601.02163](https://arxiv.org/abs/2601.02163)）。

| 方法 | Tokens | SS-User | SS-Asst | SS-Pref | Multi-S | Know. Upd | Temp. Reas | Overall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| MemU | 0.5k | 67.14 | 19.64 | 76.67 | 42.10 | 41.02 | 17.29 | 38.40 |
| Zep | 1.6k | 92.90 | 75.00 | 53.30 | 47.40 | 74.40 | 54.10 | 63.80 |
| Mem0 | 1.1k | 82.86 | 26.78 | 90.00 | 63.15 | 66.67 | 72.18 | 66.40 |
| MemOS | 1.4k | 95.71 | 67.86 | 96.67 | 70.67 | 74.26 | 77.44 | 77.80 |
| EverMemOS | 2.8k | 97.14 | 85.71 | 93.33 | 73.68 | 89.74 | 77.44 | 83.00 |

表 D：多跳 QA 端到端 F1，出自 HippoRAG 2（[arXiv:2502.14802](https://arxiv.org/abs/2502.14802)）。

| 方法 | MuSiQue | 2WikiMultiHopQA | HotpotQA |
| --- | ---: | ---: | ---: |
| NV-Embed-v2 (7B) (Dense) | 45.7 | 61.5 | 75.3 |
| RAPTOR | 28.9 | 52.1 | 69.5 |
| GraphRAG | 38.5 | 58.6 | 68.6 |
| LightRAG | 1.6 | 11.6 | 2.4 |
| HippoRAG | 35.1 | 71.8 | 63.5 |
| HippoRAG 2 | 48.6 | 71.0 | 75.5 |

## 未决

- 同一系统跨论文的绝对分不一致。Zep 在自报 LongMemEval 上为 71.2%，在表 C 中为 63.80%。底座模型、Judge Prompt 与 top-k 配置不同，只应在同一张表内做相对比较。
- LoCoMo 上全上下文在 LLM-Judge 口径下达 72.90%（表 A），在严格词面 F1 口径下只有 18.70（SimpleMem）。长上下文噪声与冗长输出会拉低词面 F1，两套口径不可混用。
- 表 B 与表 C 同出 EverMemOS 论文，其对比对象的实现由作者重跑，未提供完整复现脚本。
- MemOS 有两篇论文（2505.22101、2507.03724），系统同名，版本关系与数字归属需按具体章节核对。
- MemoryAgentBench 的冲突消解准确率上限 <=7% 是概览级结论，各模型逐项细表未收录本文。
- BABILong 的 10%–20% 有效窗口是跨模型区间，哪些模型落在哪一端未收录本文。
