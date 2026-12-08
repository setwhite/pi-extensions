# 0002 按轮封存块滚动预热与两阶段 Map-Reduce 合流

归属模块：`cold-page`、`summary`、`compaction`、`extension`。模块边界见 [ARCHITECTURE](../ARCHITECTURE.md)，术语见 [GLOSSARY](../GLOSSARY.md)，选型依据见 [ADR 0006](../adr/0006-turn-aligned-sealed-chunks-and-map-reduce.md)。本规格在 [spec 0001](0001-pi-download-more-ram.md) 基础上迭代，保持 `config.json` 与双语 README 零破坏兼容。

## 问题

现有实现存在四类根因缺陷：

1. **分支投影偏离宿主**：`readBranch` 未继承最新 `compaction.summary`，未应用活跃 `context_edit`，且未提取 `toolCall`、`custom_message`、`branch_summary`；纯正文与渲染头耦合，导致主题提取和空轮判断失真。
2. **切点与冷页细节失真**：切点与缩轮可能拆碎轮边界；预热写出孤儿 `phase-*.md`；空正文轮落盘、纯工具轮退化为 `archived history`；Windows 路径渲染未统一正斜杠且受 `$` 替换与 CommonMark 转义影响。
3. **摘要慢且膨胀**：提交时同步串行重算全量候选条目，每个分块都广播上代 `previous`，合并时无上限拼接且丢弃 `open` / `done` 语义。
4. **预热与提交脱节**：仅预热最早一段 16K 前缀，到达 128K 自动压缩时仍需同步重算大段历史，无法做到边界零等待提交。

## 契约

### 分支投影与条目提取

- `readBranch` 从 `getBranch()` 投影当前活跃视图：
  - 找到最新一条 `compaction` 条目，记录其 `summary` 作为 `previousSummary`，并按其 `firstKeptEntryId` 截取之后保留的条目序列。
  - 收集并应用活跃的 `context_edit`：`replacement === null` 时跳过原条目；非空字符串时用替换文本覆盖原内容并重新估算 token。
  - 提取内容覆盖 `text`、`toolCall` 摘要（含工具名与关键参数摘要）、`custom_message` 与 `branch_summary`。
  - 每条投影记录区分纯正文与带角色/元数据的渲染头：正文用于空轮判断、主题提取与摘要输入，渲染头仅用于冷页可读文本。

### 按轮切点与零头留热

- 轮边界按完整用户轮次划分；`planCompaction` 与硬天花板缩轮只在轮边界移动切点，禁止切在单轮内部。
- 自动模式（`manual: false`）下，若热区前存在已封存块，且热区 token 加上最后一个封存块之后的未封存零头不超过 `hotZone.maxTokens`，将切点对齐到最后一个封存块末尾，把零头留在热区。
- 手动模式（`manual: true`）或热区加零头超过 `hotZone.maxTokens` 时，按常规双预算轮边界切分。
- 规划入参支持 `allowContextEdits?: boolean`。当 `allowContextEdits: false` 时，禁止在热区生成 `context_edit` 卸载项，超硬天花板直接进入安全缩轮。

### 冷页与缓存

- 冷页原件只保留两种 `kind`：`turn`（`turn-<entryId>-<fingerprint>.md`）与 `entry`（`entry-<entryId>-<fingerprint>.md`）。彻底废弃 `phase-*.md`。
- 封存块 Map 摘要与无 `focus` Reduce 摘要只写 `.summary.json` 缓存文件，同目录存放，并同样受 `pageRetentionMs` 过期清理管辖。
- 整轮所有条目纯正文均为空时，跳过该轮冷页落盘。
- 轮冷页的 `topic` 优先取首条非空用户或助手正文首行；无正文但存在工具调用的轮，以工具名列表作 `topic`，不再退化为 `archived history`。
- 指针与冷页 Markdown 渲染中，文件路径统一转为正斜杠并用反引号包裹；模板替换使用函数式替换，禁止 `$` 特殊替换序列展开；CommonMark 渲染包含 `\.pi` 等路径片段时不丢失反斜杠。

### 封存块划分

