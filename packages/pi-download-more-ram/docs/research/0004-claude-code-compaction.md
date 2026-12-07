# Claude Code 上下文压缩机制调研

调研时间：2026-12-06。范围：Claude Code 终端版与 Claude 平台 API 的压缩机制，截止当前最新版本 v2.1.337。

信源分级写在正文里：

- 一手：Anthropic 官方文档、官方博客、官方 changelog、GitHub 官方仓库。
- 逆向：对发布产物做反编译或源码还原的分析，非官方，会随版本漂移。
- 社区：GitHub Issues、Hacker News、linux.do 的真实用户反馈。

## 结论

1. Claude Code 不是"一种压缩"，是五层：工具输出写入时落盘、microcompact 清旧工具结果、auto-compact 自动全量摘要、idle compaction 空闲摘要、手动 `/compact` 与 `/rewind` 局部摘要。越往下越贵，越有损。
2. 阈值按模型窗口算。1M 模型自 v2.1.334 起默认 auto 窗口 400K，实际在约 367K 触发。官方对 200K 窗口的表述是"在 200K 边界压缩"，没给具体数字。
3. 这次下调是成本决策，官方没有公布评测。社区质疑集中在 GitHub Issue 113413，仍开放。
4. 空闲压缩在 1 小时缓存到期前动手：约 54 分钟空闲、上下文至少 200K、会话在 1 小时 TTL 上。API key 默认 5 分钟 TTL，基本不触发。
5. 压缩是客户端发起的一次独立摘要请求，复用主会话的 system prompt、工具定义和消息前缀，用主模型。没有后台小模型。
6. 压缩后只回填能从磁盘重建的内容。对话里的临时指令不保证存活。
7. 大工具输出确实落盘并留路径。Bash、MCP、Read 各有一条阈值，细节见第 1 节。
8. 前缀缓存是设计约束，不是优化项。压缩请求本身要 cache-safe fork；microcompact 优先挑缓存已冷的时刻清；已经原样发出去的内容不再改写。
9. 服务端压缩 API 和 Claude Code harness 是两套实现。API 用 `compact_20260112` 阈值压缩或 `compact-2026-09-04` 按需压缩；Claude Code 文档描述的仍是自己的客户端摘要。
10. 社区失败模式很集中：压缩后否认自己做过的事、丢掉最后一条用户要求、摘要反过来压过 `.claude/rules`。根因是摘要只讲故事，不给凭据。
11. 磁盘上的 transcript 一直在，但摘要不给指针，模型不会主动去读。这正是"原件落盘加路径回查"要解决的问题。
12. 对 pi-download-more-ram：抄写入时落盘、路径加预览、缓存安全 fork、冻结已发送内容；避开每轮改写前缀、用摘要替代凭据、只按 token 不按轮次保留热区。

## 依据

### 1. 五层机制与触发边界

| 层 | 触发 | 动什么 | 代价 |
| --- | --- | --- | --- |
| 工具输出落盘 | 单条输出超限，写入时 | 原文存文件，上下文只留预览和路径 | 一次磁盘写 |
| microcompact | 每次请求前，另有时间触发（逆向） | 旧工具结果内容替换为占位符 | 可能击穿前缀缓存，实现上尽量避开 |
| auto-compact | 上下文到水位线 | 全量摘要，替换旧对话 | 一次摘要请求，整段前缀失效 |
| idle compaction | 空闲约 54 分钟且上下文够大 | 同 auto-compact | 同上，但赶在缓存过期前 |
| `/compact`、`/rewind` | 用户主动 | 全量或局部摘要 | 同上，可控 |

工具输出落盘有三条官方规则。Bash 命令输出超过约 30,000 字符时，Claude 收到的是会话目录里一个文件的路径、最多 2,000 字符的预览，超出 64 MiB 的部分截断；失败命令只给一段约 10,000 字符的头尾摘录，不给路径。https://code.claude.com/docs/en/tools-reference#output-limits

