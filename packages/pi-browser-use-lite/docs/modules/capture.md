# capture

- 走 CDP 事件流，不在页面里包一层。缓冲区要跨导航存活，页面变量会随导航销毁。
- 挂调试器分两个时机：`onCommitted` 管别的来源发起的导航，dispatch 在动作前再补一次。`capturing` 不落盘，恢复出来的缓冲区一律重新开域。
- 只抓台账里的标签，否则会给用户自己的标签挂调试器、弹提示条。
- 接管或释放窗口时清掉对应标签的日志缓冲区与持久化副本；`releaseCapture` / `releaseWindowCapture` 只对不再被任何会话控制的标签摘掉调试器。受控指是某个会话的 target，或在任何会话的自动化窗口或接管窗口里。
- `onCommitted` 只对所有会话的 target 标签（`trackedTabIds()`）挂抓取；接管窗口里模型没用过的标签不提前挂调试器，动作时由 dispatch 再挂。
- 缓冲区与在途请求起点写 `storage.session`，worker 被回收后还能算出耗时。事件可能先于 `startCapture` 到达，先按标签建缓冲区。
- 落盘按标签合并：一次突发事件最多写两次，不是每个事件都序列化整份缓冲区。存储写不进时不抛错，`logs` 的 `note` 说明。
- 标签关闭时删缓冲区、在途读与存储键。
- 起点时间表跟着 network 一起淘汰、清空、完成，别让它无限长。
- 动作开始前标记 `sinceAction`，`since: action` 只列这些请求；重定向继承首跳归属。没有动作观察时返回空列表和说明。
- 挂不上调试器不抛错，导航与动作照常，原因由 `logs` 的 `note` 带回。
- 请求体在事件里截断，响应体只在单条详情时取。有文本体就写对应的 `requestBodyTruncated` 或 `responseBodyTruncated`：原文超过 200,000 字符为 true，否则为 false。没有文本体不写标记。CDP 在重定向各跳复用同一个 id，因此中间跳用独立的日志 id，原 id 留给最终响应。
- 网络列表只回摘要字段 `id`、`method`、`url`、`status`、`durationMs`，`redirected` 仅在 true 时出现；滤掉 body、header 等字段，请求体、响应体与请求头只在单条详情里保留。
- `query` 按 URL 子串不分大小写过滤，字符串或非空字符串数组；数组命中任一关键词。`clear` 无 `query` 清空全部并清起点表；带 `query` 只删命中项，未命中请求与起点保留。