- 纯函数 `partitionSealedChunks` 接收完整轮序列、热区边界与配置（`phaseMinTokens`、`chunkMaxTokens`），仅对热区之前的轮从头正向贪心封块：
  - 顺序累加完整轮：累计满 `phaseMinTokens` 即封存当前块；若加入下一轮会使未满块超过 `chunkMaxTokens`，先封存已有轮，再以该轮开启新块；单轮本身超过 `chunkMaxTokens` 时独立成块。
  - 热区轮永不进入封存块；尾部未满 `phaseMinTokens` 的零头轮不封块。
  - 稳定性不变量：在分支尾部追加新轮且热区不回吞已有块时，先前已封存块的轮集合、边界与内容指纹完全不变。

### 两阶段 Map-Reduce 摘要

- **Map 阶段**：
  - 每个封存块独立生成 `ChunkSummary`，不传入 `previousSummary`。
  - 多块按 `prewarm.maxConcurrency` 并发执行，最终结果严格按块原序排列。
  - 单块输出受有界约束：事实最多 12 条、`open` 最多 5 条、`done` 最多 5 条，模型抄写的指针行按模板结构过滤。
  - 解析器真实提取并保留 `open` 与 `done` 列表，不再置空或混入普通事实。
- **Reduce 阶段**：
  - 输入为可选 `previousSummary`、按时间有序的 `ChunkSummary[]` 与可选 `focus`。
  - 直出捷径：当且仅当只有 1 块、无 `previousSummary`、无 `focus` 且该块事实不超过 25 条时，零模型调用直接组装输出。
  - LLM Reduce：其余情况只发 1 次轻量 Reduce 调用，将上代摘要与各块摘要合并为单份最终摘要，事实硬上限 25 条，后续块的新状态覆盖旧块过时状态，保留未关闭事项并满足 `focus` 侧重。
  - 程序回退：当 `phaseMode === "programmatic"` 或 LLM Reduce 调用失败时，回退程序归一化去重（忽略大小写与多余空白归一化）并按最新优先截断至最多 25 条事实。

### 滚动预热与协调器

- `turn_end` 经准入判定放行后，计算热区前全部已封存块：
  - 并发预热所有内存与磁盘均未命中的封存块 Map 任务，受 `prewarm.maxConcurrency` 限制。
  - 当全部封存块均已就绪，且需要 Reduce 合流（非直出捷径）时，后台预热 1 个无 `focus` 的 Reduce 任务，按上代摘要指纹与有序块指纹列表定键，落盘 `.summary.json`。
- `PrewarmCoordinator` 提供复用在途 Promise 的能力（`waitFor(key)`）：同 key 在途时等待已有 Promise，不重复发请求；内存未命中时可从磁盘 `.summary.json` 回读并记为就绪。
- `abortAll()` 立即中止所有在途 Map 与 Reduce 请求，并阻断已取消任务写盘。

### 提交管线与兼容

- 自动压缩提交（`agent_before_settle`）与被动/手动压缩（`session_before_compact`）：
  - 对切点前每个封存块依次查内存就绪、在途 `waitFor`、磁盘 `.summary.json`；仅对缺失块按 `maxConcurrency` 并发补算，绝不重算已预热块。
  - 无 `focus` 时优先复用已预热或磁盘缓存的 Reduce 产物；命中全部封存块与预热 Reduce 时，提交阶段零额外模型调用。
  - 手动 `/compact <focus>` 复用全部已预热块的 Map 摘要，只发 1 次带 `focus` 的 Reduce 调用。
  - 二次及后续压缩将 `readBranch` 继承的 `previousSummary` 传入 Reduce，延续上代上下文。
  - 保持现有 `before-settle`、`before-compact` 安全不变量与单次准确 `usage` 记账，不重复记账。

## 验收

每个 AC 先写失败测试再实现。命令在仓库根执行。

### AC1 宿主一致分支投影与内容提取

