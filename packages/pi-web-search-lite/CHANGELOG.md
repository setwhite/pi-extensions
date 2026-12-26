# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。0.x 期间破坏性变更走 minor 号，条目里标 **BREAKING**。

## 未发布

- 新增：`web_fetch` 可用 `match` 定位多处证据，合并重叠片段并指出未命中的词。长 Markdown 文档保存成功后，可按返回的目录行号续读。
- 改：`web_search` 超出显示上限时优先保留完整链接，标题与摘要共用剩余空间。

## 0.16.2 — 2026-12-26

- 文档：同步生成导航和索引，裁剪旧版变更日志；真实模型 E2E 依据当前站点与工具行为更新。无运行时变更。

## 0.16.1 — 2026-12-24

- 改：`web_search` 先裁剪 query 并拒绝空搜索；返回结果按公开 URL 规则过滤，去掉 fragment 去重后再限制条数；标题与摘要折叠空白并去掉控制字符；结果头改用配置后的工具名。
- 修：SSRF 拒绝 URL 内嵌凭据且报错不泄露凭据；补拦 IPv4-translated、IPv4-compatible 与 NAT64 等形式，并把 198.18.0.0/15 纳入保留网段。
- 修：跨 origin 重定向不再转发请求体；301/302/303 转 GET 时删除 `content-*` 头；跨 origin 还会摘掉 `cookie` 与 `proxy-authorization`。
- 修：HTML 提取器对纯文本、Markdown、CSV、JSON 原样返回；截断不再拆开 UTF-16 代理对；提取器链在每档前后检查取消。
- 开发：真链路冒烟移到 `test/integration/`（`pnpm test:integration`），真实 pi 会话测试放在 `test/e2e/`（`pnpm test:e2e`），两者仍不进默认测试与 CI。

## 0.16.0 — 2026-12-11

- 改：默认不再自报 User-Agent；`userAgent` 为空串时不发送自定义头，由运行时补默认值，配置后才发送。
