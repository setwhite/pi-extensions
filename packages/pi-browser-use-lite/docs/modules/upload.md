# upload

- 触发点击用页面内 `input.click()` 加 CDP 的 `userGesture`，不走可信鼠标。文件输入常是 `display:none`，按坐标点会落空；标签不可见时按坐标点会被 Chrome 丢弃。
- 可传 `ref` 或 `selector` 二选一指定文件输入；不给定位时只接受页面里唯一的 `input[type=file]`，多个会报错要求传定位。定位经页面快照脚本解析，目标不是文件输入时报错。
- 等 chooser 的 promise 只 resolve，超时作为 `{ timedOut: true }` 返回；触发点击先抛错时没有人 await 它，reject 会变成未处理的 rejection。
- 每次调用挂一个 `chrome.debugger.onEvent` 监听，按 `source.tabId` 过滤，`finally` 摘掉。
- `finally` 里的关拦截只在调试器还挂着时发，并吞掉失败，避免盖掉上传真正的错误。
