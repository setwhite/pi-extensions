# 0001 接管自动与手动压缩，走 boundary draft

## 问题

pi 原生压缩在 `窗口 - 16384` 触发，切点按 `keepRecentTokens` 向后累加。这两个数都不是我们要的。要控住时机与切点，只剩接管一条路。

## 选项

1. 只在 `session_before_compact` 换摘要，时机与切点听 pi。
2. 接管自动压缩，手动 `/compact` 交回原生。
3. 自动与手动都接管。

## 选了

3。

## 理由

- 只换摘要时切点由 pi 先算好，热区交不出去，轮次骨架无从谈起，且 pi 的切点会落在一个提问中间（`docs/compaction.md:104`）。
- `ctx.compact()` 第一句就是 `await this.abort()`（`dist/core/agent-session.js:2365-2368`），做不了空闲切换，所以只能自己写 draft。
- 扩展写不了 `context_edit`，也写不了 `compaction`。唯一入口是 boundary 返回的草稿（`dist/core/agent-session.js:650-670`）。
- 手动与自动走同一套切点，行为一致；`/compact <重点>` 的重点文本我们自己拼进请求。

## 代价

- `cancel` 的语义很重：宿主收到就不写 entry，也不再走原生压缩。用户敲了 `/compact` 却什么都没发生，只能靠提示补救。
- 切点与 token 估算要自己算。`prepareCompaction` 没从包根导出，只能用 `findCutPoint` 与 `estimateTokens` 拼等效结果。
- 自动阈值、手动命令、超窗重试三条路都要落到同一实现，漏一条就出现两套切点。
- 接管之后没有第二个人兜底。预热失败时只能放行原生压缩，不能一直 `cancel`。
