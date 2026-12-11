# tools

- 所有结果都经 `finalizeContent`（宿主截断 + `spillToFile`）。错误一律 `throw`，不在 `content` 里伪装成功（[DEC-0008](../decisions/0008-throw-errors-english-prompts.md)）。例外是 spill 写盘失败：正文照常返回，用一行写清没写成（[DEC-0014](../decisions/0014-spill-in-agent-dir.md)）。
- 单页上限只约束模型可见正文。上游截断时保留完整内容给 spill，避免后续把截断稿写成「全文」。
- `raw` 分支在 handler 之前，不调 `runPageHandlers`。`fetch.allowRaw` 为假时，即使绕过 schema 传 `raw: true` 也抛错。
- handler 改写 URL 后必须重跑 `assertPublicUrl` 才能进链。
- `details` 只给 TUI 与测试，不进模型上下文。
