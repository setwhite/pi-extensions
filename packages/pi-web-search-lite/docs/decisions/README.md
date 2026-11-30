# 决策

当前设计：两个工具，`web_search` 与 `web_fetch`。搜索源白名单加显式选择。抓取走提取器链，默认 `html` → `jina`。代码见 [ARCHITECTURE](../ARCHITECTURE.md)。

一条一文件。编号即顺序。改其中一条时新开一条，并在旧条注明取代关系。正文引用写 `DEC-0001`。术语见 [GLOSSARY](../GLOSSARY.md)。

- [0001](0001-explicit-search-provider.md) 搜索源用白名单 + 显式选择，不做自动 fallback
- [0002](0002-extractor-chain-default.md) 抓取走提取器链，默认 html → jina
- [0003](0003-github-via-gh-cli.md) GitHub 页面交给 gh 直接取正文
- [0004](0004-single-proxy-setting.md) 代理只有一个配置点：config.proxy（被 [0015](0015-proxy-follows-pi.md) 取代）
- [0005](0005-strict-config-validation.md) 配置非法即抛错，数值越界只 clamp
- [0006](0006-configurable-context-surface.md) 影响上下文的开关全部可配，deferred 复用宿主 tool_search
- [0007](0007-truncate-and-spill.md) 结果统一截断 + 落临时文件续读，SSRF 只做静态判定
- [0008](0008-throw-errors-english-prompts.md) 错误一律 throw，模型可见文案英文单行
- [0009](0009-reddit-host-rewrite.md) reddit 页面只换域名到 redlib 实例
- [0010](0010-scope-two-tools.md) 范围：只做 web_search 与 web_fetch 两个工具
- [0011](0011-contracts-in-code.md) 契约以代码与测试为准，模块文档只写取舍与坑
- [0012](0012-e2e-manual-only.md) e2e 只在发版前手动跑，不进 CI
- [0013](0013-proxy-fallback-direct.md) 代理失败改直连一次，连续 3 次失败进 60 秒冷却（被 [0015](0015-proxy-follows-pi.md) 取代）
- [0014](0014-spill-in-agent-dir.md) spill 落到 agent 目录，按会话分层，保留 7 天
- [0015](0015-proxy-follows-pi.md) 代理交给 pi，删掉 config.proxy 与 undici 依赖
