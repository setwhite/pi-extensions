# config

- 数值越界只 clamp，其余非法即抛错（[DEC-0005](../decisions/0005-strict-config-validation.md)）。
- 默认值只在根 README 的完整示例里列一份，这里不抄。
- 三道上限管不同对象：`fetch.maxCharsPerPage` 管提取器拿回的正文；`handlers.github.maxChars` 管 gh 输出的 markdown；`context.maxInlineChars` / `maxInlineLines` 管发给模型的信封。
- `context.*` 在 `spillToFile` 为真时把全文落进 agent 目录（[DEC-0014](../decisions/0014-spill-in-agent-dir.md)）。GitHub 页面只过后两道，普通网页只过第 1、3 道，`raw` 只过第 3 道。
- 配置与全文落盘默认用 Pi 解析后的 agent 目录。显式传入配置文件只覆盖读取路径，不移动 `spillRoot`。
