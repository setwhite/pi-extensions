# extension

- 默认入口与兼容入口共用会话生命周期，只选其一。未授权时工具不可见。默认入口还会核对会话 ID；撤销授权会中止当前批次，重新授权不会恢复旧调用。
- 策略拒绝走 `errorResult`，不抛出；SDK 会把抛出的错误换成空的 details。
- `session_start` 绑定会话 id、同步工具可见性并起桥。`session_shutdown` 结束策略、清标签，最后停桥；`reload` 把同会话授权与 target 交给下一次模块实例且不清理标签，其他结束原因丢弃记录。
- 清标签只在有 target 或扩展确实连着时发；两样都没有就不发，避免等满 5 秒超时；`reload` 直接跳过。
- target 的读写只经 `createTargetHolder`；执行器写，`/chrome status` 读，`/chrome attach` 写。
