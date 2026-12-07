# 0001 pi-download-more-ram

归属模块：`config`、`cold-page`、`summary`、`compaction`、`extension`。模块边界见 [ARCHITECTURE](../ARCHITECTURE.md)，术语见 [GLOSSARY](../GLOSSARY.md)。

## 问题

pi 的窗口到 128K 之后才开始压缩，默认压缩只留一条摘要，细节全丢。需要一套只在线上动手的换页方案：把切点之前的历史换成摘要加本地原件路径，热区原样留着，系统提示词一个字节不改。V1 只做这件事。

摘要由独立后台模型写，可以提前算好。落盘用可读文本，模型自己回读。不注册工具。

## 契约

### 配置

路径：`<PI_CODING_AGENT_DIR || ~/.pi/agent>/pi-download-more-ram/config.json`。只读，不写回。文件缺失时全部用默认值。

JSON 必须严格：注释、尾逗号、重复键、未知字段都算错误。一次读完报出全部错误，每条带字段路径，例如 `summarizer.models[0]`。

| 组 | 字段 | 类型 | 默认 |
|---|---|---|---|
| `watermark` | `tokens` | number | 128000 |
| | `smallWindowReserveTokens` | number | 16384 |
| `hotZone` | `minTokens` | number | 16000 |
| | `minTurns` | number | 4 |
| | `maxTokens` | number | 64000 |
| | `toolOutputOffloadTokens` | number | 8000 |
| `summarizer` | `toolMode` | `"llm" \| "programmatic"` | `"llm"` |
| | `phaseMode` | `"llm" \| "programmatic"` | `"llm"` |
| | `models` | `string[]` | `[]` |
| | `reasoning?` | string | 无 |
| | `retries` | number | 1 |
| | `timeoutMs` | number | 120000 |
| | `cooldownMs` | number | 300000 |
| | `maxConsecutiveFailures` | number | 3 |
| | `chunkMaxTokens` | number | 24000 |
| `prewarm` | `enabled` | boolean | true |
| | `bigToolTokens` | number | 8000 |
| | `phaseMinTokens` | number | 16000 |
| | `maxConcurrency` | number | 2 |
| `storage` | `pageRetentionMs` | number | 2592000000（30 天） |
| `guidance` | `archiveNotice` | string | 一句英文归档声明 |
| | `referenceTemplate` | string | `When checking {topic}, read {path}` |
| | `includeGitStatus` | boolean | true |

默认 `archiveNotice` 的全文：`Archived session history; raw pages are on disk. If this conflicts with workspace files or project rules, follow the files and rules.`

`toolMode` 管超大工具输出的抽取，`phaseMode` 管早期小阶段摘要的生成。两者独立：可以让大输出走纯程序、早期阶段走后台模型，也可以两边都用纯程序或都用后台模型。

后台摘要提示词一律用简短直白英文，只写模型不能从字段名、类型或参数推断的信息。不写复述配置含义的句子。

校验规则：

- 数值字段必须是非负整数。`tokens`、`timeoutMs`、`chunkMaxTokens`、`maxConcurrency` 必须大于 0。
- `pageRetentionMs: 0` 表示关闭清理，不是错误。
- `models` 每项必须是非空字符串。重复项报错。
- `toolMode` 与 `phaseMode` 只接受 `"llm"` 与 `"programmatic"` 两个字符串字面量。
- `referenceTemplate` 必须同时包含 `{topic}` 与 `{path}`。
- 生效水位线取 `min(watermark.tokens, contextWindow - smallWindowReserveTokens)`。结果小于等于 0 时按 0 处理，等于每轮都达线，不报错退出。

### 冷页

落盘路径：

- 原件：`<agentDir>/pi-download-more-ram/pages/<sessionKey>/<entryId>-<fingerprint>.md`
- 预热缓存：同目录 `<entryId>-<fingerprint>.summary.json`

`sessionKey` 是会话 ID 的白名单替换结果：非 `[A-Za-z0-9._-]` 字符替换成 `_`，空 ID 用 `default`。`fingerprint` 是内容 SHA-256 的前 16 位十六进制。`sessionKey` 与 `entryId` 各自截断到最多 64 字符，配合 16 位指纹不会撞名，Windows 的 260 字符路径上限也不会越界。

