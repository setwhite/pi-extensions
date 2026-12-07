# 0001 压缩归扩展所有，走回合边界的 compaction draft

水位线压缩由本扩展接管，不再交给 pi 的默认阈值压缩。

## 决定

- 主动压缩在 `agent_before_settle` 返回 `compaction` draft。扩展给 `summary`、`firstKeptEntryId`、`details`、`usage`，`tokensBefore` 与系统提示词检查点由 `appendCompaction` 补。
- pi 已经决定压缩时（自动阈值、手动 `/compact [重点]`），在 `session_before_compact` 用自己的切点与摘要顶掉 pi 的结果。这一轮不压就返回 `cancel: true`，把压缩留到下一轮。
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

- 切点与 token 估算要自己算。`prepareCompaction` 没从包根导出，只能用 `findCutPoint` 与 `estimateTokens` 拼等效结果。
- 手动压缩的手感要自己复刻。顶掉原生实现后没有等效输出，用户会以为 `/compact` 没反应。
- 覆盖范围变大。自动阈值、手动命令、超窗重试三条路都要落到同一个实现，漏一条就出现两套切点。
- 压缩只在回合边界生效。回合中途爆窗只能靠 pi 自己的兜底，扩展接不住。
- 这一轮不压时水位线继续上涨。用户看到的是提示而不是压缩，需要知道下一步该做什么。
