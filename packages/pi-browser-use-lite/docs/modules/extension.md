# extension

- 工具先注册为不活动，授权状态由 `syncToolVisibility` 同步；未授权时模型工具表与 `ALL_TOOLS` 都看不到。
- 策略拒绝走 `errorResult`，不抛出；SDK 会把抛出的错误换成空的 details。
- `session_start` 先起桥；`session_shutdown` 先清标签，再 `endSession`，最后停桥。
- 清标签只在有 target 或扩展确实连着时发；两样都没有就不发，避免等满 5 秒超时。
- target 的读写只经 `createTargetHolder`；执行器写，`/chrome status` 读。
