# prewarm

- `start` 只保留一份在途与一份就绪产物，键是分支根条目 id；换分支两者都作废。
- `wait` 返回 `ready` / `failed` / `timeout` / `aborted` / `none`，不抛。
- 请求走 `modelRegistry.streamSimple`，带主会话 `sessionId`；退避是 `backoffMs * 2 ** attempt`。未判明可重试的错误直接失败，避免在压缩边界白等。
- 请求的 `messages` 是主会话 `llmMessages` 的原样拷贝，只在末尾追加一条 `user`；任何重排都会破坏前缀缓存。
- 页清单只含最新规划的页。旧页不重新读盘，也不发给模型重写。
- 预热只产出待提交产物。只有边界确认本轮会压缩且未被 Esc 打断，才写页与 index。
- 替换就绪产物时，仍被引用的待写文件沿用原落盘位置。再次搬运先用待写 index 的内容，新 index 取代旧 index 后不再写旧文件。
- 从当前分支的压缩条目确认原生摘要。只继承上一份摘要仍保留的段落，不解析目录标题，也不新增落盘字段。
- 产物的 `pages` 是本次新页和继承的旧页；详情合并时按路径去重。