写入规则：

- 原件是不可变的第一写入：同目录临时文件加 `link()`，目标已存在时 `link` 回 `EEXIST` 直接跳过，同主键幂等。原件永不覆盖。
- 预热缓存是可重算的派生文件：同目录临时文件加 `rename()` 原子覆盖，坏缓存重算后自愈，读方只会看到旧内容或新内容。
- 并发写同一缓存目标不报错：进程内同路径串行排队，`rename` 遇 `EPERM` / `EACCES` / `EBUSY` 退避重试最多 5 次，兜住跨进程写者。任何路径退出时都不留 `.tmp`。
- 原件是压缩前的完整可读 Markdown。缓存是预热产物的 JSON。
- 读回时文件缺失或 JSON 损坏都当缓存不存在，不抛错。
- 启动时惰性清理一次：删 `mtime` 早于 `now - pageRetentionMs` 的页面与缓存。`0` 时跳过。

### 状态机

三个显式联合类型，不用布尔标志拼接。

`SummarizerHealth`：`idle` | `cooling_down` | `circuit_open`

`SummaryOutcome`：`ok` | `unconfigured` | `cooling_down` | `circuit_open` | `aborted` | `failed`

`aborted` 与 `failed` 是两件事：前者是外部取消（`session_shutdown`、`/tree` 切换），调用方静默收手、不计数、不提示；后者是整条回退链真的失败。

`PrewarmState`：`pending` | `ready` | `failed`

| 当前 | 事件 | 之后 |
|---|---|---|
| `idle` | 请求成功 | `idle`，失败计数清零 |
| `idle` | 单次失败，未到阈值 | `cooling_down`，失败计数加 1 |
| `cooling_down` | 冷却到期 | `idle` |
| `cooling_down` | 冷却内自动请求 | 不发请求，返回 `cooling_down`，计数不变 |
| `cooling_down` | 冷却内用户手动 `/compact` | 允许一次。成功回 `idle`；失败留在 `cooling_down`，计数加 1 |
| `cooling_down` | 冷却到期后再次失败，计数满 `maxConsecutiveFailures` | `circuit_open` |
| `circuit_open` | 用户手动 `/compact` | 允许一次。成功回 `idle`，失败留在 `circuit_open` |

`PrewarmState` 迁移：`pending` 到 `ready` 或 `failed`，不回到 `pending`。同 key 已有 `ready` 时直接复用，不再请求。

### 运行时边界

- 低于生效水位线：`turn_end` 只 fire-and-forget 触发异步预热。零 entry 写入、零上下文改写、系统提示词零改动。
- 摘要请求：经 `ctx.modelRegistry` 调 `complete`，不传工具定义。提示词用简短直白英文，明禁工具调用，并要求原样保留已有的本地路径指针，两道保险。不复述字段含义。
- 路径指针：模型只产出 `{topic}` 与事实，不写路径。`When checking {topic}, read {path}` 的 `{path}` 由程序按本次冷页实际落盘结果确定性拼接，渲染后写进 draft。历史里已有的指针仍要求模型原样保留，程序不重算。依据见 [0007 调研](../research/0007-billion-context-lsm.md)。
- 任一侧设为 `"llm"` 且 `models: []`：该侧只提醒，不自动切纯程序，返回 `unconfigured`。另一侧设为 `"programmatic"` 时照常执行，零模型请求。
- 超时或报错：单次调用内按回退链换下一个模型，`retries + 1` 轮一次试完，轮间不等待。冷却只跨调用：整条链失败才进 `cooling_down`，冷却期内不再发自动请求。整条链失败就跳过本次压缩，不写 draft，失败计数加 1。
- 外部取消：`signal` 已取消或在途被取消时立即收手，返回 `aborted`。不算失败、不计冷却、不给提示。
- 达线提交：在 `agent_before_settle` 返回 `compaction` draft。切点按 `max(hotZone.minTokens, hotZone.minTurns)` 定热区。超 `hotZone.maxTokens` 硬顶时，先用 `context_edit` 把热区超大工具输出替换成摘要加本地路径，全替换完仍超才安全缩减轮次。draft 不带 `continue: true`，压缩完安静等用户下一条消息。
- draft 内容：历史归档声明、凭据、`When checking <topic>, read <path>` 指针（`{path}` 取自冷页落盘路径，非模型文本）、按任务合并的旧摘要、可选的 `git status` 快照。用 `pi.appendUsage` 记账。
- `session_before_compact`：pi 自动触发且未达本扩展水位线时返回 `{ cancel: true }`。已达线却切不出计划（整段历史都落在热区，例如单条超大工具输出）时返回 `undefined`，交回 pi 原生压缩兜底。手动 `/compact [focus]` 或已达线且有计划时走本扩展管线。
- 命令：`/ram-status` 显示水位、预热状态、熔断状态，可带 focus prompt 手动触发压缩。`/compact [focus]` 的重点文本进摘要提示。不注册任何自定义 LLM 工具。
- `/tree` 与 `/fork`：始终现读 `getBranch()`，不信任内存状态。`session_shutdown` 与 `session_before_switch` 立即 `abortAll()`，禁止回写失效 `ctx`。