MCP 工具结果超过 25,000 token，或没有声明上限的文本结果超过 50,000 字符，会存进会话的 `tool-results` 目录，位置在 `~/.claude/projects/` 下，上下文里换成一条点名文件路径的消息。https://code.claude.com/docs/en/mcp#mcp-output-limits-and-warnings

Read 单次默认最多 25,000 token，整文件超过 256 KB 直接拒绝，让模型用 `offset` 和 `limit` 分页读，或改用 Grep。超限时返回第一页并标注 `PARTIAL view`。https://code.claude.com/docs/en/tools-reference#large-files

落盘文件有 1 GB 上限，超了预览里会说明文件被截断，v2.1.265 加入。https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md

microcompact 没有官方专页。官方文档只在一处提到"清理旧工具结果"：`/usage` 把这种缓存未命中算作 expected rebuild，不算故障。https://code.claude.com/docs/en/costs 具体实现没有官方文档。逆向分析称它在每次请求前运行，只清白名单工具的产出，比如 Read、Bash、Grep、Glob、WebSearch、WebFetch、Edit、Write，Agent 和 MCP 的结果不动；一条路径是距上次 assistant 消息超过约 60 分钟、判断缓存已冷时，把除最近 5 条外的结果替换成 `[Old tool result content cleared]`；另一条是缓存还热时走服务端 cache edits，不动本地消息。https://github.com/ximing/claude-code-source/blob/main/articles/09-context-compaction.md 这部分属于逆向，非官方。

auto-compact 的边界在模型窗口。官方文档给了一张例外表：Sonnet 4.6 和 Opus 4.6 不开扩展上下文时在 200K 边界压缩；关掉 1M 上下文时同样回到 200K；当前原生 1M 模型默认在约 400K 压缩；云端会话可能更早。https://code.claude.com/docs/en/model-config#default-auto-compact-thresholds

空闲压缩的条件写得很死：交互式终端、VS Code 面板或桌面版本地会话；auto-compact 开着；会话在 1 小时缓存 TTL 上；上下文达到阈值，默认 200,000；空闲约一小时且电脑不睡眠。终端提示以 `Compacted while idle` 开头。https://code.claude.com/docs/en/settings-reference#idlecompaction 官方 changelog 把时间写成"约 54 分钟"，正好卡在 1 小时缓存过期前。https://claude.com/changelog/claude-code-idle-compaction

手动压缩有两种粒度。`/compact focus on the auth bug fix` 让摘要偏向指定主题；`/rewind` 选一条消息后可以"从这里往后摘要"或"从这里往前摘要"，只压一段。https://code.claude.com/docs/en/context-window#when-your-context-fills-up

### 2. 水位线与版本演进

1M 模型的默认窗口在 v2.1.334 从 1M 降到 400K。官方文档写得很直白：`auto` 是 Anthropic 按模型调的窗口，目标是"成本和性能最优"，当前原生 1M 模型取 400K，压缩在约 367K 触发。要拿回 1M，运行 `/autocompact 1M`。https://code.claude.com/docs/en/model-config#compaction-near-400k-on-a-1m-model

367K 这个数可以拆开看。400K 减 20K 摘要输出预留，再减 13K 触发缓冲，正好 367K。20K 和 13K 两个常量来自逆向分析，官方只给结果数字，没给公式。https://github.com/ximing/claude-code-source/blob/main/articles/09-context-compaction.md 按同一公式，200K 模型落在约 167K，但官方对 200K 只写"200K 边界"，没有具体数字，这一条算推断。

窗口可以按五个层级改：`/autocompact 500k` 保存到当前模型的 `modelSettings`；`autoCompactWindow` 设所有模型；`--autocompact` 管一次启动；`CLAUDE_CODE_AUTO_COMPACT_WINDOW` 管脚本和云环境；子代理可以单独设。下限 100K，上限是模型窗口。https://code.claude.com/docs/en/model-config#set-the-auto-compact-window

有四类会话不受 400K 限制：每次请求的系统提示、工具和指令文件超过约 180K 时会话窗口被抬高；恢复一个已经超过 400K 的会话时先用 1M 直到压缩；桌面定时任务、云定时任务、自托管环境用 1M；v2.1.334 之前的版本用 1M。https://code.claude.com/docs/en/model-config#sessions-that-run-past-400k-on-auto

