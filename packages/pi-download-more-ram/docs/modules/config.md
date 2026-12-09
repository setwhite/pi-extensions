# config

- 测试传 `{ configPath, env }`。`agentDir` / `dataDir` 只认 `PI_CODING_AGENT_DIR`。
- 未知键、类型错、越界一次报全，错误前缀带配置路径。
- 模板字段额外检查占位符；`log.level` 只接受 `silent` / `warn` / `debug`。
- 配置错误在加载时炸，不等到压缩中途。
- 路径拼接与文件读取分文件，测试可以只测路径。
