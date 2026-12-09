# protocol

入口是 `src/protocol/index.ts`。桥的命令与结果信封、动作名、错误类别与 hint、超时常量都在这里。无依赖。

## 用法

- 扩展侧与浏览器侧只认 `ACTION_NAMES` 里的动作名；新增动作先改这张表。
- 错误一律用 `ERROR_CLASSES` 之一，模型看到的 hint 取自 `ERROR_HINTS`。
- `BridgeCommand` / `BridgeResult` 是两侧共同的信封；字段改动要同步两侧。

## 取舍

- 动作名与错误 hint 是唯一来源，不在各调用点抄字符串。
- 纯类型与常量，不 import 宿主、fs 或浏览器 API。

## 测试

`test/protocol/` 静态断言动作名与错误类别覆盖，并测 `isErrorClass`。
