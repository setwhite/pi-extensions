# prewarm

- `start` 只保留一份在途与一份就绪产物，键是分支根条目 id；换分支两者都作废。
- `wait` 返回 `ready` / `failed` / `timeout` / `aborted` / `none`，不抛。
- 请求走 `modelRegistry.streamSimple`，带主会话 `sessionId`；退避是 `backoffMs * 2 ** attempt`。未判明可重试的错误直接失败，避免在压缩边界白等。
- 请求的 `messages` 是主会话 `llmMessages` 的原样拷贝，只在末尾追加一条 `user`；任何重排都会破坏前缀缓存。
- 预热只产出待提交产物。只有边界确认本轮会压缩且未被 Esc 打断，才写页与 index。
- 产物的 `pages` 是本次页清单覆盖的全部页（含旧页）；详情合并时按路径去重。
