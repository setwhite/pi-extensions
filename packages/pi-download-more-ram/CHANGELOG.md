# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。

## 未发布

- 加：读 `<agent-dir>/pi-download-more-ram/config.json`。只读，不写回；文件缺失时全部取默认值。
- 加：严格 JSON 校验。注释、尾逗号、重复键、未知字段、类型错、越界、缺占位符都算错误，一次报全，每条带字段路径。
- 修：`summarizer.reasoning` 之前只过校验、没有读取点，配了等于没配。现在按 pi 的思考级别（`off` 到 `max`）校验，并透传给每一次后台调用；不写或 `off` 时仍不发级别；模型没声明 `reasoning: true` 时也不发。
- 修：后台调用从 `ctx.modelRegistry.complete` 换成 `streamSimple(...).result()`。级别只在 `SimpleStreamOptions.reasoning` 上，`complete` 的第三参是 API 专用选项，会静默丢掉级别；流把 provider 错误与 `length` 写在 `stopReason` 里而不抛，不转异常就会当成一条空摘要记成功。附带变化：这类调用带模型的 `maxTokens` 作为输出上限。
- 修：后台调用补齐宿主契约。`streamSimple` 现在带 `sessionId` 与 `cacheRetention: "none"`，不再只带 `signal`：缺 `sessionId` 时 opencode-go 直接 400 `MissingSessionID`，而一次性摘要也不该写 prompt cache。路由键是会话内稳定的 `<sessionId>-ram`（空 ID 用随机 UUID）。不传 `headers`，鉴权头交回宿主合并。
- 修：`session_before_compact` 失败时不再返回 `{ cancel: true }`。以前宿主会抛 `Compaction cancelled`，pi 原生压缩兜底被一并吃掉，用户点 `/compact` 像是没反应。现在只有「自动触发且未达水位线」才 cancel，其余非 draft 结果都交回 pi。
- 修：扩展交出的 compaction 现在带 `usage`。手动 `/compact` 的后台花费此前永远记为 0。
- 修：冷页文件名带 kind 前缀（`phase-` / `turn-` / `entry-`），压缩按轮聚合，一页一轮。同一个 `entryId` 不再有两种语义，`archiveBranch` 也不再对同一内容算两次 SHA-256。
- 修：`## Pages` 由 `compaction` 层按 `ArchivedPage[]` 渲染：目录一行加每轮一条指针，上限 8 条，超出汇总成「另有 N 页在 <dir>」。以前指针条数等于摘要次数，37 页只剩 2 条，还重复指向同一段问候。`details` 升级为 `{ directory, pages }` 结构化索引。
- 修：纯程序摘要的路径抽取认 `\\`、`/`、`file://` 与 `%20`，带空格的长路径不再被截成 `20Liu/Desktop/...`；事实按类别与归一化路径去重并设上限；预览按码点截断，不再切出孤立代理。
- 修：预热与正式压缩各持一份健康熔断。预热失败不再把正式压缩打进冷却；`/ram-status` 分两行显示两侧健康、`last error` 与剩余冷却时间。
- 修：失败原因全链路透出（回退链、`SummaryResult.failed`、`HealthState.lastError`、预热槽位）。确定性错误（4xx、缺会话头、鉴权）不再白跑第二轮回退。
- 修：准入判定前移到落盘之前。冷却期与熔断期一个字节都不写。
- 修：通知只在刚发生失败时出现一次，熔断转变并入同一条；纯跳过静默，不再每轮刷「Run /compact to try once」。
- 修：`/ram-status` 的用量与水位判定共用同一个函数。宿主返回 `tokens: null`（压缩刚结束）时显示 `used <N> (estimated)`，不再写 `used unknown`。
- 加：走真实 pi-ai / opencode-go 包装层的 fetch 级契约测试，离线断言 `x-opencode-session`、无 prompt cache 与 `reasoning_effort`。
- 修：`session_before_compact` 只在 `reason: "threshold"` 且未达水位线时 cancel。`reason: "overflow"` 一并 cancel 时，pi 会抛 `Compaction cancelled` 并把超窗重试静默吃掉：被中断的回合既不压缩也不重试。
- 修：未配模型并入准入判定。以前默认配置 `models: []` 先落一页冷页再放弃，而且每个回合弹一条提醒；现在写盘前就挡下，提醒按会话去重一次。
- 修：纯程序摘要的路径抽取在长单行上是二次复杂度，120KB 一行要 2 秒，同步调用直接卡住 agent 循环。改成有长度界的锚点正则，空格只留给链接、`file://` 与盘符路径；没有扩展名的路径不再把同一行后面那条并进来。
- 修：失败分类不再把文案里的时长当状态码（`retry in 400 ms`、`after 405 ms`）。先读错误对象的 `status` / `statusCode`，文本兜底只认位于开头或紧邻 `HTTP` / `status` / `code` 的状态码。
- 修：`/ram-status` 的窗口兜底与水位判定共用同一次读数；没有活动会话时也输出四行，配置原因并入第一行。
- 修：`session_before_compact` 把事件的 `signal` 接到后台请求，用户中断压缩后请求立即停止。
- 修：失败提示里的候选模型列表按首次尝试去重，`retries` 走满后不再出现 `a, b, a, b`。
- 修：spec 的 AC3 路径补上 `kind` 前缀，与落盘路径一致。
- 修：路径抽取先吃整段 token，再切在「扩展名 + 边界」处。`.next`、`.config`、`.venv`、`/a/b.md/c.d` 这类点号目录以前被当成文件名截断，还会回吐一条 `/static/x.js` 式的伪绝对路径；顺带认回 `#L12`、反引号、`b.min.js`、`path:12` 这些结尾。
- 修：路径抽取的遮罩从「每命中一次重拼整行」改成单遍拼接，并按 10 条上限提前收手。1MB 单行 25k 条路径从 8.4 秒降到约 12 毫秒。
- 改：预热阶段的模型调用逐次记入 `usage`（`note: "prewarm"`），缓存命中的槽位不发请求、不记账。以前预热花费在会话统计里恒为 0。
- 改：预热与摘要升级为按轮封存块滚动预热加两阶段 Map-Reduce 合流。`turn_end` 并发预热热区前全部封存块并在全块就绪后自动预热无 `focus` 合流，到达水位线提交时复用内存、在途与磁盘 `.summary.json` 缓存（全命中时提交阶段零模型调用、零重复记账），仅并发补算缺失块；手动 `/compact <focus>` 复用已预热块摘要，只发一次带 `focus` 合流请求；二次及后续压缩将剥离旧外壳后的上代摘要传入合流。
- 修：分支投影对齐宿主视图。`readBranch` 继承最新 `compaction.summary` 并按 `firstKeptEntryId` 截取活跃条目，应用活跃 `context_edit` 删除与替换，同时提取 `toolCall`、`custom_message` 与 `branch_summary`，并将纯正文与冷页渲染头解耦。
- 修：切点、缩轮与冷页细节收口。切点与硬天花板缩轮严格落在完整轮边界，自动模式下热区加未封存零头不超硬顶时切点对齐最后封存块末尾；`session_before_compact` 禁止热区 `context_edit`；废弃 `phase-*.md`，预热只写受 `pageRetentionMs` 管辖的 `.summary.json` 缓存；空正文轮不落盘，纯工具轮以工具名列表作 `topic`；指针路径统一正斜杠加反引号并免疫 `$` 替换与 CommonMark 转义。
