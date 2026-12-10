# 0085 提示词覆盖按 guidance 分组

0.12.0 删掉过 `prompts` 键，理由是默认文案够用。提示词决定模型行为，改一句话不该改包，因此加回，改名 `guidance`，与 pi-ask-question-lite、pi-todo-lite、pi-browser-use-lite、pi-web-search-lite 的配置面一致。

## 形态

- 顶层键 `guidance`，按固定工具 id 分组：`subagent` 与 `request_input`。id 不随 `toolName` 改名。
- 字段 `description`、`promptSnippet`、`promptGuidelines`；`subagent` 另有 `spawnNote`，只改 `spawn` 成功结果里的那一行。
- 逐字段覆盖，缺省回退内置文案。`""` 清空文本，`[]` 清空规则，两者都不算回退。
- 未知键在加载时报错，与其它配置项一致。
- 默认规则里的 `tool-name` 占位符在注册时换成实际工具名，改名后前缀跟着走。

## 边界

- 文案仍跟着工具走（[DEC-0003](../../../../docs/decisions/0003-model-facing-prompts.md)）：`guidance` 只是覆盖层，不做模板中心，也不跨工具共享片段。
- 默认 `promptSnippet` 为空：工具不进 Available tools 那一行，省常驻上下文。
- 子侧不读配置文件：父侧把 `guidance.request_input` 序列化进 `PI_SUBAGENT_GUIDANCE`，子侧只用 `config` 的类型，保持 `child` 不依赖 `config` 的运行期。
- `spawnNote` 是唯一的结果文本覆盖项。结算与投递的措辞仍由代码固定，用户改的是模型面文案，不是输出契约。

## 替代

推翻 0.12.0 的 `prompts` 删除决定。
