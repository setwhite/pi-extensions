# tools

入口是 `src/tools/index.ts` 的 5 个工具定义。这里组装模型可见文本，错误文案取自 `protocol/` 的 hint。

## 用法

- 每个工具一个文件：定义 schema、执行器、默认 `promptGuidelines` 与渲染。
- `guidance.*` 的覆盖在这里合并；未覆盖时用默认文案。
- 未授权时工具仍注册，但标记为不活动；授权变化由入口同步活动工具集。
- 执行器只经桥发命令，不直接碰浏览器 API。

## 取舍

- 这是唯一组装模型可见文本的地方；下层只给结构化错误与原因片段。
- 结果统一经 `okResult` / `errorResult`，错误类别来自 `protocol/`。
- 工具数量固定为 5，不按配置增减。

## 测试

`test/tools/` 用桥桩测执行器的 `content` 与 `details`，并序列化定义量字符数。
