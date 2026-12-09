# 0015 代理交给 pi，扩展不再自己管

pi 启动时把 `globalThis.fetch` 换成自带的 undici，并按 `settings.httpProxy` 或 `HTTP(S)_PROXY` 装好代理。扩展直接调 `globalThis.fetch` 就已经走了代理；pi 自己的模型请求也走同一条。

- 删 `config.proxy`、`route.ts`、失败计数、冷却、结果头提示、gh 侧代理注入与直连复核。
- 出站请求一律走 `globalThis.fetch`。
- 删 npm `undici` 依赖；仓库根的 override 保留，它压的是 pi 的传递依赖。
- 配置里残留 `proxy` 键时报迁移提示 `proxy: moved to pi settings (httpProxy)`。

代理只该有一个配置点，两份必然漂移。扩展 import 从约 200 ms 降到约 105 ms，也少一个生产依赖。

代价：没有回退、冷却与提示，代理故障直接冒到工具结果；不强制本机目标绕过代理；仓库里无法自动验证代理转发，只能起 pi 子进程带 `HTTP_PROXY` 跑真实搜索。
