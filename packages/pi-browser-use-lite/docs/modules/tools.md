# tools

- 这是唯一组装模型可见文本的地方；下层只给结构化错误与原因片段。
- 结果统一经 `okResult` / `errorResult`，错误类别来自 `protocol/`。
- `guidance.*` 的覆盖在这里合并；未覆盖时用默认文案。
- 未授权时工具仍注册，但标记为不活动；授权变化由入口同步。
- `chrome_act` 的单步与 `batch` 步骤共用字段定义，执行器在发命令前按动作拒绝多余字段；`scroll`、`upload` 的 `ref` 与 `selector` 互斥，`eval` 支持 `timeout_ms`。
- `chrome_see` 保持对象声明，让 codemode 能展示参数。执行器也查快照与日志互斥，`query` 只随 `network` 日志放行，避免调用入口忽略 schema 约束。
- 工具数量固定为 5，不按配置增减。默认文案下工具面序列化体积不超过 9,500 字符。
