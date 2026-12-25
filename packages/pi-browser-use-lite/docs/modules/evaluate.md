# evaluate

- 任意源码只走 CDP `Runtime.evaluate`：`chrome.scripting` 的 `func` 形式要函数对象，页面里 `new Function` 会被 CSP 挡掉，而 `Runtime.evaluate` 不受页面 CSP 约束。
- 每次求值前重新注入辅助函数，导航会清掉页面全局。
- 表达式形式优先，页面报 `SyntaxError` 时改按语句求值：含 `return` 的包成函数体，否则取最后一句的值，与控制台一致。
- 超长的 `data` 省掉，多是 base64 图片；省掉的字符数写进 `note`。
- 求值期限 `timeoutMs` 传给 CDP 的 `timeout`，另用 JS 定时器兜住一直不兑现的 Promise；到期报 `timeout: eval exceeded <n>ms`。不传不设期限。