### 失败路径

| 触发 | 行为 | 用户可见 |
|---|---|---|
| 未配模型（设为 `llm` 的一侧） | 该侧不请求，返回 `unconfigured`；另一侧照常 | 一条提醒，说明如何配 `summarizer.models` |
| 单次超时 | 换下一个模型，进入 `cooling_down` | 无，除非整链失败 |
| 整链失败 | 跳过本次压缩，失败计数加 1 | 一条失败提示 |
| 熔断 | 停止自动压缩，等手动触发或重启 | 一条熔断提示与恢复办法 |
| 外部取消（shutdown、切分支） | 立即收手，返回 `aborted`，不写 draft、不计数、不进冷却 | 无 |
| 部分预热失败 | 只丢弃失败 key，保留 `ready` 的产物 | 无 |

## 验收

每个 AC 先写测试并确认失败，再实现。命令在仓库根执行。

### AC1 配置校验一次报全

- 边界：`config` 模块。
- 输入：空目录、坏 JSON、未知字段 `summarizer.model`、`watermark.tokens: "128k"`、`pageRetentionMs: -1`、`toolMode: "auto"`、`phaseMode: "auto"`、`referenceTemplate` 缺 `{path}`。
- 输出：文件缺失时返回上表全部默认值。坏输入一次列出全部错误，每条带字段路径，顺序稳定。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/config/config.test.ts`
- 失败判据：只报第一条错误、静默丢未知字段、默认值缺项、错误不带路径。

### AC2 文档与依赖守卫

- 边界：`config` 的默认值、两份 README、`scripts/import-graph.mjs`。
- 输入：`DEFAULTS` 对象、`README.md` 与 `README.zh-CN.md` 的配置块。
- 输出：两份配置块的字段集合与默认值跟 `DEFAULTS` 全等。`check:imports` 输出 `ok: N files`。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/docs.test.ts` 与 `pnpm --filter pi-download-more-ram check:imports`
- 失败判据：文档多字段、少字段、默认值不一致、未知模块未登记、反向依赖被放行。

### AC3 冷页路径与幂等

- 边界：`cold-page` 的指纹、路径与写入。
- 输入：同一 `sessionKey`、`entryId` 与内容连写两次，再用不同内容写一次。会话 ID 含 `/` 与空格。
- 输出：路径为 `<agentDir>/pi-download-more-ram/pages/<sessionKey>/<entryId>-<fingerprint>.md`，`sessionKey` 已做白名单替换。同内容第二次不写盘，`mtime` 不变。读回内容与写入全等。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/cold-page/store.test.ts`
- 失败判据：二次写改 mtime、路径不含指纹、目标文件先出现后补内容、路径逃出 `agentDir`。

### AC4 冷页读回与清理

- 边界：`cold-page` 的读回与惰性清理。
- 输入：三份文件，`mtime` 分别是 1 天前、40 天前、损坏的 `.summary.json`。分别用 `pageRetentionMs: 2592000000` 与 `0` 跑清理。
- 输出：30 天配置只删 40 天那份。`0` 时一个不删。损坏缓存当不存在，读回返回未命中，不抛错。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/cold-page/prune.test.ts`
- 失败判据：删新文件、`0` 仍删、损坏文件导致启动失败、清理删掉目录本身。

### AC5 摘要请求双保险与分块

