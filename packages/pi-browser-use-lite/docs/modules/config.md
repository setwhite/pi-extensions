# config

- 配置在 `$PI_CODING_AGENT_DIR/pi-browser-use-lite/config.json`；没有环境变量时用宿主默认 agent 目录。
- 工具名必须是 `[a-z][a-z0-9_]{0,31}`，不能撞宿主保留名。
- 工具开关、截图格式与上限在这里校验并 clamp，下游直接用结果。
- `guidance.*` 覆盖默认提示文案，加载时校验完。
- 未知键直接报错；配置写错在启动时炸。
