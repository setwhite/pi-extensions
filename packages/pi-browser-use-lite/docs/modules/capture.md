# capture

`browser-extension/background/capture.js`

## 取舍

- 走 CDP 事件流而不是页面包装：缓冲区必须跨同标签导航存活，页面里的变量随导航销毁，要靠它就得再加一层 content script 把记录搬出来。`Runtime.enable` 与 `Network.enable` 走已有的调试器通道，页面里一行代码都不插。
- 挂调试器分两个时机：`onCommitted` 管别的来源发起的导航（含点链接），dispatch 在动作之前再补一次，所以本扩展发起的导航从请求那一刻起就抓。幂等只在同一个 worker 内成立：`capturing` 不落盘，恢复出来的缓冲区一律重新开域。落盘它就等于让 `startCapture` 跳过开域，抓取会静默停摆。
- 只抓台账里的标签（`target.trackedTabIds()`）：`onCommitted` 对所有标签都会触发，不设这道闸就会给用户自己的标签挂调试器、弹「正在调试」提示条。
- 缓冲区与在途请求的起点时间都写 `storage.session`：service worker 被回收后记录还在，跨回收完成的请求也算得出耗时。调试器事件可能在 `startCapture` 之前到（worker 刚被唤醒），所以事件处理先按标签建缓冲区，不丢事件。
- 落盘按标签合并：同一标签同时只写一次，写的过程中来的事件合并成一次补写。一次突发事件因此最多写两次，而不是每个事件都序列化整份缓冲区。存储写不进时不抛错：抓取继续在内存里，`logs` 头部带一句说明。
- 标签关闭时删掉该标签的缓冲区、在途读与存储键，别让它们占 `storage.session` 的配额。
- 起点时间表（`starts`）是 network 的附属数据，跟着它一起走：条数上限淘汰、`clear`、`loadingFinished` 三处都删。只在 network 淘汰的话，每个完成的请求都会留一条起点在 `storage.session` 里，键值随浏览时长无限长。
- 挂不上调试器不抛错：导航与动作照常，抓取关闭的原因由 `logs` 头部带回。调试器被摘掉也走同一条路。
- 请求体在事件里就截断，响应体只在 `request_id` 单条详情时才去取：取不到就把原因写进那条记录，不打断读取。