- 归属模块：`extension`。
- 输入：包含历史 `compaction` 条目（含 `summary` 与 `firstKeptEntryId`）、活跃 `context_edit`（一条 `replacement: null` 删除、一条非空字符串替换）、`text`、`toolCall`、`custom_message` 与 `branch_summary` 的分支条目列表。
- 输出：`readBranch` 返回 `previousSummary` 等于最新 `compaction.summary`，只保留 `firstKeptEntryId` 及其后条目；被 `null` 删除的条目消失，被非空替换的条目正文与估算 token 按新内容更新；四类内容均被提取；每条记录的纯正文不含渲染头，渲染输出含头部。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/extension/branch.test.ts`
- 失败判据：丢失最新 `compaction.summary`、保留 `firstKeptEntryId` 之前条目、`context_edit` 未生效或未重算 token、`toolCall` / `custom_message` / `branch_summary` 被忽略、纯正文混入渲染头。

### AC2 完整轮切点、零头留热与卸载开关

- 归属模块：`compaction`。
- 输入：多轮历史（含多条目长轮与超大工具输出），分别以自动模式（存在封存块且热区加零头 <= `hotZone.maxTokens`）、自动模式（热区加零头 > `hotZone.maxTokens`）、手动模式（`manual: true`）及 `allowContextEdits: false` 调用 `planCompaction`。
- 输出：所有模式下切点与硬天花板缩轮均落在轮首条目，永不切在轮内；自动模式且热区加零头不超硬顶时，切点精确落在最后一个封存块末尾；手动模式或超硬顶时按常规轮边界切分；`allowContextEdits: false` 时不生成任何热区 `context_edit` 卸载项。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/plan.test.ts test/compaction/offload.test.ts`
- 失败判据：切点或缩轮落进轮中间、自动模式未对齐封存块末尾、超硬顶仍强留零头、`allowContextEdits: false` 仍产生 `context_edit`。

### AC3 废弃 phase 原件、冷页主题与路径渲染

- 归属模块：`cold-page`、`compaction`、`extension`。
- 输入：含空正文轮、纯工具调用轮、Windows 含反斜杠与 `$&` / `\.pi` 的路径与正文，执行冷页写入、缓存写入、过期清理与指针渲染。
- 输出：磁盘上仅生成 `turn-*.md` 与 `entry-*.md`，不再生成 `phase-*.md`；分块与合流缓存仅写 `.summary.json` 且过期时由 `pageRetentionMs` 清理；空正文轮不写冷页；纯工具轮 `topic` 取工具名且不是 `archived history`；渲染路径统一使用正斜杠并以反引号包裹，含 `$` 序列不被转义，CommonMark 输出保留 `\.pi` 语义路径不丢斜杠。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/cold-page/ test/compaction/pointer.test.ts test/extension/draft.test.ts`
- 失败判据：出现 `phase-*.md`、缓存不被过期清理、空轮落盘、工具轮退化为 `archived history`、路径含未转正斜杠或无反引号、`$1` / `$&` 触发替换异常。

### AC4 无广播并发 Map 与有界结构输出

- 归属模块：`summary`。
- 输入：多块历史与一条旧 `previousSummary`，`maxConcurrency: 2`，注入带延迟与计数器的 fake `complete`，模型返回超量事实、`open`、`done` 与抄写指针行。
- 输出：发给 Map 阶段的请求不包含 `previousSummary`；多块并发在途数不超过 `maxConcurrency` 且在多块时实际并发执行；合并前各块顺序与输入块顺序完全一致；单块解析结果事实 <= 12、`open` <= 5、`done` <= 5，模型抄写指针行被过滤，合法 `open` 与 `done` 真实保留。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/summary/prompt.test.ts test/summary/record.test.ts test/summary/chunk.test.ts`
- 失败判据：Map 提示词带入 `previousSummary`、多块串行阻塞或超过 `maxConcurrency`、块序错乱、单块条数越界、`open`/`done` 为空或指针行泄漏。

### AC5 Reduce 直出、单次合流与程序回退