降窗口的理由只有一句"为长会话降成本"。社区要求公布评测，Issue 113413 至今开放，标签里有 regression。原文：`The only reason given anywhere is that auto is "tuned per model for the best cost and performance"`。https://github.com/anthropics/claude-code/issues/113413

空闲压缩的阈值也能改。`CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` 默认 200,000，低于 100,000 会被抬到 100,000；`idleCompaction: false` 直接关掉，两者都要 v2.1.290 以上。https://code.claude.com/docs/en/settings-reference#change-the-idle-compaction-threshold

UI 侧还有三条线，来自逆向分析：剩余 20K 出警告，剩余 13K 触发自动压缩，剩余 3K 进入阻塞、只能手动压。这和官方的 367K 数字对得上，但官方没有公开这三条线。https://github.com/openedclaude/claude-reviews-claude/blob/main/architecture/11-compact-system.md

### 3. 压缩流水线

#### 3.1 压缩什么，不动什么

官方给了一张"压缩后什么还在"的表。https://code.claude.com/docs/en/context-window#what-survives-compaction

会被摘要掉的：对话消息、工具调用与结果、hook 之前加进上下文的内容、带 `paths:` 的规则、子目录里的 CLAUDE.md。后两类在触发文件被读写时会按需重新加载，但压缩本身会把它们当普通对话处理。

原样保留或从磁盘重建的：

| 内容 | 压缩后 |
| --- | --- |
| 系统提示词、output style | 继续生效 |
| 项目根 CLAUDE.md、无路径限定的规则 | 从磁盘重新注入 |
| auto memory | 从磁盘重新注入 |
| skill 描述 | 按当前 skills 重建，需 v2.1.304 以上 |
| plan 模式写下的计划 | 从磁盘重新注入 |
| git status 快照 | 重新读一次仓库 |
| 最近读写的文件 | 最多 5 个，按修改时间倒序 |
| 调用过的 skill 正文 | 重新注入，单 skill 5K token、总计 25K token，超了先丢最旧的 |
| 后台命令、后台子代理 | 继续运行，并提醒模型别重复启动 |
| 匹配 `compact` 的 SessionStart hook | 重新执行，输出进入压缩后的上下文 |

文件回填有一个关键细节：超过 5,000 token 的文件不再回填内容，只留路径，标记从 `Read` 变成 `Referenced file`。https://code.claude.com/docs/en/context-window#what-survives-compaction 这已经是官方在用的"路径代替内容"做法。

v2.1.333 又收紧了一步：上传的文件、下载的文件、已保存的工具结果，压缩后不再重新挂回上下文，模型需要时自己去读。https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md

#### 3.2 摘要请求怎么发

官方文档写清了请求形状：压缩时发一次独立请求，重复会话的 system prompt、工具定义、被摘要的历史，末尾加一条摘要指令。缓存还热时，这次请求直接读主会话的前缀缓存，所以会话中途 `/compact` 的大部分输入按缓存价计费。隔了很久再压缩，缓存已冷，这段历史按未缓存输入重算，这就是恢复旧会话时压缩最贵的原因。https://code.claude.com/docs/en/prompt-caching#compacting-the-conversation

官方博客把做法叫 cache-safe forking：system prompt、用户上下文、系统上下文、工具定义全部和父会话一致，前面拼父会话消息，最后追加压缩提示词。这样从 API 看这次请求和父会话上一次请求几乎一样，前缀能命中。博客同时点明反面做法：单独发一个"帮我总结"的请求、不带工具、换 system prompt，前缀从第一个 token 就分叉，整段历史按全价计费。https://claude.com/blog/lessons-from-building-claude-code-prompt-caching-is-everything

用哪个模型，官方博客没直说。但缓存按模型隔离，换模型就命中不了前缀；逆向分析也明确写的是同一个模型。所以实际是主模型，不是后台小模型。https://code.claude.com/docs/en/prompt-caching#switching-models https://github.com/ximing/claude-code-source/blob/main/articles/09-context-compaction.md

