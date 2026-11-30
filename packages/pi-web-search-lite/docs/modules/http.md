# http/ — 扩展自身出站 HTTP 的唯一出口

超时、UA、`AbortSignal`、错误归一化。**不认 provider 语义、不 import 宿主包**。gh 子进程不走本模块（见 [handlers.md](handlers.md)）。

API、错误类型与逐条契约在 `src/http/index.ts`，由 `test/http.test.ts` 钉住。本文不复述。跨模块只有两条约定：入口 URL 的 SSRF 校验由调用方在抓取前完成，本模块只校验重定向的每一跳。

## 代理跟随宿主（DEC-0015）

本模块不建代理、不读代理配置，直接调 `globalThis.fetch`。pi 启动时把这份全局 fetch 换成自己带的 undici，并挂上按 `settings.httpProxy`（或 `HTTP(S)_PROXY`）构造的 `EnvHttpProxyAgent`。所以代理只有 pi 一处配置点。

取舍与坑：

- `http:` 目标也走 CONNECT 隧道。pi 的 agent 设了 `proxyTunnel: true`，与旧版自己建 `ProxyAgent` 时的 absolute-form 不同。Clash / V2Ray 都支持 CONNECT。
- 没有默认 `NO_PROXY`，本机地址也会进代理。对这里无所谓：SSRF 已经挡掉回环与私网，请求到不了客户端。
- 代理挂了没有回退、没有冷却、没有结果头提示。理由见 DEC-0015：pi 自己的模型请求走同一条代理，代理坏掉时用户根本用不了 pi。
- 仓库里测不到代理转发：没有 dispatcher 注入点。要验证只能起 pi 子进程带 `HTTP_PROXY` 跑一次真实搜索。

## 传输层注入

`HttpClientOptions.fetchImpl` 只给单测用：重定向、超时、中断、认证头摘除都靠它造场景，不打真实网络。缺省值就是 `globalThis.fetch`。

## 错误文案

`describeCause` 依赖 undici 的 cause 链形状：外层固定 `fetch failed`，里层带 code（`ECONNREFUSED` / `ENOTFOUND` / `UND_ERR_PRX_CONN` / `bad port`）。这份 undici 随 pi 走，本包不再钉版本。
