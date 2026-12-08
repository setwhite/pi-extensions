# 0005 后台摘要调用带派生路由键并关闭 prompt cache

## 决定

- 每次后台调用都经 `ctx.modelRegistry.streamSimple(...).result()`，options 必带三项：`signal`、`sessionId`、`cacheRetention: "none"`。
- `sessionId` 是会话级路由键，在会话 scope 打开时算一次，整会话稳定：会话 ID 去掉首尾空白后非空时取 `<sessionId>-ram`，为空时取新生成的 UUID。
- `reasoning` 只在模型声明 `reasoning: true` 时发出；`summarizer.reasoning` 不写或为 `"off"` 时一律不发。
- 不传 `headers`。鉴权头与 opencode-go 的 `x-opencode-session` 由宿主的 `prepareRequest` 与 provider 包装器合并。
- 不传 `identity`、`onPayload`、`onResponse`、`maxTokens`：主链路的遥测与 hook 不继承，输出上限交给模型自己的 `maxTokens`。
- 契约由一条 fetch 级测试锁住：扩展 → 宿主 `ModelRuntime` → opencode-go 包装器 → openai-completions adapter → 最底层 `fetch`，只在那里截请求。

## 为什么

- 宿主只从 `options.sessionId` 生成 `x-opencode-session`：`pi-ai` 的 `withOpenCodeSessionHeader` 与 `ModelRuntime.prepareRequest` 都只读这一个字段。缺了就是 400 `MissingSessionID`，重试多少次都一样。
- 主链路能通过，是因为 agent loop 把 `sessionId` 摊进了 stream options。后台调用不在 loop 里，这条字段不会自己出现。
- 宿主自己的摘要路径就是 `cacheRetention: "none"` 加派生的 sessionId，扩展照抄这条语义，不自己发明。
- `cacheRetention: "none"` 让 sessionId 不参与 cache key：openai 系不发 `prompt_cache_key`，Anthropic 系不发 `cache_control` 与 `cacheSessionId`。派生值因此不会把一次性摘要塞进主会话的缓存桶，也不会动 Anthropic 的服务端线程。
- `headers` 一旦由扩展传入就会覆盖宿主合并好的鉴权头。后台调用没有自己的鉴权需求，交回宿主是唯一安全做法。
- 不支持思考的模型收到 `reasoning` 是噪音，部分 provider 会直接 400。按模型能力过滤比让 provider 兜底更省一次失败。
- 只断言「扩展把 options 传对了」不够：真正决定请求形状的是 provider 包装器与 adapter。fetch 级测试才能证明头与 body 真的按契约发出，而且不需要 API key、不联网。

## 代价

- 派生路由键与主会话 ID 不同源，opencode 会把两类请求分进不同路由桶。可追溯性换来的是一层额外的 ID 概念。
- 空会话 ID 用随机 UUID，跨调用不稳定。真实宿主不会给空 ID，这条只在测试替身里出现。
- 关掉 prompt cache 让一次性摘要多花一点输入费。换回来的是不污染主会话缓存与线程状态。
- 契约测试依赖宿主内部的 provider 装配。宿主改 provider id、adapter 或 compat 字段时这条测试会先红，需要跟着改。
