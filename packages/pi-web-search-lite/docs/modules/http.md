# http

- 入口 URL 的 SSRF 校验由调用方做；本模块只校验重定向的每一跳。
- 不建代理、不读代理配置，直接调 `globalThis.fetch`。代理只有 pi 一处配置点（[DEC-0015](../decisions/0015-proxy-follows-pi.md)）。
- `http:` 目标也走 CONNECT 隧道；没有默认 `NO_PROXY`，但 SSRF 已挡掉回环与私网。
- 代理挂了没有回退、冷却或结果头提示。仓库里测不到代理转发，只能起 pi 子进程带 `HTTP_PROXY` 跑真实搜索。
- 先看状态码再读体：2xx 按响应体上限严格流式读；4xx/5xx 只按较小上限读诊断正文。顺序反过来，超大错误页会先把状态码盖成体积错误。
- 读体失败照旧归一化，不因状态码吞成 `http_status`。退出前必须取消并解锁 reader。
- `describeCause` 依赖 undici 的 cause 链形状，undici 随 pi 走，本包不钉版本。