- 边界：`summary` 的提示词与分块。
- 输入：4 条消息加一条旧摘要，一条已有的 `When checking <topic>, read <path>` 指针，`chunkMaxTokens` 设小值。注入 fake `complete` 记录请求，冷页落盘结果用 fake 桩。再加一例：首段回复没有 topic、第二段有。
- 输出：请求不带工具定义。提示词是简短英文，禁调工具句只有一处，占位符只有 `{topic}`，不出现 `{path}`，历史归档声明原样出现，没有复述字段含义的句子。指针按 `referenceTemplate` 由程序渲染，`{path}` 等于冷页实际落盘路径，与模型返回文本无关。已写入摘要的历史指针逐字保留。`{topic}` 取第一个非空的 topic 段，换行与多余空白折叠成一行，按 Unicode 码点截断到 80（emoji 不会被切成孤立代理）。模型抄写的指针按模板结构整行丢弃，正常事实不误删。消息按顺序贪心装块，单条消息不拆，块内 token 和不超过 `chunkMaxTokens`：能整除时块数等于 `ceil(tokens / chunkMaxTokens)`，单条超预算时块数可以更多。拼接顺序稳定，首尾不丢。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/summary/prompt.test.ts`
- 失败判据：请求带工具、提示词要求模型写 `{path}`、提示词夹中文模板或冗余说明、禁调工具句重复、指针路径取自模型文本而非落盘结果、历史指针被改写、首段无 topic 时丢主题、分块丢尾部、拼接顺序随哈希变化。

### AC6 回退、冷却与熔断

- 边界：`summary` 的回退链与状态机。
- 输入：`models: ["a", "b"]`，a 抛错、b 成功。再注入连续 3 次全失败。再分别在 `cooldownMs` 未到与已到时触发压缩。
- 输出：请求顺序是先 a 后 b，结果 `ok`。全失败时 `SummaryOutcome` 依次为 `failed`、`failed`、`failed`，`SummarizerHealth` 从 `idle` 到 `cooling_down`，计数满 3 后到 `circuit_open`。冷却内不发自动请求；带 `manual` 的手动压缩在冷却期与熔断期一样放行一次。外部取消返回 `aborted`，不计数、不进冷却。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/summary/health.test.ts`
- 失败判据：跳过回退、冷却内仍请求、冷却期手动被拒、熔断后每轮仍请求、取消被算成失败、用布尔标志替代枚举。

### AC7 未配模型、双模式纯程序与按任务合并

- 边界：`summary` 的两侧模式分支。
- 输入：`toolMode: "programmatic"`、`phaseMode: "llm"`、`models: []`，带超大工具输出与早期消息。再换成两侧都 `"llm"` 且 `models: []`。再换成两侧都 `"programmatic"`。两条旧摘要各含一个未完成项与一个已完成项。
- 输出：第一种里工具输出走纯程序抽取，零模型请求；早期阶段返回 `unconfigured`，只产生一条提醒。第二种两侧都返回 `unconfigured`，零请求。第三种全部纯程序抽取，零请求。合并结果保留两个未完成项，已完成项去重。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/summary/merge.test.ts`
- 失败判据：未配模型时自动把 `llm` 一侧切纯程序、`programmatic` 一侧仍发请求、两侧开关互相覆盖、合并丢未完成项、已完成项重复。

### AC8 生效水位与切点

- 边界：`compaction` 的纯规划。
- 输入：`contextWindow: 200000`、`watermark.tokens: 128000`、`smallWindowReserveTokens: 16384` 的 10 万 token 与 13 万 token 历史。再来一个 `contextWindow: 100000` 的小窗口。
- 输出：生效水位线是 `min(128000, 183616) = 128000`。13 万时返回切点，切点前条目全进摘要候选，切点后原样保留。10 万时返回 `undefined`，计划为空。小窗口的生效水位线是 `min(128000, 83616) = 83616`。同一份 10 万 token 输入带 `manual: true` 时返回切点：手动 `/compact` 不看水位线，切点算法与其他情形一致。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/plan.test.ts`
- 失败判据：窗口装不下水位线时仍按 128000 判、切点落进热区、自动路径低水位也产出 draft、生效水位线为负时崩溃。

### AC9 双预算、硬顶与替换

