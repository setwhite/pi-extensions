# 0001 接管自动与手动压缩，走 boundary draft

pi 原生压缩在“窗口 - 16384”触发，切点按 `keepRecentTokens` 向后累加，这两个数都不是我们要的。要控住时机与切点，只能接管自动与手动两条路。

- 只换摘要时切点由 pi 先算好，热区交不出去，切点还可能落在提问中间。
- `ctx.compact()` 第一句就是 `await this.abort()`，做不了空闲切换，只能自己写 draft。
- 扩展写不了 `context_edit` 或 `compaction`，唯一入口是 boundary 返回的草稿。
- 手动与自动走同一套切点；`/compact <重点>` 的重点文本自己拼进请求。

代价：`cancel` 很重，用户敲了 `/compact` 可能什么都不发生；切点与 token 估算要自己算；三条路都要落到同一实现；预热失败时只能放行原生压缩。
