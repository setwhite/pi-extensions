# config

- Pi 主壳把宿主解析后的 agent 目录传给配置、运行目录和发件箱。
- `agy2pi` 用 `agentDir(configured, home)`：`configured` 未设或为空串时回落 `<home>/.pi/agent`。Core 不读环境变量，不调 `homedir()`。
- `outboxFile()` 提供旧格式路径。新结算的落点由 [protocol](protocol.md) 管理。
- 文件不存在即全默认值；JSON 坏了、类型不对、出现未知键都直接抛错，错误带字段名。
- `stallWarnMs` 默认 900000，范围 0..86400000，`0` 关闭卡死提醒（[DEC-0079](../decisions/0079-stall-warning.md)）。
- `guidance` 按固定工具 id（`subagent` / `request_input`）分组，逐字段覆盖内置文案；`""` 清空文本，`[]` 清空规则，未知键报错（[DEC-0085](../decisions/0085-guidance-config.md)）。
- 只认 Node `fs` / `path`，不 import pi。配置只有一处，不做多层合并。