#### 3.3 摘要提示词结构

服务端默认提示词是公开的，只有一段：告诉模型为上面的对话写摘要，目的是在未来的上下文里接着推进任务，原始历史可能读不到；要写状态、下一步、学到的东西，并用 `<summary></summary>` 包起来；提示词随模型不同而不同。https://platform.claude.com/docs/en/build-with-claude/compaction-threshold

Claude Code 客户端的摘要模板没有官方公开。两份独立的逆向分析给出同一套结构，可信度较高，但仍属二手：

- 先输出一个 `<analysis>` 草稿块，再输出 `<summary>`。
- 摘要固定九节：主要请求与意图、关键技术概念、文件与代码段、错误与修复、问题解决过程、全部用户消息、待办任务、当前工作、可选的下一步。
- 提示词前后各加一段禁用工具的声明。
- 写回上下文前剥掉 `<analysis>`，只留 `<summary>`。
- 摘要消息里带完整 transcript 的路径，以及"不要寒暄，直接继续"的指令。

https://github.com/openedclaude/claude-reviews-claude/blob/main/architecture/11-compact-system.md https://github.com/ximing/claude-code-source/blob/main/articles/09-context-compaction.md

九节模板里最值得注意的是"全部用户消息"。这一节就是为了对抗"最后一条要求丢失"，但 Issue 108711 说明它并不总是有效。

#### 3.4 失败、熔断与降级

摘要请求自己也可能超窗。逆向分析记录了三次重试：按 API 轮次分组，从最旧的消息组开始丢，能算出 token 缺口就按缺口丢，算不出就丢 20%，最多三次。https://github.com/ximing/claude-code-source/blob/main/articles/09-context-compaction.md

连续失败会熔断。逆向分析给出的常量是连续 3 次失败后本会话不再自动压缩，注释里提到 2026-03-10 有 1,279 个会话出现 50 次以上连续失败，每天浪费约 25 万次 API 调用。https://github.com/openedclaude/claude-reviews-claude/blob/main/architecture/11-compact-system.md

官方侧能看到的是结果。v2.1.336 加了"自动压缩放弃时给一行提示"；官方排障文档收录了 `Autocompact is thrashing` 错误，含义是压缩成功了但某个文件或工具输出立刻又把窗口填满，连续几次后停止重试。https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md https://code.claude.com/docs/en/troubleshooting#auto-compaction-stops-with-a-thrashing-error

#### 3.5 大工具输出怎么落盘

这一步发生在写入上下文的时刻，不是压缩时。官方三处规则已经列在第 1 节：Bash 3 万字符、MCP 2.5 万 token 或 5 万字符、Read 2.5 万 token。落盘后上下文里保留的是路径加预览，模型用 Read 或 Bash 自己回查。

这条路径不是没有代价。会话 transcript 本身也存在磁盘，位置是 `~/.claude/projects/<project>/<session-id>.jsonl`。https://code.claude.com/docs/en/glossary 但压缩摘要不带 transcript 的行号指针。HN 上一个 8K DOM 被压掉的案例说得很直接：`The transcript with the original markup is still sitting at ~/.claude/projects/ as a .jsonl file - the compaction summary just has no pointer back to it`。https://news.ycombinator.com/item?id=47096210

### 4. 服务端压缩 API 与 harness 的关系

服务端有两套压缩，外加一套清理。

阈值压缩：在 `context_management.edits` 里放 `{"type": "compact_20260112"}`，beta header 是 `compact-2026-01-12`。默认输入到 150,000 token 触发，最低可设 50,000。`pause_after_compaction` 让 API 在生成摘要后暂停，方便插入保留的最近消息；`instructions` 会完整替换默认摘要提示词，不是追加。https://platform.claude.com/docs/en/build-with-claude/compaction-threshold

按需压缩：beta header 是 `compact-2026-09-04`，请求体顶层放 `"compaction": {"type": "summarize"}`，API 只返回一个压缩块，`stop_reason` 是 `compaction`。它支持保留最近几轮、后台生成、保留 thinking，且不能和 `context_management` 同时用。官方推荐优先用按需压缩。https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand

