# protocol

- 动作名只在 `ACTION_NAMES` 里定义，新增动作先改这张表。
- 错误只用 `ERROR_CLASSES` 之一。默认提示取自 `ERROR_HINTS`，输入动作的参数纠错提示取自 `INPUT_HINTS`。只有能指出具体下一步的类别才有 hint；`bad_args`（除输入动作纠错）、`timeout`、`page_error`、`aborted` 为空字符串，渲染时省略 `hint:` 行。
- `BridgeCommand` / `BridgeResult` 是两侧共同的信封，字段改动要同步两侧。
- 纯类型与常量，不 import 宿主、fs 或浏览器 API。
