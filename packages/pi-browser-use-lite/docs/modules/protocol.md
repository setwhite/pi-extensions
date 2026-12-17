# protocol

- 动作名只在 `ACTION_NAMES` 里定义，新增动作先改这张表。
- 错误只用 `ERROR_CLASSES` 之一。默认提示取自 `ERROR_HINTS`，输入动作的参数纠错提示取自 `INPUT_HINTS`。
- `BridgeCommand` / `BridgeResult` 是两侧共同的信封，字段改动要同步两侧。
- 纯类型与常量，不 import 宿主、fs 或浏览器 API。
