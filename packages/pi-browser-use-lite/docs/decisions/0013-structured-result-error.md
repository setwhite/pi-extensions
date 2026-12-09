# 0013 结果信封带结构化错误类别

`POST /result` 的 `error` 原来只有字符串，类别靠 `<class>: ` 前缀猜，类别表因此分两处。改成 `{ class, message }`，类别随信封过桥。

- 类别在过桥时就是数据，不依赖解析约定。前缀写错会静默降级成 `page_error`。
- 12 类与 hint 全部收进 `protocol/`；`tools/errors.ts` 只剩 `classify()`。
- 扩展内部仍抛 `<class>: ` 前缀，解析只在 `transport.js` 的 `failure()` 一处。改 50 个 throw 换不来更多信息。
- 桥把类别当不可信输入校验，认不出归 `page_error`。旧版扩展不回结构化错误，版本闸挡住长期错配。

不用自定义 Error 子类：注入页面的脚本要跨 `executeScript` 序列化，`class` 字段过不去。
