# 0015 代理交给 pi，扩展不再自己管

## 背景

旧版有两条决策都压在同一个前提上：DEC-0004（`config.proxy` 是唯一出口）与 DEC-0013（失败改直连、连续 3 次进 60 秒冷却）。那个前提是「扩展自己发请求、自己建 `ProxyAgent`」。

前提已经不成立：

- pi 启动时把 `globalThis.fetch` 换成自己带的 undici，并按 `settings.httpProxy`（或 `HTTP(S)_PROXY`）装好 `EnvHttpProxyAgent`。扩展直接调 `globalThis.fetch` 就已经走了代理。
- pi 自己的模型请求走同一条代理。代理坏掉时用户根本用不了 pi，扩展单独做回退、冷却与提示没有意义。

## 决定

1. 删掉 `config.proxy` 与整套代理逻辑：`route.ts`、失败计数、冷却、结果头提示、gh 侧的代理注入与直连复核。
2. 出站请求一律走 `globalThis.fetch`。
3. 删掉 npm `undici` 依赖——删掉代理后它没有别的用处。
4. 配置里残留 `proxy` 键时报迁移提示 `proxy: moved to pi settings (httpProxy)`，不说成 unknown key。

## 理由

- 代理只该有一个配置点：pi。两份配置必然漂移。
- 扩展的 module import 从约 200 ms 降到约 105 ms（实测同机三次 415/106/105 ms；同机空扩展 52 ms，剩下约 50 ms 是本包 37 个模块加 typebox）。
- 少一个生产依赖与一个每日依赖审计工作流。仓库根的 `undici` override 保留：它压的是 pi 自带的传递依赖，与本包无关。

## 不做什么 / 代价

- 不做回退、冷却与提示。代理故障的错误直接冒到工具结果里（`UND_ERR_PRX_CONN` 这类 code 会带出来）。
- 不再强制本机目标绕过代理。pi 不设默认 `NO_PROXY`，本机地址也会进代理；不过 SSRF 已经挡掉回环与私网，请求到不了客户端。
- 仓库里无法自动验证代理转发：没有 dispatcher 注入点。验证靠起一个 pi 子进程带 `HTTP_PROXY` 跑真实搜索。
- 转发形态随 pi：`http:` 目标也走 CONNECT 隧道（`proxyTunnel: true`），与旧版的 absolute-form 不同。
