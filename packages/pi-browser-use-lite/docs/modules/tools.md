# tools

- 这是唯一组装模型可见文本的地方；下层只给结构化错误与原因片段。
- 结果统一经 `okResult` / `errorResult`，错误类别来自 `protocol/`。
- `guidance.*` 的覆盖在这里合并；未覆盖时用默认文案。
- 未授权时工具仍注册，但标记为不活动；授权变化由入口同步。
- 参数 schema 保持根对象扁平，只声明类型、枚举、字段名与说明；动作必填、互斥与多余字段由执行器在发命令前按动作拒绝，因为宿主只按 typebox 编译且 codemode 不展开 `dependentSchemas`。
- `chrome_act` 的单步与 `batch` 步骤共用字段定义；单步在未传 `see` 时把变更行直接附在结果后，`batch` 步骤只留变更计数；`scroll`、`upload` 拒绝 x/y 坐标。
- `chrome_see` 保持对象声明，让 codemode 能展示参数。执行器也查快照与日志互斥，`query` 只随 `network` 日志放行。
- 工具数量固定为 5。默认工具面序列化体积不超过 6,500 字符。
