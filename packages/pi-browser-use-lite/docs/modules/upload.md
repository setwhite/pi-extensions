# upload

`browser-extension/background/input/upload.js`

## 取舍

- 触发点击用页面内 `input.click()` 加 CDP 的 `userGesture`，不走可信鼠标（DEC-0012 的例外）：文件输入常是 `display:none`，按坐标点击会落空；标签不可见时按坐标点击还会被 Chrome 丢弃。
- 只认页面里第一个 `input[type=file]`。SPEC-0001 的 `upload` 只有 `paths`，没有定位参数；等有按元素上传的需求再进工具面。
- 等 chooser 的 promise 只 resolve，超时作为 `{ timedOut: true }` 返回：触发点击先抛错时没有人 await 它，reject 会变成未处理的 rejection。
- 每次调用挂一个 `chrome.debugger.onEvent` 监听，按 `source.tabId` 过滤，`finally` 里摘掉：跨调用不串台，标签关掉也不留监听。
- `finally` 里的关拦截只在调试器还挂着时发，异常吞掉：命令到期时 transport 先 `releaseAll`，这时再发只会以 Detached 失败，把这次上传真正的失败原因盖掉。拦截是调试器会话的开关，会话没了它也不在了，不会留在页面里。
