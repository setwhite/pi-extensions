# 0001 压缩归扩展所有，走回合边界的 compaction draft

水位线压缩由本扩展接管，不再交给 pi 的默认阈值压缩。

## 决定

- 主动压缩在 `agent_before_settle` 返回 `compaction` draft。扩展给 `summary`、`firstKeptEntryId`、`details`、`usage`，`tokensBefore` 与系统提示词检查点由 `appendCompaction` 补。
- pi 已经决定压缩时（自动阈值、手动 `/compact [重点]`），在 `session_before_compact` 用自己的切点与摘要顶掉 pi 的结果。
- 只有「阈值触发且未达本扩展水位线」返回 `{ cancel: true }`，这是本扩展主动接管。超窗重试与手动 `/compact` 都不 cancel：前者是 pi 中断回合后的恢复路径，cancel 会把它变成既不压缩也不重试。其余任何非 draft 结果——切不出计划、整链失败、冷却、熔断、未配模型、外部取消——一律返回 `undefined`，把兜底交回 pi 原生压缩。
- 交出的 compaction 带本次后台调用的 `usage`，宿主管这条路径的记账。
- 手动 `/compact [重点]` 的重点文本由扩展自己取用，作为摘要提示的一部分。原生实现不再执行。
- 不注册工具，不加 `promptSnippet` 与 `promptGuidelines`。压缩前后 provider 收到的系统提示词字节一致。
- 生效阈值取 `min(水位线, 窗口安全线)`。窗口装不下水位线的小模型自动降级，不需要单独配置。
- 压缩只写 `compaction`，不用 `context_edit` 分批折叠早期消息。一条 compaction 顶掉一整段，会话文件不随压缩次数线性增长。
- `/tree` 不做专门适配。compaction 落在当前分支上才生效，导航到写入点之前它自动失效。

## 为什么

- 扩展拿不到 `appendContextEdit`，也拿不到 `appendCompaction`。唯一写入路径是回合边界的 draft，见 [0006](../research/0006-pi-runtime-capabilities.md) 第 1 节。
- `session_before_compact` 的切点由 pi 先算好。只换摘要不换切点，等于把热区交给 pi 的 token 规则，轮次预算无从谈起。
- `ctx.compact()` 第一步就 abort 当前 run，做不了空闲切换。
- `context` 与 `context_with_system` 每请求重算，改一次前缀就全失效。`context` 还会把所有 system 消息折叠成一个 head。
- 系统提示词零改动是前缀缓存的前提。注册工具的同类方案做不到，见 [0005](../research/0005-pi-blackhole-engineering.md) 第 9 节。
- ctx 在 `newSession`、`fork`、`switchSession`、`reload` 之后失效。compaction 落在会话里而不是进程内存，天然跨过这四次重建。

## 代价

- `cancel` 的语义比看上去重：宿主收到它直接抛 `Compaction cancelled`，既不写 entry，也不会再走原生压缩。扩展自己产不出草稿时，用户点了 `/compact` 就是「什么都没发生」。原生摘要走自己的路由键，在 opencode-go 上能成功，是真实可用的兜底。
- `cancel` 只在阈值触发上表达「还不到本扩展动手的时候」。到了线却压不出来，说明问题在扩展这边，不能让用户承担。超窗是 pi 已经中断了回合、等着重试的时候，这里 cancel 等于把恢复路径也一并关掉，用户看不到任何结果。
- 切点与 token 估算要自己算。`prepareCompaction` 没从包根导出，只能用 `findCutPoint` 与 `estimateTokens` 拼等效结果。
- 手动压缩的手感要自己复刻。顶掉原生实现后没有等效输出，用户会以为 `/compact` 没反应。
- 放行原生压缩意味着两条摘要路径并存：同一次失败后，用户可能看到扩展的提示，随后 pi 自己写了一条摘要。这是有意为之——宁可换一条能成功的路，也不堵死压缩。
- 覆盖范围变大。自动阈值、手动命令、超窗重试三条路都要落到同一个实现，漏一条就出现两套切点。
- 压缩只在回合边界生效。回合中途爆窗只能靠 pi 自己的兜底，扩展接不住。
- 这一轮不压时水位线继续上涨。用户看到的是提示而不是压缩，需要知道下一步该做什么。
