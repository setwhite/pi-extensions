# 0061 模型面不带 session 路径

> v2 曾把 `session.jsonl` 路径与 pane id 带回模型面，[DEC-0074](0074-model-face-without-paths.md) 已恢复本文的全部约束。

`run` 与 `send` 的工具结果 `content` 只回 `{state, name}`。`paneId` 与 `sessionFile` 留在 `details`。`unknown` 结果不带 `Session file:`。`send` 的错误只报子代理名，不报路径。

子代理的价值是隔离上下文。父模型拿到路径就会去读子会话正文，两个上下文的边界没了。模型对这两个字段也没有动作可做：`send` 认 `name`，pane 由 herdr 管。

保留两处：`spawn_failed` 给 pane id，人靠它找卡住的 pane；超长结果给 `Full result:` 路径，那是结果正文的唯一位置。
