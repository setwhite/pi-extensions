# 0080 子侧写结构化错误，父侧据此结算 failed

## 决定

- `turn_end` 读 pi 原生 `event.outcome`（`completed` / `aborted` / `error`）与 `event.message` 的 `stopReason` / `errorMessage`。
- 回合为错误或中止时写 `result.json`：`state: "error"`、`errorKind: "rate_limited" | "aborted" | "error"`、精简后的 `errorMessage`。
- 只有明确的 HTTP 429 / rate limit / quota 特征才归 `rate_limited`。不刮终端，不靠终端文本猜。
- 父侧读到 `state: "error"` 直接结算 `failed`、保留 pane，信封带 `errorKind` 与精简原因。
- 不做自动切模型，也不做自动重试。

## 为什么

现状 `turn_end` 只取正文文本。子代理遇 429 时没有正文，写进 `result.json` 的是空文本，父侧按 `done` 结算：主代理看到成功，实际什么都没干。

分类不是装饰。`rate_limited` 告诉父代理重试无用，`aborted` 告诉它这一回合被中止，`error` 是其余失败；三种要走的路不同，状态相同（`failed`）。分类只作建议：判错降级成 `error`，不影响状态与 pane。

## 代价

- `result.json` 与信封各多两个字段。
- 分类靠特征匹配（`stopReason`、`errorMessage` 里的 429 / rate limit / quota），注定是启发式。
- 保留 pane 意味着失败会留在侧边栏，需要人工或父代理 `stop`。

## 否决的替代

- **刮终端或读 pane 文本判 429**：格式随宿主与提供方变化，脆。
- **子侧自动重试或自动切模型**：越过父代理拍板，静默烧额度，也违反 [DEC-0074](0074-model-face-without-paths.md) 的「模型面只给结果」。
- **空文本一律按 `failed`**：合法的空回复会被误判。
- **失败也关 pane**：失败现场正是要人看的地方，与 `needs_input` 保留 pane 同理。
