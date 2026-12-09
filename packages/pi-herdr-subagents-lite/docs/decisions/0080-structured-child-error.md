# 0080 子侧写结构化错误，父侧据此结算 failed

`turn_end` 读 `event.outcome` 与 `event.message` 的 `stopReason` / `errorMessage`。错误或中止时写 `result.json`：`state: "error"`、`errorKind: "rate_limited" | "aborted" | "error"`、精简后的 `errorMessage`。

只有明确的 HTTP 429 / rate limit / quota 特征才归 `rate_limited`，不刮终端。父侧读到 `state: "error"` 直接结算 `failed`，保留 pane，信封带 `errorKind` 与原因。不做自动切模型，也不做自动重试。

原来只取正文，429 时没有正文，写进 `result.json` 的是空文本，父侧按 `done` 结算，主代理看到成功，实际什么都没干。

分类只作建议：判错降级成 `error`，不影响状态与 pane。`rate_limited` 告诉父代理重试无用，`aborted` 告诉它这一回合被中止。

代价：`result.json` 与信封各多两个字段；分类靠特征匹配，注定是启发式；保留 pane 意味着失败会留在侧边栏。
