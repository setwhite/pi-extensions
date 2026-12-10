# 0011 可配置项

可配置：工具开关与改名、提示词覆盖、父会话结束清理、并发、结果上限、聚合、run 文件保留期。完成关闭不在配置里，在 profile 的 `auto-exit`。

依据：单一 JSON，默认值可用。

后续调整见 [DEC-0079](0079-stall-warning.md)（新增 `stallWarnMs`）与 [DEC-0085](0085-guidance-config.md)（提示词覆盖改名 `guidance`，按工具 id 分组、逐字段回退）。

已删：`herdrBin`、`inboxPollMs`、`livenessPollMs` 由 v2 移除（[0002 v2 契约](../specs/0002_v2_architecture_spec.md)）；`bridge` 由 [DEC-0070](0070-delete-bridge.md) 删掉；提示词覆盖在 0.12.0 删过 `prompts`，现由 `guidance` 取代。
