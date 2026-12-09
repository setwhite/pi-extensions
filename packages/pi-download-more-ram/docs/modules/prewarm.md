# prewarm

入口是 `src/prewarm/index.ts`：`PrewarmController`、`commitPrewarm` 与相关类型。

## 用法

- `start` 只保留一份在途与一份就绪产物，键是分支根条目 id；换分支两者都作废。
- `wait` 返回 `ready` / `failed` / `timeout` / `aborted` / `none`，不抛。
- 请求走 `modelRegistry.streamSimple`，带主会话 `sessionId`；重试按 `retryable()` 分类，退避是 `backoffMs * 2 ** attempt`。
- `assemble` 把新组折进旧摘要；目录超预算时把最旧的组搬进 `index-NNN.md`。
- `commitPrewarm` 才写页与 index，并跑过期清理。

## 取舍

- 预热只产出待提交产物。只有边界确认本轮会压缩且未被 Esc 打断，才落盘。
- 请求的 `messages` 是主会话 `llmMessages` 的原样拷贝，只在末尾追加一条 `user`；任何重排都会破坏前缀缓存。

## 测试

`test/prewarm/prewarm.test.ts` 与 `test/prewarm/index-file.test.ts` 只经控制器与 `commitPrewarm` 测；流用注入替身，fs 用真实临时目录。