上下文清理：`clear_tool_uses_20250919` 按阈值清旧工具结果，`clear_thinking_20251015` 管旧 thinking 块。这是"删"不是"摘要"，对应 Claude Code 的 microcompact。https://platform.claude.com/docs/en/build-with-claude/context-editing

和 Claude Code 的关系，官方博客给了一句：API 的压缩是"基于我们在 Claude Code 上学到的东西"做进平台的。https://claude.com/blog/lessons-from-building-claude-code-prompt-caching-is-everything

但两边不是同一套代码。Claude Code 文档描述的压缩始终是客户端发一次独立请求，重复自己的 system prompt 和工具，再读回摘要；没有提到 `compact_20260112` 或 `context_management`。https://code.claude.com/docs/en/prompt-caching#compacting-the-conversation 加上 Claude Code 要跑在 Bedrock、Vertex、Foundry 和网关后面，不能假设服务端 beta 一定可用，所以两套实现并存是合理推断。官方没有明说 Claude Code 以后会不会切到服务端 API。

### 5. 前缀缓存保护策略

规则本身很简单：缓存按请求开头做精确匹配，前缀里任何一个字节变了，后面全部重算，没有按文件或按段的缓存。https://code.claude.com/docs/en/prompt-caching#how-the-cache-is-organized Claude Code 因此把请求排成三层：系统提示词、项目上下文、对话。对话追加不影响前两层；改系统提示词会让三层全废。

围绕这条规则，Claude Code 做了五个取舍。

第一，压缩请求本身复用前缀。cache-safe fork 的目的不是省压缩那一次调用，而是让"最需要压缩的长会话"不按全价重算。https://claude.com/blog/lessons-from-building-claude-code-prompt-caching-is-everything

第二，microcompact 优先挑缓存已冷的时候动手。逆向分析的说法是：距上次 assistant 消息超过约 60 分钟，1 小时缓存已经过期，前缀反正要重写，这时删旧工具结果最划算；缓存还热时改用服务端 cache edits，不动本地消息。https://github.com/ximing/claude-code-source/blob/main/articles/09-context-compaction.md

第三，已经原样发出去的内容不再改写。逆向分析记录了工具结果替换状态的三分区：必须重放、冻结、可替换，只有从没原样发过的结果才参与当轮替换，否则前缀变化会打爆缓存。https://github.com/ximing/claude-code-source/blob/main/articles/09-context-compaction.md

第四，局部压缩优先保住前缀。`/rewind` 的"从这里往后摘要"保留更早的消息，那一段仍是原来的前缀，缓存能命中；"从这里往前摘要"把摘要插到保留段前面，前缀必然失效。https://github.com/openedclaude/claude-reviews-claude/blob/main/architecture/11-compact-system.md

第五，能回退就不压缩。官方明确建议：想放弃一条走错的路，用 `/rewind` 截断到已经缓存过的前缀，比压缩重建一个新前缀便宜。https://code.claude.com/docs/en/prompt-caching#compacting-the-conversation

压缩的缓存代价官方也承认：压缩会让对话层失效，项目上下文层跟着重建，即使文件没变；只有系统提示词层在提示词没更新时还能命中。https://code.claude.com/docs/en/prompt-caching#compacting-the-conversation

### 6. 社区真实踩坑

失忆与否认做过的事。Issue 75759 仍是 open，描述是压缩后模型"confidently claims it does not remember performing an action"，用户被迫重新解释已经完成的备份和文件写入。评论区给出的缓解办法都是同一类：把动作写成外部日志，压缩后用 SessionStart hook 注回去。https://github.com/anthropics/claude-code/issues/75759

进行中的内容被压掉。Issue 108711 是 2026-11-10 的新案例：一条消息里粘了约 150 KB 文本和 20 个附件，压缩在回合中途触发，附件因为落在 `/mnt/user-data/uploads/` 还在，粘贴正文没了；模型想用会话历史工具找回，返回的 transcript 停在上一轮，正好缺当前这条。https://github.com/anthropics/claude-code/issues/108711

