# 0018 删除兼容入口

[DEC-0017](0017-merge-browser-tool.md) 保留了五个 `chrome_*` 工具作兼容入口。两套入口各有参数定义、渲染和测试，改一个行为要改两处，新能力只会加在 `browser` 上。

- 删掉 `src/extension/legacy.ts`、`src/tools/exec/` 和它们的测试。
- 删掉只有它们使用的配置：`tools.<id>.name` 和 `guidance`。留在配置里会报未知字段，不静默忽略，免得用户以为还生效。
- `tools.*.enabled` 的键沿用 `chrome_*` 旧名，已有的开关配置不用改。

代价：依赖旧提示词或改名的用户要改用 `browser`。
