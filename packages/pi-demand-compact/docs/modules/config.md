# config

- 测试传 `{ configPath, env }`。`agentDir` / `dataDir` 只认 `PI_CODING_AGENT_DIR`。
- 包改名后配置路径改为 `<agent-dir>/pi-demand-compact/config.json`；新路径缺失且未显式传 `configPath` 时回退读旧版 `pi-download-more-ram/config.json`。旧文件只读，不迁移也不写回。
- 未知键、类型错、越界一次报全，错误前缀带配置路径。
- 模板字段额外检查占位符（含 `prompt.toolInputArchived`）；`log.level` 只接受 `silent` / `warn` / `debug`。
- `pages.maxTokens` 必须 `>= pages.minTokens`；`tools.minSavingsRatio` / `tools.targetRatio` 取值 `0..1`（`0` 表示按固定 token 阈值并在小窗口等比缩放）；`tools.excludeTools` 拒绝空串。
- 配置错误在加载时炸，不等到压缩中途。
- `pages.dir` 非空时在加载期转绝对路径：`~` 展开家目录，其余相对路径按进程 cwd 解析；`~user` 不支持，加载期报错；空串保留给 agent 目录。
- 路径拼接与文件读取分文件，测试可以只测路径。