摘要压过规则。Issue 27993 描述压缩摘要写"正在用 Lambda 日志验证"，而 `.claude/rules` 明确禁止这种做法，模型继续照摘要走，因为摘要读起来像指令。https://github.com/anthropics/claude-code/issues/27993 同类还有 4017（压缩后忽略 CLAUDE.md）、9796（项目上下文被抹）、29890（关键工作知识丢失）、3841（自动压缩后记忆丢失）。https://github.com/anthropics/claude-code/issues/4017 https://github.com/anthropics/claude-code/issues/9796 https://github.com/anthropics/claude-code/issues/29890 https://github.com/anthropics/claude-code/issues/3841

误判已完成。Issue 69905 的报告是压缩后模型把自己的改动当成仓库原有代码。https://github.com/anthropics/claude-code/issues/69905 这和 75759 是同一类：摘要没有"谁在什么时候改了什么"的凭据。

对 400K 的反弹。Issue 113413 的诉求是恢复 1M 默认、公布评测、给一个"所有模型包括未来模型"的选项。https://github.com/anthropics/claude-code/issues/113413 随后几天有多篇二手分析在教用户用 `/autocompact 1M` 拿回窗口，说明改动影响面不小。

HN 上的两种典型态度。一种要"压缩但保留全文访问"：`I want my agent to get compacted but also retain full access to the prior conversation via search and tool calls`。https://news.ycombinator.com/item?id=49226703 另一种直接否定摘要式压缩，认为有损摘要比没有信息更容易诱发幻觉。https://news.ycombinator.com/item?id=47096210

中文社区的观察类似。linux.do 有帖子直接问"为什么有一些 cc 在 compact 之后就失忆了"；另一帖转述 Claude Code 团队工程师的说法：压缩发生在上下文最满、上下文腐烂最严重的时候，模型判断力最差，最容易丢关键信息，所以更应该养成 rewind 的习惯。https://linux.do/t/topic/1780904 https://linux.do/t/topic/1979187 后一条是对 X 帖子的二手转述，不是官方原文。

### 7. 对 pi-download-more-ram 的直接做法

| 做法 | Claude Code 的证据 | 对我们的含义 |
| --- | --- | --- |
| 写入时就落盘，不留到压缩时 | Bash 3 万字符、MCP 2.5 万 token 就存文件 | 大工具结果一进来就写 `~/.pi/agent/pi-download-more-ram/`，上下文只放路径和预览 |
| 路径加短预览 | Bash 给 2,000 字符预览；MCP 给路径 | 预览要够模型判断"要不要回查"，不要给全文 |
| 超预算的文件只留指针 | 压缩后超过 5K token 的文件只留 `Referenced file` | 热区里的大文件同样只留路径，模型按需读 |
| 压缩请求复用主前缀 | cache-safe fork，同 system、同工具、同前缀 | 后台大模型写总结时，如果要省钱可以复用前缀；如果换模型，就接受一次全价，别假装能命中 |
| 已发送内容冻结 | 工具结果三分区，原样发过就不再替换 | 我们的水位线策略要加一条：任何已进入请求的块不再改写 |
| 缓存冷时再做破坏性清理 | time-based microcompact 等 60 分钟 | 平时不动会话；要清旧工具结果，等缓存过期或用户手动触发 |
| 优先回退而不是压缩 | 官方建议用 `/rewind` 截断到已缓存前缀 | pi 的 `/tree` 分支切换应优先复用已有前缀，不要每次切分支都压一遍 |

明确要避开的坑：