- 边界：`compaction` 的切点与 `context_edit` 挑选。
- 输入：先来 8 轮短历史把总量推过水位线，接一条 65000 token 的工具输出，再接 3 个短回合；`hotZone.minTokens: 16000`、`minTurns: 4`、`maxTokens: 64000`、`toolOutputOffloadTokens: 8000`。单条 60000 token 的输出配 3 个短回合只有 6 万多 token，先被水位线挡下，构造不出替换。
- 输出：平时取两个预算里更宽松的。越 `maxTokens` 时先挑超大工具输出替换成摘要加本地路径。替换后仍超才缩轮次，缩轮只做一次，热区不为空。同一条输出不出现两次替换。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/offload.test.ts`
- 失败判据：先缩轮后替换、反复替换同一条、热区缩到空、越硬顶仍提交、死循环。

### AC10 预热协调器

- 边界：`compaction` 的异步预热。
- 输入：同一 key 连发 3 次 `turn_end`。`maxConcurrency: 2` 时发 5 个不同 key。中途调用 `abortAll()`。
- 输出：同 key 只发一次请求。不同 key 同时在途不超过 2。状态是 `pending` 到 `ready` 或 `failed`。`abortAll()` 后所有在途 `AbortSignal.aborted` 为 `true`，且不再写缓存。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/compaction/prewarm.test.ts`
- 失败判据：同 key 重复请求、超并发、abort 后仍写盘、预热水位以下也启动预热。

### AC11 提交 draft 与记账

- 边界：`extension` 接 `agent_before_settle`。
- 输入：fake pi API，13 万 token 历史，`guidance.includeGitStatus: true`，fake `git` 返回固定快照。
- 输出：返回一个 `compaction` draft，`firstKeptEntryId` 等于预期切点，`summary` 含归档声明、凭据与冷页路径，`details` 带页面路径列表（按首次出现去重），不带 `continue: true`。`pi.appendUsage` 调用一次，token 数大于 0；一次压缩分多块请求时，记录的用量是各块之和。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/extension/draft.test.ts`
- 失败判据：不返回 draft、出现 `continue: true`、`tokensBefore` 由扩展填、路径缺失、`appendUsage` 未调用或重复调用。

### AC12 零改动与分支隔离

- 边界：`extension` 的低水位与 `/tree`。
- 输入：9 万 token 历史到 `turn_end`。触发 `session_before_switch` 与 `session_shutdown`。再切到另一个分支，历史里带旧分支的预热产物。
- 输出：`turn_end` 后会话条目数不变，系统提示词字节哈希不变。切换事件后 `abortAll()` 已调用，零回写。新分支只读自己的 `getBranch()`，旧分支预热结果不落到新分支。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/extension/tree.test.ts`
- 失败判据：低水位写 entry、提示词哈希变化、shutdown 后在途预热仍写、复用内存分支状态、跨分支命中缓存。

### AC13 压缩分流与命令

- 边界：`extension` 的 `session_before_compact` 与命令。
- 输入：未达线时 pi 触发 `session_before_compact`。已达线但整段历史落热区时再触发一次。手动 `/compact 只保留测试结论`。`/ram-status`。
- 输出：未达线返回 `{ cancel: true }`。已达线却没有计划时返回 `undefined`，交回 pi 原生压缩。手动 focus 进入本扩展管线，focus 文本出现在摘要提示里。`/ram-status` 输出水位、预热、熔断三段，零 entry 写入。
- 命令：`pnpm --filter pi-download-more-ram exec vitest run test/extension/commands.test.ts` 与 `pnpm --filter pi-download-more-ram test:e2e`
- 失败判据：未达线仍自动压缩、越线无计划时仍 cancel（堵死 pi 兜底，手动 `/compact` 同样算）、focus 丢失、命令写 entry、status 缺段、e2e 回合跑不通。

## 不做的

- 主模型缓存安全 fork 与空闲压缩，留 V2。
- 多次压缩的追加式分段链与二层合并，留 V2。V1 保持单次压缩单份摘要。
- 自定义 LLM 工具，包括读冷页、搜冷页。
- 回合中途强制压缩。回合边界之前只靠 pi 自己的兜底。
- 读回冷页自动升热页。
- 向量库、知识图谱、常驻反思工人。
- 跨会话全局记忆检索。