- 归属模块：`summary`。
- 输入：四组场景——单块无 `previousSummary` 无 `focus` 且事实 <= 25；多块加 `previousSummary` 加 `focus`；LLM Reduce 失败；`phaseMode: "programmatic"`。
- 输出：第一组零模型调用直出；第二组只发 1 次轻量 Reduce 调用，输出事实 <= 25 且新块状态覆盖旧状态；第三组与第四组回退程序归一化去重并按最新优先截断至 <= 25 条，不抛未捕获异常。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/summary/merge.test.ts test/summary/programmatic.test.ts`
- 失败判据：直出场景仍发模型请求、Reduce 发多次请求、最终事实超过 25 条、旧状态覆盖新状态、Reduce 失败导致无兜底或去重失效。

### AC6 确定性按轮封存块划分

- 归属模块：`compaction`。
- 输入：多轮历史（含常规轮、单轮超 `chunkMaxTokens` 的超大轮、尾部未满 `phaseMinTokens` 零头轮与热区轮），随后在尾部追加新轮再次调用 `partitionSealedChunks`。
- 输出：所有封存块均由完整轮组成且排除热区轮；普通块满 `phaseMinTokens` 封存且不超过 `chunkMaxTokens`，超大单轮独立成块；追加新轮后，先前所有封存块的轮边界与内容指纹完全不变。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/chunk.test.ts`
- 失败判据：切碎单轮、包含热区轮、普通块超 `chunkMaxTokens`、超大轮被丢弃或死循环、追加尾部新轮改变已有块指纹。

### AC7 滚动预热全块、在途复用与中止安全

- 归属模块：`compaction`、`extension`。
- 输入：连续推进多轮 `turn_end` 生成多个封存块；在某块在途时调用 `waitFor`；重启内存协调器后从磁盘 `.summary.json` 回读；在途期间触发 `abortAll()`。
- 输出：`turn_end` 并发预热热区前全部未缓存封存块，全块就绪且需合流时自动启动 1 个无 `focus` Reduce 预热任务；`waitFor` 复用在途 Promise 不重复发请求；磁盘命中直接回读不发请求；`abortAll()` 立即中止全部在途请求并阻断后续写盘。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/prewarm.test.ts test/extension/tree.test.ts`
- 失败判据：只预热首块忽略后续封存块、全块就绪未预热 Reduce、同 key 重复发请求、磁盘缓存未被回读、abort 后仍写缓存。

### AC8 128K 零等待提交、二次压缩与带 focus 手动压缩

- 归属模块：`extension`。
- 输入：fake pi API 完整会话流，覆盖 4 条路径——128K 自动压缩命中已预热封存块与预热 Reduce；部分块在途、部分块缺失的混合提交；二次压缩延续首次 `compaction.summary`；手动 `/compact 仅保留测试结论`。
- 输出：全命中自动压缩提交阶段模型调用数为 0；混合提交等待在途块复用并仅并发补算缺失块，绝不重算已命中块；二次压缩 Reduce 输入包含首次摘要；手动带 `focus` 压缩复用已预热块 Map 摘要，只发 1 次带 `focus` Reduce 调用；`before-settle` / `before-compact` 既有安全不变量全部保持，且 `usage` 仅记账本次实际模型调用不重复记账。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/extension/draft.test.ts test/extension/commands.test.ts` 与 `pnpm --filter pi-download-more-ram test:e2e`
- 失败判据：全命中仍发模型请求、重算已预热块、二次压缩丢失上代摘要、手动 focus 触发全块重算、重复记账或破坏安全不变量。

### AC9 全包架构收口、质量闸与文档同步

- 归属模块：全包（`config`、`cold-page`、`summary`、`compaction`、`extension`、`docs`）。
- 输入：完成重构后的全包源码、测试、导入图与文档。
- 输出：所有 `src/` 单文件行数 <= 150；无死导出；消除 `compaction` / `extension` 中三处重名 `settle` 歧义；`pnpm --filter pi-download-more-ram check` 与 `pnpm --filter pi-download-more-ram test:e2e` 全绿；`docs/ARCHITECTURE.md`、`docs/GLOSSARY.md`、`CHANGELOG.md` 同步现状；`config.json` 与 `README.md` / `README.zh-CN.md` 零破坏兼容且配置对账测试通过。
- 命令：`pnpm --filter pi-download-more-ram check` 与 `pnpm --filter pi-download-more-ram test:e2e`
- 失败判据：任一源码文件超过 150 行、存在死导出或重名 `settle`、任一检查或测试失败、文档未同步或破坏 `config.json` 兼容。

## 不做的

- 不修改 `config.json` 现有字段名、结构或默认值，不引入新的配置必填项。
- 不实现主模型缓存安全 fork 与空闲压缩。
- 不注册自定义 LLM 工具，不修改系统提示词。
- 不做旧版残留 `phase-*.md` 的数据迁移脚本，交由既有过期策略清理。
- 不引入向量检索、跨会话记忆或后台常驻进程。