1. 不要在回合中途压缩。Issue 108711 的根因就是压缩发生在当前用户消息还没处理完的时候，正文被摘要替换，附件却还在。我们的触发点放在回合边界。
2. 不要让摘要替代凭据。摘要里必须写清文件路径、命令、退出码、提交号、哪些步骤已完成。Claude Code 的失败案例几乎都是"摘要只叙事，没有收据"。
3. 不要只保留最近 N 轮。Claude Code 官方的回填只有"最近 5 个文件"，没有轮次预算；逆向的 session memory 路径有 10K 最少、5 条文本消息、40K 上限三个数。我们的 token 预算和轮次预算同时生效，是对这个空白的补齐。https://github.com/openedclaude/claude-reviews-claude/blob/main/architecture/11-compact-system.md
4. 不要无上限回填。回填太多会立刻把窗口重新填满，触发 thrashing。官方排障文档专门写了这个循环。https://code.claude.com/docs/en/troubleshooting#auto-compaction-stops-with-a-thrashing-error
5. 不要让摘要变成指令。摘要要以"这是历史，遇到规则冲突以磁盘上的规则为准"的口气注入，否则会复现 Issue 27993。
6. 不要静默丢内容。Issue 108711 最伤的是"UI 没有任何提示"。我们压缩时要给一行可核对的清单：保留了什么、落盘了什么、丢了什么。
7. 不要把后台总结模型的选择和前缀缓存混在一起谈。用独立大模型写总结，换来的是不阻塞主回合、不受主上下文腐烂影响；代价是这次总结读不到主会话缓存。两者只能选一个，别指望兼得。

### 8. 信源性质对照

| 结论 | 性质 | 链接 |
| --- | --- | --- |
| 五层机制、阈值、回填清单、落盘规则 | 一手 | code.claude.com/docs、platform.claude.com/docs |
| 400K 默认与 367K 触发 | 一手 | model-config#compaction-near-400k-on-a-1m-model |
| 空闲压缩 54 分钟、200K、1h TTL | 一手 | claude.com/changelog/claude-code-idle-compaction、settings-reference#idlecompaction |
| cache-safe fork | 一手 | claude.com/blog/lessons-from-building-claude-code-prompt-caching-is-everything |
| 9 节摘要模板、13K/20K/3K 常量、microcompact 内部路径、熔断 3 次 | 逆向，非官方 | openedclaude/claude-reviews-claude、ximing/claude-code-source |
| 服务端三套 API 的参数与 beta header | 一手 | platform.claude.com/docs |
| 失忆、规则失效、进行中内容丢失 | 社区 | GitHub Issues、HN、linux.do |

## 未决

1. 400K 默认背后的评测没有公开。Issue 113413 仍在开放，官方只给了一句成本理由。我们无法判断 400K 对任务成功率的真实影响。
2. 客户端摘要提示词的全文没有官方版本。九节模板来自两份逆向分析，不能保证 v2.1.337 仍然一致；节名和顺序可能已经变化。
3. microcompact 的 cached 路径是否对所有用户开启没有证实。逆向分析称它由内部 flag 控制、只对 Anthropic 员工开放；如果是真的，外部用户的热缓存清理行为会和文档描述不同。
4. 压缩是否保留"最近 N 轮"没有官方口径。官方只说最多回填 5 个文件；逆向的 session memory 路径有 10K/5 条/40K 三个数，但它是一条实验路径，不等于主路径。
5. 空闲压缩的 54 分钟和设置文档的"约一小时"是两个口径。54 分钟像是留了 6 分钟余量，但没有官方解释。
6. Claude Code 会不会改用服务端 `compact_20260112` 或 `compact-2026-09-04`，官方没有说。当前文档描述的是客户端路径。
7. 压缩摘要里到底有没有 transcript 路径，官方文档没有写。逆向分析和用户观察都说有，但也有人说后来消失了。这一条只能算二手。
8. pi 的 `/tree` 分支没有 Claude Code 的对应物。Claude Code 只有 `/rewind` 和局部压缩，分支切换后的摘要挂载点需要我们自己定。
9. 大工具结果落盘后的清理策略没有官方细节。只知道有 1 GB 上限和 `--no-session-persistence` 下的清理，保留多久、什么时候删，没有文档。
10. 用独立大模型写总结的成本模型没有实测数据。Claude Code 选择主模型是为了缓存，我们选择独立模型是为了不阻塞，哪边更划算需要用我们自己的会话分布去测。
