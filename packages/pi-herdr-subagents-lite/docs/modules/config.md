# config

- `agentDir(configured, home)` 是纯函数：`configured` 未设或为空串时回落 `<home>/.pi/agent`。
- 不读环境变量，不调 `homedir()`；`PI_CODING_AGENT_DIR` 与 home 由 pi 主壳注入（[DEC-0078](../decisions/0078-three-layer-boundaries.md)）。
- `outboxFile()` 是 `<dataDir>/outbox.json`，所有 pi 会话共用一份；条目带 `sessionId`，投递只取本会话（[DEC-0077](../decisions/0077-outbox-before-delivery.md)）。
- 文件不存在即全默认值；JSON 坏了、类型不对、出现未知键都直接抛错，错误带字段名。
- `stallWarnMs` 默认 900000，范围 0..86400000，`0` 关闭卡死提醒（[DEC-0079](../decisions/0079-stall-warning.md)）。
- `guidance` 按固定工具 id（`subagent` / `request_input`）分组，逐字段覆盖内置文案；`""` 清空文本，`[]` 清空规则，未知键报错（[DEC-0085](../decisions/0085-guidance-config.md)）。
- 只认 Node `fs` / `path`，不 import pi。配置只有一处，不做多层合并。
